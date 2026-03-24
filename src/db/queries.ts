import type Database from 'better-sqlite3';
import { getDb } from './client.js';
import { SCHEMA } from './schema.js';
import type { Lead, LeadStatus, LeadSource, Contact, OutreachRecord } from '../types.js';

function db(): Database.Database {
  return getDb();
}

// ── Leads ──────────────────────────────────────────────────────────────

export function insertLead(lead: {
  companyName: string;
  website: string;
  oneLiner?: string;
  industry?: string;
  fundingInfo?: string;
  source: LeadSource;
  teamSize?: number | null;
  meta?: string;
}): Database.RunResult {
  const stmt = db().prepare(`
    INSERT OR IGNORE INTO leads (company_name, website, one_liner, industry, funding_info, source, team_size, meta)
    VALUES (@companyName, @website, @oneLiner, @industry, @fundingInfo, @source, @teamSize, @meta)
  `);
  return stmt.run({
    companyName: lead.companyName,
    website: lead.website || '',
    oneLiner: lead.oneLiner || '',
    industry: lead.industry || '',
    fundingInfo: lead.fundingInfo || '',
    source: lead.source,
    teamSize: lead.teamSize ?? null,
    meta: lead.meta || '{}',
  });
}

export function insertLeadsBatch(leads: Parameters<typeof insertLead>[0][]): number {
  const tx = db().transaction((items: Parameters<typeof insertLead>[0][]) => {
    let inserted = 0;
    for (const lead of items) {
      const result = insertLead(lead);
      if (result.changes > 0) inserted++;
    }
    return inserted;
  });
  return tx(leads);
}

export function getLeadsByStatus(status: LeadStatus, limit = 1000): Lead[] {
  const stmt = db().prepare(`
    SELECT id, company_name AS companyName, website, one_liner AS oneLiner,
           industry, funding_info AS fundingInfo, source, status,
           team_size AS teamSize, meta, created_at AS createdAt, updated_at AS updatedAt
    FROM leads WHERE status = ? ORDER BY created_at ASC LIMIT ?
  `);
  return stmt.all(status, limit) as Lead[];
}

export function getLeadsBySource(source: string, limit = 1000): Lead[] {
  const stmt = db().prepare(`
    SELECT id, company_name AS companyName, website, one_liner AS oneLiner,
           industry, funding_info AS fundingInfo, source, status,
           team_size AS teamSize, meta, created_at AS createdAt, updated_at AS updatedAt
    FROM leads WHERE source = ? ORDER BY created_at DESC LIMIT ?
  `);
  return stmt.all(source, limit) as Lead[];
}

export function getAllLeads(limit = 1000): Lead[] {
  const stmt = db().prepare(`
    SELECT id, company_name AS companyName, website, one_liner AS oneLiner,
           industry, funding_info AS fundingInfo, source, status,
           team_size AS teamSize, meta, created_at AS createdAt, updated_at AS updatedAt
    FROM leads ORDER BY created_at DESC LIMIT ?
  `);
  return stmt.all(limit) as Lead[];
}

export function updateLeadStatus(leadId: number, status: LeadStatus): void {
  db().prepare(`UPDATE leads SET status = ?, updated_at = unixepoch() WHERE id = ?`).run(status, leadId);
}

// ── Contacts ───────────────────────────────────────────────────────────

/** Upsert contact — INSERT OR REPLACE keyed on lead_id (UNIQUE constraint) */
export function upsertContact(contact: {
  leadId: number;
  fullName: string;
  email: string;
  title: string;
  linkedinUrl?: string;
  contactSourceId: string;
  emailStatus?: string;
}): number {
  const stmt = db().prepare(`
    INSERT INTO contacts (lead_id, full_name, email, title, linkedin_url, contact_source_id, email_status)
    VALUES (@leadId, @fullName, @email, @title, @linkedinUrl, @contactSourceId, @emailStatus)
    ON CONFLICT(lead_id) DO UPDATE SET
      full_name = excluded.full_name,
      email = excluded.email,
      title = excluded.title,
      linkedin_url = excluded.linkedin_url,
      contact_source_id = excluded.contact_source_id,
      email_status = excluded.email_status,
      enriched_at = unixepoch()
  `);
  const result = stmt.run({
    leadId: contact.leadId,
    fullName: contact.fullName,
    email: contact.email,
    title: contact.title,
    linkedinUrl: contact.linkedinUrl || '',
    contactSourceId: contact.contactSourceId,
    emailStatus: contact.emailStatus || 'unknown',
  });
  // Return the contact id (for new inserts it's lastInsertRowid, for updates we need to query)
  if (result.changes > 0 && result.lastInsertRowid) {
    return Number(result.lastInsertRowid);
  }
  const existing = db().prepare(`SELECT id FROM contacts WHERE lead_id = ?`).get(contact.leadId) as { id: number } | undefined;
  return existing?.id ?? 0;
}

