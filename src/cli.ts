/**
 * CLI Entry Point — commander-based CLI
 *
 * Pipeline: scrape → generate (LLMC handles enrichment) → draft (IMAP)
 */

import { Command } from 'commander';
import { getDb, closeDb } from './db/client.js';
import { config } from './config.js';

const program = new Command();

program
  .name('outreach')
  .description('Autonomous cold email outreach pipeline: scrape → generate → draft')
  .version('1.0.0');

/** Wrap action handlers with DB init + cleanup */
function withDb(fn: () => Promise<void>): () => Promise<void> {
  return async () => {
    getDb(config.dbPath);
    try {
      await fn();
    } finally {
      closeDb();
    }
  };
}

// ── import ──────────────────────────────────────────────────────────────

program
  .command('import <file>')
  .description('Import leads from a text file (one "companyname,website" per line)')
  .action((file) => withDb(async () => {
    const { readFileSync } = await import('node:fs');
    const { insertLeadsBatch } = await import('./db/queries.js');

    const content = readFileSync(file, 'utf-8');
    const lines = content.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

    const leads = lines.map((line) => {
      const [companyName, website] = line.split(',').map((s) => s.trim());
      return {
        companyName: companyName || '',
        website: website || '',
        source: 'manual' as const,
      };
    }).filter((l) => l.companyName);

    const inserted = insertLeadsBatch(leads);
    console.log(`Imported ${inserted} leads from ${lines.length} lines (${leads.length - inserted} duplicates skipped)`);
  })());

// ── scrape ──────────────────────────────────────────────────────────────

program
  .command('scrape')
  .description('Scrape leads from configured sources into SQLite')
  .option('--source <source>', 'yc | techcrunch | hackernews | all', 'all')
  .option('--batch <batch>', 'YC batch slug (default: latest)', 'latest')
  .option('--limit <n>', 'Max leads per source', '200')
  .action((opts) => withDb(async () => {
    const { runPipeline } = await import('./pipeline/runner.js');
    await runPipeline({
      stages: ['scrape'],
      dryRun: false,
      limit: Number(opts.limit),
      source: opts.source,
      batch: opts.batch,
    });
  })());

// ── verify ──────────────────────────────────────────────────────────────

program
  .command('verify')
  .description('Verify leads via Gemini grounding (find websites, filter fake companies)')
  .option('--limit <n>', 'Max leads to verify', '100')
  .option('--dry-run', 'Preview without calling API', false)
  .action((opts) => withDb(async () => {
    const { runPipeline } = await import('./pipeline/runner.js');
    await runPipeline({
      stages: ['verify'],
      dryRun: opts.dryRun,
      limit: Number(opts.limit),
    });
  })());

// ── generate ────────────────────────────────────────────────────────────

program
  .command('generate')
  .description('Generate personalized emails via LLM Conveyors B2B agent')
  .option('--limit <n>', 'Max emails to generate', '50')
  .option('--dry-run', 'Preview without calling API', false)
  .action((opts) => withDb(async () => {
    const { runPipeline } = await import('./pipeline/runner.js');
    await runPipeline({
      stages: ['generate'],
      dryRun: opts.dryRun,
      limit: Number(opts.limit),
    });
  })());

// ── draft ────────────────────────────────────────────────────────────

program
  .command('draft')
  .description('Create email drafts in business email via IMAP')
  .option('--limit <n>', 'Max drafts to create', '50')
  .option('--dry-run', 'Preview without creating drafts', false)
  .action((opts) => withDb(async () => {
    const { createDraftsFromOutreach } = await import('./sending/imap-draft.js');
    await createDraftsFromOutreach({
      imapHost: config.imapHost,
      imapPort: config.imapPort,
      imapUser: config.imapUser,
      imapPassword: config.imapPassword,
      fromEmail: config.fromEmail,
      fromName: config.fromName || undefined,
      limit: Number(opts.limit),
      dryRun: opts.dryRun,
    });
  })());

// ── pipeline ────────────────────────────────────────────────────────────

