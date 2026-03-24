/**
 * IMAP Draft Creator
 *
 * Creates email drafts in a business email account via IMAP.
 * Builds RFC-compliant MIME messages and appends them to the Drafts folder.
 * Uses a single IMAP connection for all drafts (connection pooling).
 */

import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';

interface DraftOptions {
  host: string;
  port: number;
  user: string;
  password: string;
  tls: boolean;
  rejectUnauthorized: boolean;
}

interface EmailDraft {
  to: string;
  subject: string;
  body: string;
  from: string;
  fromName?: string;
}

/** RFC 2047 MIME-encode a header value if it contains non-ASCII */
function mimeEncodeHeader(value: string): string {
  if (/^[\x20-\x7E]*$/.test(value)) return value;
  const encoded = Buffer.from(value, 'utf-8').toString('base64');
  return `=?UTF-8?B?${encoded}?=`;
}

/** Build an RFC 2822 compliant MIME message */
function buildMimeMessage(draft: EmailDraft): string {
  const date = new Date().toUTCString().replace('GMT', '+0000');
  const messageId = `<${randomUUID()}@${draft.from.split('@')[1] || 'outreach.local'}>`;
  const fromHeader = draft.fromName
    ? `"${mimeEncodeHeader(draft.fromName)}" <${draft.from}>`
    : draft.from;

  // Encode body as quoted-printable for safe UTF-8 transport
  const qpBody = quotedPrintableEncode(draft.body);

  const headers = [
    `From: ${fromHeader}`,
    `To: ${draft.to}`,
    `Subject: ${mimeEncodeHeader(draft.subject)}`,
    `Date: ${date}`,
    `Message-ID: ${messageId}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=utf-8`,
    `Content-Transfer-Encoding: quoted-printable`,
  ].join('\r\n');

  return `${headers}\r\n\r\n${qpBody}\r\n`;
}

/** RFC 2045 quoted-printable encoding */
function quotedPrintableEncode(input: string): string {
  const lines: string[] = [];
  const rawLines = input.split('\n');

  for (const rawLine of rawLines) {
    let encoded = '';
    const bytes = Buffer.from(rawLine.replace(/\r$/, ''), 'utf-8');

    for (const byte of bytes) {
      if ((byte >= 33 && byte <= 126 && byte !== 61) || byte === 9 || byte === 32) {
        encoded += String.fromCharCode(byte);
      } else {
        encoded += `=${byte.toString(16).toUpperCase().padStart(2, '0')}`;
      }
    }

    // Soft line breaks at 76 chars
    while (encoded.length > 76) {
      let breakAt = 75;
      // Don't break in the middle of an encoded char (=XX)
      if (encoded[breakAt - 1] === '=') breakAt -= 1;
      else if (encoded[breakAt - 2] === '=') breakAt -= 2;
      lines.push(encoded.slice(0, breakAt) + '=');
      encoded = encoded.slice(breakAt);
    }
    lines.push(encoded);
  }

  return lines.join('\r\n');
}

type ImapConnection = {
  append: (data: Buffer, options: { mailbox: string; flags: string[] }, cb: (err: Error | null) => void) => void;
  getBoxes: (cb: (err: Error | null, boxes: Record<string, unknown>) => void) => void;
  end: () => void;
  once: (event: string, cb: (...args: unknown[]) => void) => void;
  connect: () => void;
};

/** Create and return a connected IMAP instance */
async function connectImap(options: DraftOptions): Promise<ImapConnection> {
  const Imap = (await import('imap')).default;

  return new Promise((resolve, reject) => {
    const imap = new Imap({
      user: options.user,
      password: options.password,
      host: options.host,
      port: options.port,
      tls: options.tls,
      tlsOptions: { rejectUnauthorized: options.rejectUnauthorized },
      connTimeout: 15000,
      authTimeout: 10000,
    }) as ImapConnection;

    imap.once('ready', () => resolve(imap));
    imap.once('error', (err: unknown) => reject(new Error(`IMAP connection error: ${(err as Error).message}`)));
    imap.connect();
  });
}

