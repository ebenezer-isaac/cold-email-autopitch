/**
 * LLM Conveyors B2B Agent Integration
 *
 * Uses the official `llmconveyors` npm SDK to generate personalized cold emails.
 * LLMC handles contact enrichment internally — no Apollo needed.
 * Rate limit: 10 req/60s — p-queue { concurrency: 2, interval: 60_000, intervalCap: 10 }
 */

import { LLMConveyors } from 'llmconveyors';
import PQueue from 'p-queue';
import { config } from '../config.js';
import {
  getLeadsByStatus,
  insertOutreach,
  updateLeadStatus,
  upsertContact,
  logLeadAnalytics,
} from '../db/queries.js';
import type { StageResult } from '../types.js';

export interface GeneratedEmail {
  leadId: number;
  companyName: string;
  subject: string;
  body: string;
  contactEmail: string;
  contactName: string;
}

interface ArtifactPayload {
  content?: string;
  subject?: string;
  body?: string;
  toAddress?: string;
  name?: string;
  title?: string;
  email?: string;
}

interface LLMCArtifact {
  id?: string;
  type: string;
  payload: ArtifactPayload;
}

function parseArtifacts(artifacts: readonly Record<string, unknown>[], companyName: string): {
  subject: string;
  body: string;
  contactEmail: string;
  contactName: string;
  contactTitle: string;
} {
  let subject = '';
  let body = '';
  let contactEmail = '';
  let contactName = '';
  let contactTitle = '';

  for (const raw of artifacts) {
    const a = raw as unknown as LLMCArtifact;
    const type = (a.type || '').toLowerCase();
    const payload = a.payload || {};

    if (type === 'cold-email' || type === 'email') {
      subject = payload.subject || '';
      body = payload.body || '';
      contactEmail = payload.toAddress || '';

      if (!subject && !body && payload.content) {
        const subjectMatch = payload.content.match(/^Subject:\s*(.+?)(?:\n|$)/im);
        if (subjectMatch) {
          subject = subjectMatch[1].trim();
          body = payload.content.replace(/^Subject:\s*.+?\n/im, '').trim();
        } else {
          body = payload.content;
        }
      }
    } else if (type === 'person-research' || type === 'contact') {
      contactName = payload.name || '';
      contactTitle = payload.title || '';
      if (payload.email) contactEmail = payload.email;
    }
  }

  if (!subject && body) {
    subject = `Quick intro — ${companyName}`;
  }

  return { subject, body, contactEmail, contactName, contactTitle };
}

/** Fetch cost metadata from LLMC usage logs for a specific session */
async function fetchCostMetadata(client: LLMConveyors, sessionId: string): Promise<{ costUsd: number; totalTokens: number }> {
  let costUsd = 0;
  let totalTokens = 0;

  try {
    const logsResponse = await client.settings.getUsageLogs({ limit: 20 });
    // The actual API returns { logs: [...] } with sessionId, cost, tokens fields
    // SDK types say PaginatedResponse<UsageLogEntry> with { data: [...] }
    // Handle both shapes defensively
    const rawLogs = logsResponse as unknown as Record<string, unknown>;
    const entries = (
      Array.isArray(rawLogs.logs) ? rawLogs.logs :
      Array.isArray(rawLogs.data) ? rawLogs.data : []
    ) as Array<{
      sessionId?: string;
      cost?: { providerCostUsd?: number; totalCredits?: number };
      tokens?: { totalTokens?: number };
    }>;

    for (const log of entries) {
      if (log.sessionId === sessionId) {
        costUsd += log.cost?.providerCostUsd ?? 0;
        totalTokens += log.tokens?.totalTokens ?? 0;
      }
    }
  } catch (err) {
    console.log(`    [llmc] Could not fetch cost metadata: ${(err as Error).message}`);
  }

  return { costUsd, totalTokens };
}