program
  .command('pipeline')
  .description('Run full pipeline: scrape → verify → generate → draft')
  .option('--dry-run', 'Dry run all stages', false)
  .option('--limit <n>', 'Per-stage limit', '200')
  .action((opts) => withDb(async () => {
    const { runPipeline } = await import('./pipeline/runner.js');
    await runPipeline({
      dryRun: opts.dryRun,
      limit: Number(opts.limit),
    });
  })());

// ── report ──────────────────────────────────────────────────────────────

program
  .command('report')
  .description('Show pipeline metrics')
  .option('--format <format>', 'table | json | csv', 'table')
  .action((opts) => withDb(async () => {
    const { getReport } = await import('./db/queries.js');
    const report = getReport();

    if (opts.format === 'json') {
      console.log(JSON.stringify(report, null, 2));
    } else if (opts.format === 'csv') {
      console.log('metric,value');
      console.log(`total_leads,${report.totalLeads}`);
      console.log(`total_contacts,${report.totalContacts}`);
      console.log(`total_outreach,${report.totalOutreach}`);
      console.log(`total_drafted,${report.totalDrafted}`);
      console.log(`today_credits,${report.todayCredits}`);
      for (const [status, count] of Object.entries(report.byStatus)) {
        console.log(`leads_${status},${count}`);
      }
      for (const [source, count] of Object.entries(report.bySource)) {
        console.log(`source_${source},${count}`);
      }
    } else {
      console.log('\n=== Pipeline Report ===\n');
      console.log(`Total Leads:    ${report.totalLeads}`);
      console.log(`Total Contacts: ${report.totalContacts}`);
      console.log(`Total Outreach: ${report.totalOutreach}`);
      console.log(`Total Drafted:  ${report.totalDrafted}`);
      console.log(`Credits Today:  ${report.todayCredits}`);

      if (Object.keys(report.byStatus).length > 0) {
        console.log('\nLeads by Status:');
        for (const [status, count] of Object.entries(report.byStatus)) {
          console.log(`  ${status}: ${count}`);
        }
      }

      if (Object.keys(report.bySource).length > 0) {
        console.log('\nLeads by Source:');
        for (const [source, count] of Object.entries(report.bySource)) {
          console.log(`  ${source}: ${count}`);
        }
      }

      if (report.recentRuns.length > 0) {
        console.log('\nRecent Runs:');
        for (const run of report.recentRuns) {
          const date = new Date(run.startedAt * 1000).toISOString().slice(0, 19);
          console.log(`  ${date} | ${run.stage.padEnd(10)} | ${run.status.padEnd(10)} | ${run.succeeded}/${run.processed} (${(run.durationMs / 1000).toFixed(1)}s)`);
        }
      }
      console.log('');
    }
  })());

// ── list ────────────────────────────────────────────────────────────────

program
  .command('list')
  .description('List leads by status')
  .option('--status <status>', 'scraped | generated | drafted | sent | all', 'all')
  .option('--source <source>', 'Filter by source')
  .option('--limit <n>', 'Max results', '50')
  .action((opts) => withDb(async () => {
    const { getLeadsByStatus, getLeadsBySource, getAllLeads } = await import('./db/queries.js');

    let leads;
    if (opts.source) {
      leads = getLeadsBySource(opts.source, Number(opts.limit));
    } else if (opts.status && opts.status !== 'all') {
      leads = getLeadsByStatus(opts.status, Number(opts.limit));
    } else {
      leads = getAllLeads(Number(opts.limit));
    }

    if (leads.length === 0) {
      console.log('No leads found.');
    } else {
      console.log(`\nShowing ${leads.length} leads:\n`);
      for (const lead of leads) {
        const name = (lead.companyName ?? '(unknown)').padEnd(30).slice(0, 30);
        console.log(`  [${lead.status.padEnd(10)}] ${name} | ${lead.source.padEnd(12)} | ${lead.website || 'no website'}`);
      }
      console.log('');
    }
  })());

// ── db-reset ────────────────────────────────────────────────────────────

program
  .command('db-reset')
  .description('Drop and recreate all tables (destructive!)')
  .action(() => withDb(async () => {
    const { resetDatabase } = await import('./db/queries.js');
    resetDatabase();
    console.log('Database reset complete.');
  })());

program.parse();