export function getContactByLeadId(leadId: number): Contact | undefined {
  const stmt = db().prepare(`
    SELECT id, lead_id AS leadId, full_name AS fullName, email, title,
           linkedin_url AS linkedinUrl, contact_source_id AS contactSourceId,
           email_status AS emailStatus, enriched_at AS enrichedAt
    FROM contacts WHERE lead_id = ?
  `);
  return stmt.get(leadId) as Contact | undefined;
}

// ── Outreach ───────────────────────────────────────────────────────────

export function insertOutreach(record: {
  contactId: number;
  leadId: number;
  subject: string;
  body: string;
  llmcJobId?: string;
  llmcGenerationId?: string;
  creditsUsed?: number;
  generateDurationMs?: number;
}): Database.RunResult {
  const stmt = db().prepare(`
    INSERT INTO outreach (contact_id, lead_id, subject, body, llmc_job_id, llmc_generation_id, credits_used, generate_duration_ms)
    VALUES (@contactId, @leadId, @subject, @body, @llmcJobId, @llmcGenerationId, @creditsUsed, @generateDurationMs)
  `);
  return stmt.run({
    contactId: record.contactId,
    leadId: record.leadId,
    subject: record.subject,
    body: record.body,
    llmcJobId: record.llmcJobId || '',
    llmcGenerationId: record.llmcGenerationId || '',
    creditsUsed: record.creditsUsed ?? 0,
    generateDurationMs: record.generateDurationMs ?? 0,
  });
}

export function getOutreachByStatus(status: string, limit = 1000): (OutreachRecord & { contactEmail: string; contactName: string })[] {
  const stmt = db().prepare(`
    SELECT o.id, o.contact_id AS contactId, o.lead_id AS leadId,
           o.subject, o.body, o.llmc_job_id AS llmcJobId,
           o.llmc_generation_id AS llmcGenerationId,
           o.status, o.credits_used AS creditsUsed,
           o.generate_duration_ms AS generateDurationMs,
           o.sent_at AS sentAt, o.replied_at AS repliedAt,
           c.email AS contactEmail, c.full_name AS contactName
    FROM outreach o
    JOIN contacts c ON o.contact_id = c.id
    WHERE o.status = ? ORDER BY o.id ASC LIMIT ?
  `);
  return stmt.all(status, limit) as (OutreachRecord & { contactEmail: string; contactName: string })[];
}

export function updateOutreachStatus(outreachId: number, status: string): void {
  db().prepare(`UPDATE outreach SET status = ? WHERE id = ?`).run(status, outreachId);
}

// ── Credit Log ─────────────────────────────────────────────────────────

export function logCredits(operation: string, creditsUsed: number, leadsProcessed: number): void {
  db().prepare(`INSERT INTO credit_log (operation, credits_used, leads_processed) VALUES (?, ?, ?)`)
    .run(operation, creditsUsed, leadsProcessed);
}

export function logLeadAnalytics(data: {
  leadId: number;
  stage: string;
  provider: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  thinkingTokens?: number;
  totalTokens?: number;
  costUsd?: number;
  durationMs?: number;
  grounded?: boolean;
  metadata?: Record<string, unknown>;
}): void {
  db().prepare(`
    INSERT INTO lead_analytics (lead_id, stage, provider, model, input_tokens, output_tokens, thinking_tokens, total_tokens, cost_usd, duration_ms, grounded, metadata)
    VALUES (@leadId, @stage, @provider, @model, @inputTokens, @outputTokens, @thinkingTokens, @totalTokens, @costUsd, @durationMs, @grounded, @metadata)
  `).run({
    leadId: data.leadId,
    stage: data.stage,
    provider: data.provider,
    model: data.model || '',
    inputTokens: data.inputTokens ?? 0,
    outputTokens: data.outputTokens ?? 0,
    thinkingTokens: data.thinkingTokens ?? 0,
    totalTokens: data.totalTokens ?? 0,
    costUsd: data.costUsd ?? 0,
    durationMs: data.durationMs ?? 0,
    grounded: data.grounded ? 1 : 0,
    metadata: JSON.stringify(data.metadata || {}),
  });
}