export async function generateEmails(options: {
  limit: number;
  dryRun: boolean;
}): Promise<GeneratedEmail[]> {
  const { limit, dryRun } = options;

  const leads = getLeadsByStatus('verified', limit);
  console.log(`[llmc] Found ${leads.length} verified leads to process`);

  if (leads.length === 0) return [];

  const client = new LLMConveyors({ apiKey: config.llmcApiKey });
  const queue = new PQueue({ concurrency: 2, interval: 60_000, intervalCap: 10 });

  let succeeded = 0;
  let failed = 0;
  const generated: GeneratedEmail[] = [];

  for (const lead of leads) {
    queue.add(async () => {
      try {
        if (dryRun) {
          console.log(`  [llmc] DRY RUN: Would generate email for ${lead.companyName} (${lead.website})`);
          return;
        }

        console.log(`  [llmc] Generating email for ${lead.companyName} (${lead.website || 'no website'})...`);
        const startTime = Date.now();

        const result = await client.agents.run('b2b-sales', {
          companyName: lead.companyName,
          companyWebsite: lead.website,
          strategy: config.userCompanyContext || undefined,
          tier: config.llmcTier || undefined,
        } as Record<string, unknown> & { companyName: string; companyWebsite: string }, {
          onProgress: (step: string, percent: number, message?: string) => {
            console.log(`    [llmc] [${percent}%] ${step}${message ? ': ' + message : ''}`);
          },
        });

        const durationMs = Date.now() - startTime;

        // C2: Check result.success before parsing
        if (!result.success) {
          const warningStr = (result.warnings || []).join('; ');
          console.error(`  [llmc] LLMC returned success=false for ${lead.companyName}: ${warningStr}`);
          failed++;
          return;
        }

        // M7: Log any warnings
        if (result.warnings && result.warnings.length > 0) {
          console.log(`  [llmc] Warnings for ${lead.companyName}: ${result.warnings.join('; ')}`);
        }

        const artifacts = result.artifacts || [];
        const parsed = parseArtifacts(artifacts, lead.companyName);

        if (!parsed.subject && !parsed.body) {
          console.error(`  [llmc] No email content in artifacts for ${lead.companyName}`);
          console.error(`  [llmc] Artifact types: ${artifacts.map((a) => (a as { type?: string }).type).join(', ')}`);
          failed++;
          return;
        }

        // Fetch cost metadata
        const { costUsd, totalTokens } = await fetchCostMetadata(client, result.sessionId);
        const durationMin = (durationMs / 60_000).toFixed(1);
        const costStr = costUsd > 0 ? `$${costUsd.toFixed(4)}` : 'N/A';

        const costFooter = `\n\n---\nGenerated by LLM Conveyors B2B Agent | ${durationMin} min | Cost: ${costStr} | Tokens: ${totalTokens.toLocaleString('en-US')}`;
        const bodyWithMeta = parsed.body + costFooter;

        console.log(`  [llmc] Email for ${lead.companyName}:`);
        console.log(`    To: ${parsed.contactEmail || '(no contact found)'}`);
        console.log(`    Subject: ${parsed.subject}`);
        console.log(`    Cost: ${costStr} | Duration: ${durationMin}min | Tokens: ${totalTokens}`);

        // C1: Always upsert a contact row (even with empty email) to avoid FK violation
        const contactId = upsertContact({
          leadId: lead.id,
          fullName: parsed.contactName || 'Decision Maker',
          email: parsed.contactEmail || '',
          title: parsed.contactTitle || '',
          contactSourceId: `llmc_${result.jobId || lead.id}`,
        });

        insertOutreach({
          contactId,
          leadId: lead.id,
          subject: parsed.subject,
          body: bodyWithMeta,
          llmcJobId: result.jobId || '',
          llmcGenerationId: result.generationId || '',
          generateDurationMs: durationMs,
        });

        // Log per-lead analytics
        logLeadAnalytics({
          leadId: lead.id,
          stage: 'generate',
          provider: 'llmconveyors',
          model: 'b2b-sales',
          totalTokens: totalTokens,
          costUsd: costUsd,
          durationMs: durationMs,
          metadata: {
            contactEmail: parsed.contactEmail,
            contactName: parsed.contactName,
            jobId: result.jobId,
            sessionId: result.sessionId,
          },
        });

        updateLeadStatus(lead.id, 'generated');
        succeeded++;

        generated.push({
          leadId: lead.id,
          companyName: lead.companyName,
          subject: parsed.subject,
          body: bodyWithMeta,
          contactEmail: parsed.contactEmail || '',
          contactName: parsed.contactName || '',
        });

        console.log(`  [llmc] Generated email for ${lead.companyName} (${durationMs}ms)`);
      } catch (err) {
        failed++;
        console.error(`  [llmc] Error for ${lead.companyName}:`, (err as Error).message);
      }
    });
  }

  await queue.onIdle();
  console.log(`[llmc] Done: ${succeeded} generated, ${failed} failed`);
  return generated;
}
