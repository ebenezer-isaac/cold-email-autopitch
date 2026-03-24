/**
 * Gemini Grounding Verification
 *
 * Two-pass strategy to minimize costs:
 * 1. Leads WITH a website → plain LLM call (no grounding, ~$0.0004/lead)
 *    Just verify it's real + enrich missing fields from training data
 * 2. Leads WITHOUT a website → grounded call with Google Search ($0.014/lead on Gemini 3.x, free on tier 1)
 *    Find the company website via search
 *
 * Runs BEFORE LLMC generation to avoid wasting credits on invalid leads.
 */

import { GoogleGenAI } from '@google/genai';
import PQueue from 'p-queue';
import { config } from '../config.js';
import {
  getLeadsByStatus,
  updateLeadStatus,
  logCredits,
  logLeadAnalytics,
} from '../db/queries.js';
import { getDb } from '../db/client.js';
import type { Lead, StageResult } from '../types.js';

const MODEL = 'gemini-2.5-flash';

// Gemini 2.5 Flash pricing
const INPUT_PRICE_PER_M = 0.30;
const OUTPUT_PRICE_PER_M = 2.50;
// Tier 1: grounding is FREE (500 RPD). Paid tier: $35/1K queries for 2.x, $14/1K for 3.x
const GROUNDING_PRICE_PER_QUERY = 0; // Free on tier 1

interface GroundingResult {
  website: string;
  oneLiner: string;
  isReal: boolean;
  industry: string;
}

function buildPrompt(lead: Lead): string {
  const parts = [`Company name: "${lead.companyName}"`];
  if (lead.website) parts.push(`Known website: ${lead.website}`);
  if (lead.oneLiner) parts.push(`Description: ${lead.oneLiner}`);
  if (lead.fundingInfo) parts.push(`Funding: ${lead.fundingInfo}`);
  if (lead.industry) parts.push(`Industry: ${lead.industry}`);

  return `${parts.join('\n')}

You are verifying this company for a B2B sales outreach pipeline. Use Google Search to verify.

Return ONLY a JSON object with these fields:
- "website": the company's official website URL. Search for it. If they have a real product website, return it. If you can only find a GitHub repo or package registry page, return "".
- "oneLiner": a one-sentence description of what the company does (max 100 chars).
- "isReal": true if this company/startup has a product, team, or commercial offering. YC-backed companies are always real. Startups with a landing page are real. Only return false if it's clearly just a personal blog post, a single code snippet, a tutorial, or an abandoned project with no website.
- "industry": the primary industry (e.g., "AI", "Fintech", "Healthcare", "Developer Tools").

Return ONLY valid JSON, no markdown, no explanation.`;
}

function parseResponse(text: string): GroundingResult | null {
  try {
    const cleaned = text.replace(/```json?\s*/gi, '').replace(/```\s*/g, '').trim();
    const parsed = JSON.parse(cleaned);
    return {
      website: typeof parsed.website === 'string' ? parsed.website.trim() : '',
      oneLiner: typeof parsed.oneLiner === 'string' ? parsed.oneLiner.slice(0, 200) : '',
      isReal: parsed.isReal === true,
      industry: typeof parsed.industry === 'string' ? parsed.industry : '',
    };
  } catch {
    return null;
  }
}

// Package registry / code hosting domains — not real company websites
const NON_COMPANY_DOMAINS = [
  'github.com', 'gitlab.com', 'bitbucket.org',
  'pypi.org', 'npmjs.com', 'crates.io', 'rubygems.org', 'packagist.org',
  'hub.docker.com', 'huggingface.co',
  'medium.com', 'substack.com', 'wordpress.com', 'blogspot.com',
  'reddit.com', 'twitter.com', 'x.com', 'linkedin.com', 'facebook.com',
  'youtube.com', 'discord.gg', 'discord.com',
  'docs.google.com', 'drive.google.com', 'notion.so',
];

function isPackageRegistryUrl(url: string): boolean {
  if (!url) return false;
  try {
    const hostname = new URL(url.startsWith('http') ? url : `https://${url}`).hostname.replace(/^www\./, '');
    return NON_COMPANY_DOMAINS.some((d) => hostname === d || hostname.endsWith('.' + d));
  } catch {
    return false;
  }
}

