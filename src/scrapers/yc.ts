/**
 * YC Scraper — uses yc-oss.github.io/api (daily-updated JSON mirror)
 */

import { insertLeadsBatch } from '../db/queries.js';

const BASE_URL = 'https://yc-oss.github.io/api';

interface YCMeta {
  batches: Record<string, { name: string; count: number; api: string }>;
}

interface YCCompany {
  name: string;
  slug: string;
  website: string;
  url: string;
  one_liner: string;
  long_description: string;
  batch: string;
  status: string;
  team_size: number;
  industry: string;
  industries: string[];
  tags: string[];
  regions: string[];
  stage: string;
  all_locations: string;
  isHiring: boolean;
}

// Chronological season order for sorting batches
const SEASON_ORDER: Record<string, number> = { winter: 0, spring: 1, summer: 2, fall: 3 };

function parseBatchSlug(slug: string): { year: number; seasonIdx: number } | null {
  const match = slug.match(/^(winter|spring|summer|fall)-(\d{4})$/);
  if (!match) return null;
  return { year: Number(match[2]), seasonIdx: SEASON_ORDER[match[1]] ?? 0 };
}

function normalizeBatchSlug(input: string): string {
  // Handle "Winter 2026" → "winter-2026"
  return input.toLowerCase().replace(/\s+/g, '-').trim();
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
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

export async function scrapeYC(options: {
  batch?: string;
  limit: number;
}): Promise<{ processed: number; succeeded: number }> {
  const { batch, limit } = options;

  let batchSlug = batch ? normalizeBatchSlug(batch) : undefined;

  if (!batchSlug || batchSlug === 'latest') {
    const meta = await fetchJson<YCMeta>(`${BASE_URL}/meta.json`);
    const batchKeys = Object.keys(meta.batches).filter((k) => k !== 'unspecified');

    // Sort chronologically, not alphabetically
    batchKeys.sort((a, b) => {
      const pa = parseBatchSlug(a);
      const pb = parseBatchSlug(b);
      if (!pa || !pb) return a.localeCompare(b);
      if (pa.year !== pb.year) return pa.year - pb.year;
      return pa.seasonIdx - pb.seasonIdx;
    });

    if (batchKeys.length === 0) {
      throw new Error('No batches found in YC meta.json');
    }
    batchSlug = batchKeys[batchKeys.length - 1];
    console.log(`[yc] Using latest batch: ${batchSlug}`);
  }

  console.log(`[yc] Fetching batch ${batchSlug}...`);
  const companies = await fetchJson<YCCompany[]>(`${BASE_URL}/batches/${batchSlug}.json`);

  const active = companies
    .filter((c) => c.status === 'Active' && isValidUrl(c.website))
    .slice(0, limit);

  console.log(`[yc] Found ${active.length} active companies with valid websites (of ${companies.length} total)`);

  const leads = active.map((c) => ({
    companyName: c.name,
    website: c.website,
    oneLiner: c.one_liner || '',
    industry: c.industry || '',
    fundingInfo: `YC ${c.batch}`,
    source: 'yc' as const,
    teamSize: c.team_size || null,
    meta: JSON.stringify({
      batch: c.batch,
      tags: c.tags,
      industries: c.industries,
      locations: c.all_locations,
      stage: c.stage,
      longDescription: (c.long_description || '').slice(0, 500),
      isHiring: c.isHiring,
    }),
  }));

  const inserted = insertLeadsBatch(leads);
  console.log(`[yc] Inserted ${inserted} new leads (${leads.length - inserted} duplicates skipped)`);
  return { processed: leads.length, succeeded: inserted };
}
