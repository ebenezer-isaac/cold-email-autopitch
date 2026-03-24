/**
 * Pipeline Runner — orchestrates all stages sequentially
 *
 * Flow: scrape → verify (Gemini grounding) → generate (LLMC) → draft (IMAP)
 */

import { insertRun, updateRun } from '../db/queries.js';
import { scrapeYC } from '../scrapers/yc.js';
import { scrapeTechCrunch } from '../scrapers/techcrunch.js';
import { scrapeHackerNews } from '../scrapers/hackernews.js';
import { verifyLeads } from '../verification/gemini-ground.js';
import { generateEmails } from '../generation/llmconveyors.js';
import { createDraftsFromOutreach } from '../sending/imap-draft.js';
import { syncByoKey } from './byo-sync.js';
import { config } from '../config.js';
import type { StageResult } from '../types.js';

const ALL_STAGES = ['scrape', 'verify', 'generate', 'draft'] as const;

async function runStage(
  stageName: string,
  fn: () => Promise<Partial<StageResult>>,
): Promise<void> {
  const runId = insertRun(stageName);
  const start = Date.now();

  try {
    console.log(`\n=== Stage: ${stageName} ===`);
    const result = await fn();
    const durationMs = Date.now() - start;

    updateRun(runId, {
      status: 'completed',
      processed: result.processed ?? 0,
      succeeded: result.succeeded ?? 0,
      failed: result.failed ?? 0,
      durationMs,
    });

    console.log(`=== ${stageName} completed in ${(durationMs / 1000).toFixed(1)}s ===\n`);
  } catch (err) {
    const durationMs = Date.now() - start;
    updateRun(runId, {
      status: 'failed',
      processed: 0,
      succeeded: 0,
      failed: 0,
      durationMs,
      error: (err as Error).message,
    });
    console.error(`=== ${stageName} FAILED: ${(err as Error).message} ===\n`);
    throw err;
  }
}

export async function runPipeline(options: {
  stages?: string[];
  dryRun: boolean;
  limit: number;
  source?: string;
  batch?: string;
}): Promise<void> {
  const stages = options.stages && options.stages.length > 0
    ? options.stages
    : [...ALL_STAGES];

  console.log(`Pipeline: running stages [${stages.join(', ')}]`);
  if (options.dryRun) console.log('DRY RUN mode — no API calls will be made');

  // Sync BYO key before any stage that uses LLMC or Gemini
  if (!options.dryRun && (stages.includes('verify') || stages.includes('generate'))) {
    await syncByoKey();
  }

  for (const stage of stages) {
    switch (stage) {
      case 'scrape':
        // M4: Each scraper isolated — one failure doesn't block others
        await runStage('scrape', async () => {
          const source = options.source || 'all';
          let totalProcessed = 0;
          let totalSucceeded = 0;

          if (source === 'all' || source === 'yc') {
            try {
              const r = await scrapeYC({ batch: options.batch, limit: options.limit });
              totalProcessed += r.processed;
              totalSucceeded += r.succeeded;
            } catch (err) {
              console.error(`[scrape] YC scraper failed: ${(err as Error).message}`);
            }
          }
          if (source === 'all' || source === 'techcrunch') {
            try {
              const r = await scrapeTechCrunch(options.limit);
              totalProcessed += r.processed;
              totalSucceeded += r.succeeded;
            } catch (err) {
              console.error(`[scrape] TechCrunch scraper failed: ${(err as Error).message}`);
            }
          }
          if (source === 'all' || source === 'hackernews') {
            try {
              const r = await scrapeHackerNews(options.limit);
              totalProcessed += r.processed;
              totalSucceeded += r.succeeded;
            } catch (err) {
              console.error(`[scrape] HN scraper failed: ${(err as Error).message}`);
            }
          }

          return { processed: totalProcessed, succeeded: totalSucceeded, failed: 0 };
        });
        break;

      case 'verify':
        await runStage('verify', () =>
          verifyLeads({ limit: options.limit, dryRun: options.dryRun }),
        );
        break;

      case 'generate':
        await runStage('generate', async () => {
          const results = await generateEmails({ limit: options.limit, dryRun: options.dryRun });
          return { processed: results.length, succeeded: results.length, failed: 0 };
        });
        break;

      case 'draft':
        await runStage('draft', async () => {
          const result = await createDraftsFromOutreach({
            imapHost: config.imapHost,
            imapPort: config.imapPort,
            imapUser: config.imapUser,
            imapPassword: config.imapPassword,
            fromEmail: config.fromEmail,
            fromName: config.fromName || undefined,
            limit: options.limit,
            dryRun: options.dryRun,
          });
          return { processed: result.succeeded + result.failed, succeeded: result.succeeded, failed: result.failed };
        });
        break;

      default:
        console.warn(`Unknown stage: ${stage}`);
    }
  }

  console.log('Pipeline complete.');
}