function isValidUrl(url: string): boolean {
  if (!url || url.length < 8) return false;
  try {
    const parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
    return parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

export async function verifyLeads(options: {
  limit: number;
  dryRun: boolean;
}): Promise<Partial<StageResult>> {
  const { limit, dryRun } = options;

  const leads = getLeadsByStatus('scraped', limit);
  console.log(`[gemini] Found ${leads.length} scraped leads to verify`);

  if (leads.length === 0) return { processed: 0, succeeded: 0, failed: 0, skipped: 0 };

  if (!config.geminiApiKey) {
    console.log('[gemini] No GEMINI_API_KEY configured — skipping verification, passing leads through');
    return { processed: 0, succeeded: 0, failed: 0, skipped: leads.length };
  }

  const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
  const queue = new PQueue({ concurrency: 5, interval: 60_000, intervalCap: 200 });

  let succeeded = 0;
  let failed = 0;
  let skipped = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalThinkingTokens = 0;
  let groundedCalls = 0;

  const db = getDb();
  const updateLead = db.prepare(`UPDATE leads SET website = ?, one_liner = ?, industry = ?, updated_at = unixepoch() WHERE id = ?`);

  for (const lead of leads) {
    queue.add(async () => {
      try {
        if (dryRun) {
          console.log(`  [gemini] DRY RUN: Would verify ${lead.companyName}`);
          return;
        }

        // Deterministic gate: skip leads whose only URL is a package registry / code host
        if (lead.website && isPackageRegistryUrl(lead.website)) {
          console.log(`  [gemini] ${lead.companyName} — skipped (non-company URL: ${lead.website})`);
          updateLeadStatus(lead.id, 'skipped');
          skipped++;
          return;
        }

        const needsWebsite = !isValidUrl(lead.website);
        console.log(`  [gemini] Verifying ${lead.companyName} (grounded)...`);

        // Always use grounding — LLM knowledge alone can't be trusted for new companies
        const geminiConfig: Record<string, unknown> = {
          temperature: 0,
          tools: [{ googleSearch: {} }],
        };

        const response = await ai.models.generateContent({
          model: MODEL,
          contents: buildPrompt(lead),
          config: geminiConfig,
        });

        // Track token usage
        const usage = response.usageMetadata;
        const inputTk = usage?.promptTokenCount ?? 0;
        const outputTk = usage?.candidatesTokenCount ?? 0;
        const thinkTk = (usage as Record<string, unknown>)?.thoughtsTokenCount as number ?? 0;
        totalInputTokens += inputTk;
        totalOutputTokens += outputTk;
        totalThinkingTokens += thinkTk;

        groundedCalls++;

        const text = response.text ?? '';
        const result = parseResponse(text);

        if (!result) {
          console.log(`  [gemini] Could not parse response for ${lead.companyName}`);
          failed++;
          return;
        }

        if (!result.isReal) {
          console.log(`  [gemini] ${lead.companyName} — not a real/active company, skipping`);
          updateLeadStatus(lead.id, 'skipped');
          skipped++;
          return;
        }

        // Update lead with verified data — reject registry URLs from Gemini
        const geminiWebsite = isValidUrl(result.website) && !isPackageRegistryUrl(result.website)
          ? result.website
          : '';
        const newWebsite = needsWebsite && geminiWebsite
          ? geminiWebsite
          : lead.website;
        const newOneLiner = !lead.oneLiner && result.oneLiner ? result.oneLiner : lead.oneLiner;
        const newIndustry = !lead.industry && result.industry ? result.industry : lead.industry;

        updateLead.run(newWebsite, newOneLiner, newIndustry, lead.id);

        // If we still have no website after grounding, skip
        if (!isValidUrl(newWebsite)) {
          console.log(`  [gemini] ${lead.companyName} — verified but no website found, skipping`);
          updateLeadStatus(lead.id, 'skipped');
          skipped++;
          return;
        }

        // Calculate per-lead cost
        const tokenCost = (inputTk / 1_000_000) * INPUT_PRICE_PER_M + (outputTk / 1_000_000) * OUTPUT_PRICE_PER_M;
        const groundingCost = GROUNDING_PRICE_PER_QUERY;
        const leadCost = tokenCost + groundingCost;

        logLeadAnalytics({
          leadId: lead.id,
          stage: 'verify',
          provider: 'google',
          model: MODEL,
          inputTokens: inputTk,
          outputTokens: outputTk,
          thinkingTokens: thinkTk,
          totalTokens: inputTk + outputTk + thinkTk,
          costUsd: leadCost,
          grounded: true,
          metadata: { website: newWebsite, industry: newIndustry, oneLiner: newOneLiner },
        });

        // Mark as verified so we don't re-verify on next run
        updateLeadStatus(lead.id, 'verified');

        console.log(`  [gemini] ${lead.companyName} — verified ✓ ${newWebsite} | ${inputTk}+${outputTk} tokens | $${leadCost.toFixed(6)}`);
        succeeded++;
      } catch (err) {
        failed++;
        console.error(`  [gemini] Error verifying ${lead.companyName}:`, (err as Error).message);
      }
    });
  }

  await queue.onIdle();

  // Calculate total costs
  const totalTokenCost = (totalInputTokens / 1_000_000) * INPUT_PRICE_PER_M + (totalOutputTokens / 1_000_000) * OUTPUT_PRICE_PER_M;
  const totalGroundingCost = groundedCalls * GROUNDING_PRICE_PER_QUERY;
  const totalCost = totalTokenCost + totalGroundingCost;

  console.log(`[gemini] Done: ${succeeded} verified, ${skipped} skipped, ${failed} failed`);
  console.log(`[gemini] Calls: ${groundedCalls} grounded`);
  console.log(`[gemini] Tokens: ${totalInputTokens.toLocaleString('en-US')} in + ${totalOutputTokens.toLocaleString('en-US')} out + ${totalThinkingTokens.toLocaleString('en-US')} thinking`);
  console.log(`[gemini] Cost: $${totalCost.toFixed(6)} (tokens: $${totalTokenCost.toFixed(6)} + grounding: $${totalGroundingCost.toFixed(6)})`);

  if (succeeded > 0) {
    logCredits('gemini_verify', totalCost, succeeded);
  }

  return { processed: leads.length, succeeded, failed, skipped };
}