export function getTodayCredits(): number {
  // Use UTC-based start of day to match SQLite's unixepoch()
  const now = new Date();
  const startOfDayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 1000;
  const row = db().prepare(`SELECT COALESCE(SUM(credits_used), 0) AS total FROM credit_log WHERE timestamp >= ?`)
    .get(startOfDayUtc) as { total: number };
  return row.total;
}

// ── Runs ───────────────────────────────────────────────────────────────

export function insertRun(stage: string): number {
  const result = db().prepare(`INSERT INTO runs (stage, status) VALUES (?, 'running')`).run(stage);
  return Number(result.lastInsertRowid);
}

export function updateRun(runId: number, data: {
  status: string;
  processed: number;
  succeeded: number;
  failed: number;
  creditsUsed?: number;
  durationMs: number;
  error?: string;
}): void {
  db().prepare(`
    UPDATE runs SET status = ?, processed = ?, succeeded = ?, failed = ?,
    credits_used = ?, duration_ms = ?, error = ?, finished_at = unixepoch()
    WHERE id = ?
  `).run(data.status, data.processed, data.succeeded, data.failed,
    data.creditsUsed ?? 0, data.durationMs, data.error || null, runId);
}

// ── Report ─────────────────────────────────────────────────────────────

export interface ReportStats {
  totalLeads: number;
  byStatus: Record<string, number>;
  bySource: Record<string, number>;
  totalContacts: number;
  totalOutreach: number;
  totalDrafted: number;
  todayCredits: number;
  recentRuns: Array<{
    stage: string;
    status: string;
    processed: number;
    succeeded: number;
    failed: number;
    durationMs: number;
    startedAt: number;
  }>;
}

export function getReport(): ReportStats {
  const d = db();

  const totalLeads = (d.prepare(`SELECT COUNT(*) AS c FROM leads`).get() as { c: number }).c;

  const statusRows = d.prepare(`SELECT status, COUNT(*) AS c FROM leads GROUP BY status`).all() as { status: string; c: number }[];
  const byStatus: Record<string, number> = {};
  for (const r of statusRows) byStatus[r.status] = r.c;

  const sourceRows = d.prepare(`SELECT source, COUNT(*) AS c FROM leads GROUP BY source`).all() as { source: string; c: number }[];
  const bySource: Record<string, number> = {};
  for (const r of sourceRows) bySource[r.source] = r.c;

  const totalContacts = (d.prepare(`SELECT COUNT(*) AS c FROM contacts`).get() as { c: number }).c;
  const totalOutreach = (d.prepare(`SELECT COUNT(*) AS c FROM outreach`).get() as { c: number }).c;
  const totalDrafted = (d.prepare(`SELECT COUNT(*) AS c FROM outreach WHERE status = 'drafted'`).get() as { c: number }).c;
  const todayCredits = getTodayCredits();

  const recentRuns = d.prepare(`
    SELECT stage, status, processed, succeeded, failed, duration_ms AS durationMs, started_at AS startedAt
    FROM runs ORDER BY started_at DESC LIMIT 20
  `).all() as ReportStats['recentRuns'];

  return { totalLeads, byStatus, bySource, totalContacts, totalOutreach, totalDrafted, todayCredits, recentRuns };
}

// ── Utilities ──────────────────────────────────────────────────────────

export function resetDatabase(): void {
  const d = db();
  d.exec(`
    DROP TABLE IF EXISTS outreach;
    DROP TABLE IF EXISTS contacts;
    DROP TABLE IF EXISTS credit_log;
    DROP TABLE IF EXISTS runs;
    DROP TABLE IF EXISTS leads;
  `);
  d.exec(SCHEMA);
}
