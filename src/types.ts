/** Pipeline status flow: scraped → verified → generated → drafted → sent → replied/bounced */
export type LeadStatus = 'scraped' | 'verified' | 'generated' | 'drafted' | 'sent' | 'replied' | 'bounced' | 'skipped';

export type LeadSource = 'yc' | 'techcrunch' | 'hackernews' | 'manual';

/** A startup lead in the database */
export interface Lead {
  id: number;
  companyName: string;
  website: string;
  oneLiner: string;
  industry: string;
  fundingInfo: string;
  source: LeadSource;
  status: LeadStatus;
  teamSize: number | null;
  meta: string; // JSON blob for source-specific data
  createdAt: number;
  updatedAt: number;
}

/** A contact found via enrichment (LLMC or Apollo) */
export interface Contact {
  id: number;
  leadId: number;
  fullName: string;
  email: string;
  title: string;
  linkedinUrl: string;
  contactSourceId: string;
  emailStatus: string; // verified, unverified, invalid
  enrichedAt: number;
}

/** An outreach email record */
export interface OutreachRecord {
  id: number;
  contactId: number;
  leadId: number;
  subject: string;
  body: string;
  llmcJobId: string;
  llmcGenerationId: string;
  status: 'generated' | 'drafted' | 'sent' | 'opened' | 'replied' | 'bounced';
  creditsUsed: number;
  generateDurationMs: number;
  sentAt: number | null;
  repliedAt: number | null;
}

/** Credit usage tracking */
export interface CreditLogEntry {
  id: number;
  operation: string;
  creditsUsed: number;
  leadsProcessed: number;
  timestamp: number;
}

/** Pipeline stage result */
export interface StageResult {
  processed: number;
  succeeded: number;
  failed: number;
  skipped: number;
  durationMs: number;
}