/** Find the drafts folder name */
async function findDraftsFolder(imap: ImapConnection): Promise<string> {
  const draftFolders = ['Drafts', 'INBOX.Drafts', '[Gmail]/Drafts', 'Draft'];

  return new Promise((resolve, reject) => {
    imap.getBoxes((err: Error | null, boxes: Record<string, unknown>) => {
      if (err) {
        // Fall back to trying known names
        resolve('Drafts');
        return;
      }

      const allFolders = Object.keys(boxes);
      // Check nested folders too
      for (const key of allFolders) {
        const children = boxes[key] as { children?: Record<string, unknown> } | null;
        if (children?.children) {
          for (const child of Object.keys(children.children)) {
            allFolders.push(`${key}.${child}`);
          }
        }
      }

      for (const candidate of draftFolders) {
        if (allFolders.some((f) => f.toLowerCase() === candidate.toLowerCase())) {
          resolve(candidate);
          return;
        }
      }

      resolve(draftFolders[0]); // Default fallback
    });
  });
}

/** Append a single draft to IMAP */
async function appendDraft(imap: ImapConnection, folder: string, draft: EmailDraft): Promise<void> {
  const mimeMessage = buildMimeMessage(draft);
  const msgBuffer = Buffer.from(mimeMessage);

  return new Promise((resolve, reject) => {
    imap.append(msgBuffer, { mailbox: folder, flags: ['\\Draft'] }, (err: Error | null) => {
      if (err) reject(new Error(`Failed to append draft: ${err.message}`));
      else resolve();
    });
  });
}

export async function createDraftsFromOutreach(options: {
  imapHost: string;
  imapPort: number;
  imapUser: string;
  imapPassword: string;
  fromEmail: string;
  fromName?: string;
  limit: number;
  dryRun: boolean;
  rejectUnauthorized?: boolean;
}): Promise<{ succeeded: number; failed: number }> {
  const { getOutreachByStatus, updateOutreachStatus, updateLeadStatus } = await import('../db/queries.js');

  const records = getOutreachByStatus('generated', options.limit);
  console.log(`[imap] Found ${records.length} emails to draft`);

  if (records.length === 0) return { succeeded: 0, failed: 0 };

  if (options.dryRun) {
    for (const record of records) {
      console.log(`  [imap] DRY RUN: Would create draft to ${record.contactEmail}: "${record.subject}"`);
    }
    return { succeeded: 0, failed: 0 };
  }

  // Validate IMAP config before connecting
  if (!options.imapUser || !options.imapPassword) {
    throw new Error('IMAP credentials not configured. Set IMAP_USER and IMAP_PASSWORD in .env');
  }

  // M2: Single connection for all drafts
  console.log(`[imap] Connecting to ${options.imapHost}:${options.imapPort}...`);
  let imap: ImapConnection;
  try {
    imap = await connectImap({
      host: options.imapHost,
      port: options.imapPort,
      user: options.imapUser,
      password: options.imapPassword,
      tls: true,
      rejectUnauthorized: options.rejectUnauthorized ?? true,
    });
  } catch (err) {
    console.error(`[imap] Connection failed: ${(err as Error).message}`);
    throw err;
  }

  const folder = await findDraftsFolder(imap);
  console.log(`[imap] Using drafts folder: "${folder}"`);

  let succeeded = 0;
  let failed = 0;
  let consecutiveFailures = 0;
  const MAX_CONSECUTIVE_FAILURES = 3;

  try {
    for (const record of records) {
      // M3: Fail-fast on consecutive failures
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        console.error(`[imap] ${MAX_CONSECUTIVE_FAILURES} consecutive failures — aborting batch`);
        break;
      }

      if (!record.contactEmail) {
        console.log(`  [imap] Skipping outreach ${record.id}: no contact email`);
        continue;
      }

      try {
        console.log(`  [imap] Creating draft to ${record.contactEmail}: "${record.subject}"`);

        await appendDraft(imap, folder, {
          to: record.contactEmail,
          from: options.fromEmail,
          fromName: options.fromName,
          subject: record.subject,
          body: record.body,
        });

        updateOutreachStatus(record.id, 'drafted');
        updateLeadStatus(record.leadId, 'drafted');
        succeeded++;
        consecutiveFailures = 0;
      } catch (err) {
        failed++;
        consecutiveFailures++;
        console.error(`  [imap] Error drafting to ${record.contactEmail}:`, (err as Error).message);
      }
    }
  } finally {
    imap.end();
  }

  console.log(`[imap] Done: ${succeeded} drafted, ${failed} failed`);
  return { succeeded, failed };
}
