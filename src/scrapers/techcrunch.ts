/**
 * TechCrunch Funding RSS Scraper
 *
 * Parses RSS feed at https://techcrunch.com/tag/funding/feed/
 * Extracts company names + funding amounts from article titles using regex.
 */

import RssParser from 'rss-parser';
import { insertLeadsBatch } from '../db/queries.js';

const FEED_URL = 'https://techcrunch.com/tag/funding/feed/';

const FUNDING_PATTERNS = [
  /^(.+?)\s+raises?\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+raised\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+closes?\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+lands?\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+secures?\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+gets?\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+nabs?\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+scores?\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+grabs?\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+snags?\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+bags?\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+locks?\s+down\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+pulls?\s+in\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+hauls?\s+in\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+picks?\s+up\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
  /^(.+?)\s+reels?\s+in\s+\$([0-9.,]+\s*(?:million|billion|[MBmb]))/i,
];

// Reject company names that are clearly narrative/preamble
const REJECT_PREFIXES = /^(How |Why |What |When |Where |Who |TechCrunch\+|This |These |The \d|A \d|\d)/i;
const MAX_COMPANY_NAME_LENGTH = 60;

interface ParsedFunding {
  companyName: string;
  fundingInfo: string;
  link: string;
  pubDate: string;
}

function parseFundingFromTitle(title: string, link: string, pubDate: string): ParsedFunding | null {
  for (const pattern of FUNDING_PATTERNS) {
    const match = title.match(pattern);
    if (match) {
      let companyName = match[1].trim();

      // Strip common prefixes
      companyName = companyName.replace(/^TechCrunch:\s*/i, '');

      // Reject narrative headlines and overly long names
      if (REJECT_PREFIXES.test(companyName)) return null;
      if (companyName.length > MAX_COMPANY_NAME_LENGTH) return null;

      // Strip trailing em-dash parentheticals: "Acme — the AI startup —" → "Acme"
      companyName = companyName.replace(/\s*[–—]\s*.+$/, '').trim();

      if (!companyName) return null;

      const fundingInfo = `$${match[2].trim()}`;
      return { companyName, fundingInfo, link, pubDate };
    }
  }
  return null;
}

export async function scrapeTechCrunch(limit: number): Promise<{ processed: number; succeeded: number }> {
  console.log('[techcrunch] Fetching RSS feed...');

  const parser = new RssParser();

  let feed;
  try {
    feed = await parser.parseURL(FEED_URL);
  } catch (err) {
    console.error(`[techcrunch] Failed to fetch RSS feed: ${(err as Error).message}`);
    return { processed: 0, succeeded: 0 };
  }

  const parsed: ParsedFunding[] = [];

  for (const item of feed.items) {
    if (parsed.length >= limit) break;
    if (!item.title) continue;

    const result = parseFundingFromTitle(item.title, item.link || '', item.pubDate || item.isoDate || '');
    if (result) {
      parsed.push(result);
    }
  }

  console.log(`[techcrunch] Extracted ${parsed.length} funding announcements from ${feed.items.length} articles`);

  if (parsed.length === 0) {
    return { processed: 0, succeeded: 0 };
  }

  const leads = parsed.map((p) => ({
    companyName: p.companyName,
    website: '', // TC RSS doesn't provide company websites
    oneLiner: '',
    industry: '',
    fundingInfo: p.fundingInfo,
    source: 'techcrunch' as const,
    meta: JSON.stringify({ articleUrl: p.link, pubDate: p.pubDate }),
  }));

  const inserted = insertLeadsBatch(leads);
  console.log(`[techcrunch] Inserted ${inserted} new leads (${leads.length - inserted} duplicates skipped)`);
  console.log(`[techcrunch] Note: TC leads have no website — LLMC will attempt research by company name only`);
  return { processed: leads.length, succeeded: inserted };
}
