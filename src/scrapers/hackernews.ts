/**
 * Hacker News Scraper — uses hn.algolia.com/api
 *
 * Targets "Show HN" and "Launch HN" posts from the last 30 days.
 * Only extracts titles with a clear separator (–, -, —) to avoid garbage names.
 */

import { insertLeadsBatch } from '../db/queries.js';

const API_URL = 'https://hn.algolia.com/api/v1/search_by_date';

interface HNHit {
  title: string;
  url: string | null;
  objectID: string;
  created_at: string;
  created_at_i: number;
  points: number;
  num_comments: number;
  author: string;
  story_text: string | null;
}

interface HNResponse {
  hits: HNHit[];
  nbHits: number;
  nbPages: number;
}

// Only match titles with a separator — avoids capturing full sentences as company names
// "Show HN: ProductName (YC W25) – description"
// "Show HN: ProductName – description"
const TITLE_PATTERNS = [
  /^(?:Show|Launch)\s+HN:\s*(.+?)\s*\(YC\s+([A-Z]\d{2})\)\s*[–\-—]\s*(.*)/i,
  /^(?:Show|Launch)\s+HN:\s*(.+?)\s*[–\-—]\s*(.*)/i,
];

const MAX_COMPANY_NAME_LENGTH = 50;

interface ParsedHN {
  companyName: string;
  oneLiner: string;
  ycBatch: string;
  url: string;
  hnId: string;
  points: number;
  storyText: string;
}

function parseTitle(hit: HNHit): ParsedHN | null {
  const title = hit.title;
  if (!title) return null;

  for (const pattern of TITLE_PATTERNS) {
    const match = title.match(pattern);
    if (!match) continue;

    const companyName = match[1].trim();

    // Reject names that are clearly descriptions, not company names
    if (companyName.length > MAX_COMPANY_NAME_LENGTH) return null;
    if (/^(I |A |An |The |My |We |How |Using |Building )/i.test(companyName)) return null;

    const hasYCBatch = pattern.source.includes('YC');
    const ycBatch = hasYCBatch ? match[2] : '';
    const description = hasYCBatch ? (match[3]?.trim() || '') : (match[2]?.trim() || '');

    return {
      companyName,
      oneLiner: description,
      ycBatch,
      url: hit.url || '',
      hnId: hit.objectID,
      points: hit.points || 0,
      storyText: (hit.story_text || '').slice(0, 500),
    };
  }

  return null;
}

async function fetchHNPage(query: string, tag: string, thirtyDaysAgo: number, page: number): Promise<HNResponse> {
  const params = new URLSearchParams({
    query,
    tags: tag,
    numericFilters: `created_at_i>${thirtyDaysAgo}`,
    hitsPerPage: '50',
    page: String(page),
  });

  const res = await fetch(`${API_URL}?${params}`);
  if (!res.ok) throw new Error(`HN API error: ${res.status}`);
  return res.json() as Promise<HNResponse>;
}

async function fetchAllPages(query: string, tag: string, thirtyDaysAgo: number, limit: number): Promise<ParsedHN[]> {
  const allParsed: ParsedHN[] = [];
  let page = 0;

  while (allParsed.length < limit) {
    const data = await fetchHNPage(query, tag, thirtyDaysAgo, page);
    if (data.hits.length === 0) break;

    for (const hit of data.hits) {
      if (allParsed.length >= limit) break;
      const parsed = parseTitle(hit);
      if (parsed) allParsed.push(parsed);
    }

    page++;
    if (page >= data.nbPages) break;
  }

  return allParsed;
}

export async function scrapeHackerNews(limit: number): Promise<{ processed: number; succeeded: number }> {
  console.log('[hn] Fetching Show HN / Launch HN posts...');

  const thirtyDaysAgo = Math.floor(Date.now() / 1000) - 30 * 24 * 60 * 60;

  // Fetch both Show HN and Launch HN with correct tags and pagination
  const [showResults, launchResults] = await Promise.all([
    fetchAllPages('Show HN', 'show_hn', thirtyDaysAgo, limit),
    fetchAllPages('Launch HN', 'launch_hn', thirtyDaysAgo, limit),
  ]);

  // Deduplicate by company name (case-insensitive)
  const seen = new Set<string>();
  const allParsed: ParsedHN[] = [];

  for (const item of [...launchResults, ...showResults]) {
    const key = item.companyName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    allParsed.push(item);
    if (allParsed.length >= limit) break;
  }

  console.log(`[hn] Parsed ${allParsed.length} startup posts (${showResults.length} Show HN, ${launchResults.length} Launch HN)`);

  const leads = allParsed.map((p) => ({
    companyName: p.companyName,
    website: p.url,
    oneLiner: p.oneLiner,
    industry: '',
    fundingInfo: p.ycBatch ? `YC ${p.ycBatch}` : '',
    source: 'hackernews' as const,
    meta: JSON.stringify({
      hnId: p.hnId,
      points: p.points,
      ycBatch: p.ycBatch,
      storyText: p.storyText,
    }),
  }));

  const inserted = insertLeadsBatch(leads);
  console.log(`[hn] Inserted ${inserted} new leads (${leads.length - inserted} duplicates skipped)`);
  return { processed: leads.length, succeeded: inserted };
}
