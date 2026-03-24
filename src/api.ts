/**
 * HTTP API for n8n integration + Dashboard
 *
 * Pipeline endpoints for n8n HTTP Request nodes.
 * Dashboard endpoint serves a rich HTML report.
 */

import { createServer } from 'node:http';
import { getDb, closeDb } from './db/client.js';
import { config } from './config.js';

const PORT = Number(process.env.API_PORT || '3939');

function getSetupStatus(): { configured: boolean; missing: string[]; optional: string[] } {
  const missing: string[] = [];
  const optional: string[] = [];

  if (!config.llmcApiKey || config.llmcApiKey === 'llmc_your_key_here') missing.push('LLMC_API_KEY');
  if (!config.geminiApiKey || config.geminiApiKey === 'your_gemini_key_here') missing.push('GEMINI_API_KEY');

  if (!config.imapHost || !config.imapUser || !config.imapPassword) optional.push('IMAP (for email drafts)');

  return { configured: missing.length === 0, missing, optional };
}

function buildSetupModal(missing: string[], optional: string[]): string {
  const llmcMissing = missing.includes('LLMC_API_KEY');
  const geminiMissing = missing.includes('GEMINI_API_KEY');

  return `
  <div id="setupModal" style="position:fixed;inset:0;background:rgba(0,0,0,0.85);z-index:9999;display:flex;align-items:center;justify-content:center">
    <div style="background:#1e293b;border-radius:16px;padding:40px;max-width:600px;width:90%;max-height:90vh;overflow-y:auto">
      <h2 style="color:#f8fafc;font-size:24px;margin-bottom:8px">Welcome to Outreach Pipeline</h2>
      <p style="color:#94a3b8;margin-bottom:24px">Add your API keys to get started. These are stored in your local <code>.env</code> file — never sent anywhere.</p>

      ${llmcMissing ? `
      <div style="margin-bottom:24px">
        <label style="display:block;color:#e2e8f0;font-weight:600;margin-bottom:8px">LLM Conveyors API Key <span style="color:#ef4444">*required</span></label>
        <input id="setupLlmc" type="text" placeholder="llmc_..." style="width:100%;padding:12px;background:#0f172a;border:1px solid #334155;border-radius:8px;color:#e2e8f0;font-family:monospace;font-size:14px">
        <div style="color:#64748b;font-size:12px;margin-top:8px">
          <strong>How to get it:</strong>
          <ol style="margin:8px 0 0 16px;line-height:1.8">
            <li>Sign up at <a href="https://llmconveyors.com" target="_blank" style="color:#60a5fa">llmconveyors.com</a> (free — 250 credits included)</li>
            <li>Go to <strong>Settings → API Keys</strong></li>
            <li>Click <strong>Create New Key</strong> and copy it</li>
          </ol>
        </div>
      </div>` : ''}

      ${geminiMissing ? `
      <div style="margin-bottom:24px">
        <label style="display:block;color:#e2e8f0;font-weight:600;margin-bottom:8px">Gemini API Key <span style="color:#ef4444">*required</span></label>
        <input id="setupGemini" type="text" placeholder="AIza..." style="width:100%;padding:12px;background:#0f172a;border:1px solid #334155;border-radius:8px;color:#e2e8f0;font-family:monospace;font-size:14px">
        <div style="color:#64748b;font-size:12px;margin-top:8px">
          <strong>How to get it:</strong>
          <ol style="margin:8px 0 0 16px;line-height:1.8">
            <li>Go to <a href="https://aistudio.google.com/apikey" target="_blank" style="color:#60a5fa">Google AI Studio</a></li>
            <li>Click <strong>Create API Key</strong></li>
            <li>Copy the key (starts with <code>AIza</code>)</li>
          </ol>
          <p style="margin-top:4px">Free tier: 500 requests/day — enough for verifying ~500 leads daily.</p>
        </div>
      </div>` : ''}

      ${optional.length > 0 ? `
      <div style="background:#0f172a;border:1px solid #334155;border-radius:8px;padding:16px;margin-bottom:24px">
        <p style="color:#94a3b8;font-size:13px"><strong>Optional (configure later):</strong> ${optional.join(', ')}</p>
        <p style="color:#64748b;font-size:12px;margin-top:4px">You can add IMAP credentials in your <code>.env</code> file later to enable email draft creation.</p>
      </div>` : ''}

      <div id="setupError" style="display:none;background:#7f1d1d;border:1px solid #ef4444;border-radius:8px;padding:12px;margin-bottom:16px;color:#fca5a5;font-size:13px"></div>

      <button id="setupBtn" onclick="submitSetup()" style="width:100%;padding:14px;background:#3b82f6;color:white;border:none;border-radius:8px;font-size:16px;font-weight:600;cursor:pointer">
        Save & Get Started
      </button>
    </div>
  </div>

  <script>
    async function submitSetup() {
      const btn = document.getElementById('setupBtn');
      const errDiv = document.getElementById('setupError');
      btn.disabled = true; btn.textContent = 'Saving...';
      errDiv.style.display = 'none';

      const keys = {};
      const llmcInput = document.getElementById('setupLlmc');
      const geminiInput = document.getElementById('setupGemini');
      if (llmcInput) keys.LLMC_API_KEY = llmcInput.value.trim();
      if (geminiInput) keys.GEMINI_API_KEY = geminiInput.value.trim();

      if (llmcInput && !keys.LLMC_API_KEY) {
        errDiv.textContent = 'LLM Conveyors API Key is required';
        errDiv.style.display = 'block';
        btn.disabled = false; btn.textContent = 'Save & Get Started';
        return;
      }
      if (llmcInput && !keys.LLMC_API_KEY.startsWith('llmc_')) {
        errDiv.textContent = 'LLM Conveyors key must start with llmc_';
        errDiv.style.display = 'block';
        btn.disabled = false; btn.textContent = 'Save & Get Started';
        return;
      }
      if (geminiInput && !keys.GEMINI_API_KEY) {
        errDiv.textContent = 'Gemini API Key is required';
        errDiv.style.display = 'block';
        btn.disabled = false; btn.textContent = 'Save & Get Started';
        return;
      }

      try {
        const res = await fetch('/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(keys) });
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        document.getElementById('setupModal').style.display = 'none';
        toast('API keys saved! Pipeline is ready.', 'success');
      } catch (err) {
        errDiv.textContent = 'Setup failed: ' + err.message;
        errDiv.style.display = 'block';
        btn.disabled = false; btn.textContent = 'Save & Get Started';
      }
    }
  </script>`;
}

function buildDashboard(): string {
  const setup = getSetupStatus();
  const d = getDb(config.dbPath);

  const leads = d.prepare(`
    SELECT l.id, l.company_name, l.website, l.one_liner, l.industry, l.funding_info,
           l.source, l.status, l.team_size,
           c.full_name AS contact_name, c.email AS contact_email, c.title AS contact_title,
           o.subject AS email_subject, o.status AS email_status,
           o.generate_duration_ms
    FROM leads l
    LEFT JOIN contacts c ON c.lead_id = l.id
    LEFT JOIN outreach o ON o.lead_id = l.id
    ORDER BY l.created_at DESC
  `).all() as Record<string, unknown>[];

  const analytics = d.prepare(`
    SELECT la.lead_id, la.stage, la.provider, la.model, la.total_tokens, la.cost_usd, la.grounded,
           l.company_name
    FROM lead_analytics la
    JOIN leads l ON l.id = la.lead_id
    ORDER BY la.created_at DESC
  `).all() as Record<string, unknown>[];

  const report = d.prepare(`SELECT status, COUNT(*) AS c FROM leads GROUP BY status`).all() as { status: string; c: number }[];
  const sourceStats = d.prepare(`SELECT source, COUNT(*) AS c FROM leads GROUP BY source`).all() as { source: string; c: number }[];
  const totalCost = (d.prepare(`SELECT COALESCE(SUM(cost_usd), 0) AS total FROM lead_analytics`).get() as { total: number }).total;
  const totalLeads = (d.prepare(`SELECT COUNT(*) AS c FROM leads`).get() as { c: number }).c;
  const runs = d.prepare(`SELECT stage, status, processed, succeeded, failed, duration_ms, started_at FROM runs ORDER BY started_at DESC LIMIT 10`).all() as Record<string, unknown>[];

  const statusBadge = (s: string) => {
    const colors: Record<string, string> = {
      scraped: '#3b82f6', skipped: '#6b7280', generated: '#8b5cf6',
      drafted: '#f59e0b', sent: '#10b981', replied: '#22c55e', bounced: '#ef4444',
    };
    return `<span style="background:${colors[s as string] || '#6b7280'};color:white;padding:2px 8px;border-radius:4px;font-size:12px">${s}</span>`;
  };

  const leadActions = (id: number, status: string, hasEmail: boolean) => {
    const btns: string[] = [];
    const sm = 'style="padding:3px 8px;font-size:11px;border:none;border-radius:4px;cursor:pointer;margin:1px"';

    if (status === 'scraped') {
      btns.push(`<button ${sm} style="background:#3b82f6;color:white;padding:3px 8px;font-size:11px;border:none;border-radius:4px;cursor:pointer;margin:1px" onclick="leadAction(${id},'verify')">Verify</button>`);
    }
    if (status === 'skipped') {
      btns.push(`<button ${sm} style="background:#f59e0b;color:white;padding:3px 8px;font-size:11px;border:none;border-radius:4px;cursor:pointer;margin:1px" onclick="leadAction(${id},'reverify')">Reverify</button>`);
    }
    if (status === 'verified') {
      btns.push(`<button ${sm} style="background:#8b5cf6;color:white;padding:3px 8px;font-size:11px;border:none;border-radius:4px;cursor:pointer;margin:1px" onclick="leadAction(${id},'generate')">Generate</button>`);
    }
    if (status === 'generated' && hasEmail) {
      btns.push(`<button ${sm} style="background:#10b981;color:white;padding:3px 8px;font-size:11px;border:none;border-radius:4px;cursor:pointer;margin:1px" onclick="leadAction(${id},'draft')">Draft</button>`);
    }
    if (status !== 'skipped') {
      btns.push(`<button ${sm} style="background:#6b7280;color:white;padding:3px 8px;font-size:11px;border:none;border-radius:4px;cursor:pointer;margin:1px" onclick="leadAction(${id},'skip')">Skip</button>`);
    }
    return btns.join('');
  };

  const leadRows = leads.map((l) => `
    <tr>
      <td>${l.company_name}</td>
      <td>${l.website ? `<a href="${l.website}" target="_blank">${(l.website as string).replace(/^https?:\/\//, '').slice(0, 30)}</a>` : '<span style="color:#6b7280">none</span>'}</td>
      <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${l.one_liner || ''}</td>
      <td>${l.industry || ''}</td>
      <td>${l.source}</td>
      <td>${statusBadge(l.status as string)}</td>
      <td>${l.contact_name || ''}</td>
      <td>${l.contact_email ? `<a href="mailto:${l.contact_email}">${l.contact_email}</a>` : ''}</td>
      <td>${l.contact_title || ''}</td>
      <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${l.email_subject || ''}</td>
      <td>${l.email_status ? statusBadge(l.email_status as string) : ''}</td>
      <td style="white-space:nowrap">${leadActions(l.id as number, l.status as string, !!l.email_subject)}</td>
    </tr>
  `).join('');

  const analyticsRows = analytics.map((a) => `
    <tr>
      <td>${a.company_name}</td>
      <td>${a.stage}</td>
      <td>${a.provider}</td>
      <td>${a.model}</td>
      <td>${(a.total_tokens as number).toLocaleString()}</td>
      <td>$${(a.cost_usd as number).toFixed(6)}</td>
      <td>${a.grounded ? 'Yes' : 'No'}</td>
    </tr>
  `).join('');

  const runRows = runs.map((r) => `
    <tr>
      <td>${new Date((r.started_at as number) * 1000).toLocaleString()}</td>
      <td>${r.stage}</td>
      <td>${statusBadge(r.status as string)}</td>
      <td>${r.succeeded}/${r.processed}</td>
      <td>${r.failed}</td>
      <td>${((r.duration_ms as number) / 1000).toFixed(1)}s</td>
    </tr>
  `).join('');

  return `<!DOCTYPE html>
<html>
<head>
  <title>Outreach Pipeline Dashboard</title>
  <meta charset="utf-8">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0f172a; color: #e2e8f0; padding: 24px; }
    h1 { font-size: 24px; margin-bottom: 8px; color: #f8fafc; }
    h2 { font-size: 18px; margin: 24px 0 12px; color: #94a3b8; border-bottom: 1px solid #1e293b; padding-bottom: 8px; }
    .stats { display: flex; gap: 16px; flex-wrap: wrap; margin: 16px 0; }
    .stat { background: #1e293b; border-radius: 8px; padding: 16px 24px; min-width: 140px; }
    .stat-value { font-size: 28px; font-weight: 700; color: #f8fafc; }
    .stat-label { font-size: 12px; color: #64748b; text-transform: uppercase; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; margin: 8px 0 24px; font-size: 13px; }
    th { background: #1e293b; color: #94a3b8; text-align: left; padding: 10px 12px; font-weight: 600; text-transform: uppercase; font-size: 11px; letter-spacing: 0.5px; position: sticky; top: 0; }
    td { padding: 8px 12px; border-bottom: 1px solid #1e293b; }
    tr:hover { background: #1e293b40; }
    a { color: #60a5fa; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .subtitle { color: #64748b; font-size: 14px; margin-bottom: 16px; }
    .table-wrap { overflow-x: auto; }
    .upload-zone { background: #1e293b; border: 2px dashed #334155; border-radius: 12px; padding: 32px; text-align: center; margin: 16px 0; cursor: pointer; transition: all 0.2s; }
    .upload-zone:hover, .upload-zone.dragover { border-color: #60a5fa; background: #1e293b80; }
    .upload-zone input[type=file] { display: none; }
    .upload-zone .icon { font-size: 36px; margin-bottom: 8px; }
    .upload-zone .label { font-size: 14px; color: #94a3b8; }
    .upload-zone .sublabel { font-size: 12px; color: #475569; margin-top: 4px; }
    .btn { background: #3b82f6; color: white; border: none; padding: 10px 20px; border-radius: 6px; cursor: pointer; font-size: 14px; font-weight: 500; transition: background 0.2s; }
    .btn:hover { background: #2563eb; }
    .btn:disabled { background: #475569; cursor: not-allowed; }
    .btn-danger { background: #ef4444; }
    .btn-danger:hover { background: #dc2626; }
    .btn-success { background: #10b981; }
    .btn-success:hover { background: #059669; }
    .actions { display: flex; gap: 12px; flex-wrap: wrap; margin: 16px 0; }
    .toast { position: fixed; top: 24px; right: 24px; background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 16px 24px; font-size: 14px; z-index: 1000; animation: slideIn 0.3s; }
    .toast.success { border-color: #10b981; }
    .toast.error { border-color: #ef4444; }
    @keyframes slideIn { from { transform: translateX(100%); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
    .preview { background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 16px; margin: 12px 0; max-height: 200px; overflow-y: auto; font-family: monospace; font-size: 12px; white-space: pre; display: none; }
  </style>
</head>
<body>
  <h1>Outreach Pipeline Dashboard</h1>
  <p class="subtitle">Real-time view of your cold email pipeline</p>

  <div class="stats">
    <div class="stat"><div class="stat-value">${totalLeads}</div><div class="stat-label">Total Leads</div></div>
    ${report.map((r) => `<div class="stat"><div class="stat-value">${r.c}</div><div class="stat-label">${r.status}</div></div>`).join('')}
    ${sourceStats.map((r) => `<div class="stat"><div class="stat-value">${r.c}</div><div class="stat-label">${r.source}</div></div>`).join('')}
    <div class="stat"><div class="stat-value">$${totalCost.toFixed(4)}</div><div class="stat-label">Total Cost</div></div>
  </div>

  <h2>Import Leads</h2>
  <div class="upload-zone" id="dropZone" onclick="document.getElementById('fileInput').click()">
    <input type="file" id="fileInput" accept=".txt,.csv">
    <div class="icon">📄</div>
    <div class="label">Drop a file here or click to browse</div>
    <div class="sublabel">Plain text file — one <code>companyname,website</code> per line</div>
  </div>
  <div class="preview" id="preview"></div>
  <div class="actions" id="importActions" style="display:none">
    <button class="btn btn-success" id="importBtn" onclick="submitImport()">Import Leads</button>
    <button class="btn" onclick="clearImport()">Clear</button>
  </div>

  <h2>Pipeline Actions</h2>
  <div class="actions">
    <button class="btn" onclick="runStage('scrape')">Scrape All Sources</button>
    <button class="btn" onclick="runStage('verify')">Verify (Gemini)</button>
    <button class="btn" onclick="runStage('generate', true)">Generate Emails (LLMC)</button>
    <button class="btn" onclick="runStage('draft')">Create Drafts (IMAP)</button>
    <button class="btn btn-danger" onclick="if(confirm('Run full pipeline?')) runStage('pipeline')">Full Pipeline</button>
  </div>

  <h2>Leads</h2>
  <div class="table-wrap">
  <table>
    <thead>
      <tr><th>Company</th><th>Website</th><th>One-Liner</th><th>Industry</th><th>Source</th><th>Status</th><th>Contact</th><th>Email</th><th>Title</th><th>Email Subject</th><th>Email Status</th><th>Actions</th></tr>
    </thead>
    <tbody>${leadRows}</tbody>
  </table>
  </div>

  <h2>Cost Analytics</h2>
  <div class="table-wrap">
  <table>
    <thead>
      <tr><th>Company</th><th>Stage</th><th>Provider</th><th>Model</th><th>Tokens</th><th>Cost</th><th>Grounded</th></tr>
    </thead>
    <tbody>${analyticsRows}</tbody>
  </table>
  </div>

  <h2>Recent Runs</h2>
  <div class="table-wrap">
  <table>
    <thead>
      <tr><th>Time</th><th>Stage</th><th>Status</th><th>Success</th><th>Failed</th><th>Duration</th></tr>
    </thead>
    <tbody>${runRows}</tbody>
  </table>
  </div>

  ${!setup.configured ? buildSetupModal(setup.missing, setup.optional) : ''}

  <div id="toastContainer"></div>
  <script>
    let importData = '';

    // File upload handling
    const dropZone = document.getElementById('dropZone');
    const fileInput = document.getElementById('fileInput');
    const preview = document.getElementById('preview');

    dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
    dropZone.addEventListener('drop', (e) => { e.preventDefault(); dropZone.classList.remove('dragover'); handleFile(e.dataTransfer.files[0]); });
    fileInput.addEventListener('change', (e) => handleFile(e.target.files[0]));

    function handleFile(file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (e) => {
        importData = e.target.result;
        const lines = importData.split('\\n').filter(l => l.trim() && !l.startsWith('#'));
        preview.textContent = lines.slice(0, 20).join('\\n') + (lines.length > 20 ? '\\n... (' + lines.length + ' total lines)' : '');
        preview.style.display = 'block';
        document.getElementById('importActions').style.display = 'flex';
        dropZone.querySelector('.label').textContent = file.name + ' (' + lines.length + ' leads)';
      };
      reader.readAsText(file);
    }

    function clearImport() {
      importData = '';
      preview.style.display = 'none';
      document.getElementById('importActions').style.display = 'none';
      dropZone.querySelector('.label').textContent = 'Drop a file here or click to browse';
      fileInput.value = '';
    }

    async function submitImport() {
      const btn = document.getElementById('importBtn');
      btn.disabled = true; btn.textContent = 'Importing...';
      try {
        const res = await fetch('/import', { method: 'POST', body: importData });
        const data = await res.json();
        toast('Imported ' + data.imported + ' leads (' + data.duplicates + ' duplicates skipped)', 'success');
        clearImport();
        setTimeout(() => location.reload(), 1500);
      } catch (err) {
        toast('Import failed: ' + err.message, 'error');
      } finally {
        btn.disabled = false; btn.textContent = 'Import Leads';
      }
    }

    async function leadAction(id, action) {
      const actionLabels = { verify: 'Verifying', reverify: 'Re-verifying', generate: 'Generating', draft: 'Creating draft', skip: 'Skipping' };
      toast((actionLabels[action] || action) + ' lead #' + id + '...', 'success');
      try {
        const res = await fetch('/lead/' + id + '/' + action, { method: 'POST' });
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        toast(data.message || (action + ' complete'), 'success');
        setTimeout(() => location.reload(), 1000);
      } catch (err) {
        toast(action + ' failed: ' + err.message, 'error');
      }
    }

    async function runStage(stage, slow) {
      if (slow && !confirm(stage + ' takes 5-10 min per lead. Continue?')) return;
      toast('Running ' + stage + '...', 'success');
      try {
        const res = await fetch('/' + stage, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const data = await res.json();
        toast(stage + ' complete!', 'success');
        setTimeout(() => location.reload(), 1000);
      } catch (err) {
        toast(stage + ' failed: ' + err.message, 'error');
      }
    }

    function toast(msg, type) {
      const el = document.createElement('div');
      el.className = 'toast ' + type;
      el.textContent = msg;
      document.getElementById('toastContainer').appendChild(el);
      setTimeout(() => el.remove(), 5000);
    }

    // Auto-refresh every 30s
    setTimeout(() => location.reload(), 30000);
  </script>
</body>
</html>`;
}

async function handleRequest(method: string, path: string, body: string): Promise<{ status: number; data: unknown; html?: boolean }> {
  getDb(config.dbPath);

  try {
    if (method === 'POST' && path === '/import') {
      // Plain text import: "companyname,website" per line
      const { insertLeadsBatch } = await import('./db/queries.js');
      const lines = body.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      const leads = lines.map((line) => {
        const [companyName, website] = line.split(',').map((s) => s.trim());
        return {
          companyName: companyName || '',
          website: website || '',
          source: 'manual' as const,
        };
      }).filter((l) => l.companyName);

      const inserted = insertLeadsBatch(leads);
      console.log(`[import] Imported ${inserted} leads from ${lines.length} lines`);
      const { getReport } = await import('./db/queries.js');
      return { status: 200, data: { ok: true, imported: inserted, duplicates: leads.length - inserted, report: getReport() } };
    }

    if (method === 'POST' && path === '/scrape') {
      const opts = body ? JSON.parse(body) : {};
      const { runPipeline } = await import('./pipeline/runner.js');
      await runPipeline({
        stages: ['scrape'],
        dryRun: false,
        limit: opts.limit ?? 9999,
        source: opts.source ?? 'all',
        batch: opts.batch,
      });
      const { getReport } = await import('./db/queries.js');
      return { status: 200, data: { ok: true, stage: 'scrape', report: getReport() } };
    }

    if (method === 'POST' && path === '/verify') {
      const opts = body ? JSON.parse(body) : {};
      const { runPipeline } = await import('./pipeline/runner.js');
      await runPipeline({
        stages: ['verify'],
        dryRun: opts.dryRun ?? false,
        limit: opts.limit ?? 9999,
      });
      const { getReport } = await import('./db/queries.js');
      return { status: 200, data: { ok: true, stage: 'verify', report: getReport() } };
    }

    if (method === 'POST' && path === '/generate') {
      const opts = body ? JSON.parse(body) : {};
      const { runPipeline } = await import('./pipeline/runner.js');
      await runPipeline({
        stages: ['generate'],
        dryRun: opts.dryRun ?? false,
        limit: opts.limit ?? 5,
      });
      const { getReport } = await import('./db/queries.js');
      return { status: 200, data: { ok: true, stage: 'generate', report: getReport() } };
    }

    if (method === 'POST' && path === '/draft') {
      const opts = body ? JSON.parse(body) : {};
      const { runPipeline } = await import('./pipeline/runner.js');
      await runPipeline({
        stages: ['draft'],
        dryRun: opts.dryRun ?? false,
        limit: opts.limit ?? 10,
      });
      const { getReport } = await import('./db/queries.js');
      return { status: 200, data: { ok: true, stage: 'draft', report: getReport() } };
    }

    if (method === 'POST' && path === '/pipeline') {
      const opts = body ? JSON.parse(body) : {};
      const { runPipeline } = await import('./pipeline/runner.js');
      await runPipeline({
        dryRun: opts.dryRun ?? false,
        limit: opts.limit ?? 9999,
      });
      const { getReport } = await import('./db/queries.js');
      return { status: 200, data: { ok: true, stage: 'pipeline', report: getReport() } };
    }

    if (method === 'GET' && path === '/report') {
      const { getReport } = await import('./db/queries.js');
      return { status: 200, data: getReport() };
    }

    if (method === 'GET' && path === '/leads') {
      const { getAllLeads } = await import('./db/queries.js');
      return { status: 200, data: getAllLeads(500) };
    }

    // Per-lead actions: POST /lead/:id/:action
    const leadMatch = path.match(/^\/lead\/(\d+)\/(verify|reverify|generate|draft|skip)$/);
    if (method === 'POST' && leadMatch) {
      const leadId = Number(leadMatch[1]);
      const action = leadMatch[2];
      const { updateLeadStatus } = await import('./db/queries.js');

      const d = getDb(config.dbPath);
      const lead = d.prepare('SELECT id, company_name, website, status FROM leads WHERE id = ?').get(leadId) as { id: number; company_name: string; website: string; status: string } | undefined;
      if (!lead) return { status: 404, data: { error: 'Lead not found' } };

      if (action === 'skip') {
        updateLeadStatus(leadId, 'skipped');
        return { status: 200, data: { message: `${lead.company_name} skipped` } };
      }

      if (action === 'verify' || action === 'reverify') {
        // Set to scraped so verify picks it up
        updateLeadStatus(leadId, 'scraped');
        const { verifyLeads } = await import('./verification/gemini-ground.js');
        await verifyLeads({ limit: 1, dryRun: false });
        // Check what happened
        const updated = d.prepare('SELECT status FROM leads WHERE id = ?').get(leadId) as { status: string };
        return { status: 200, data: { message: `${lead.company_name}: ${updated.status}` } };
      }

      if (action === 'generate') {
        if (lead.status !== 'verified') {
          return { status: 400, data: { error: `Lead must be verified first (current: ${lead.status})` } };
        }
        const { generateEmails } = await import('./generation/llmconveyors.js');
        await generateEmails({ limit: 1, dryRun: false });
        return { status: 200, data: { message: `Email generated for ${lead.company_name}` } };
      }

      if (action === 'draft') {
        if (lead.status !== 'generated') {
          return { status: 400, data: { error: `Email must be generated first (current: ${lead.status})` } };
        }
        const { createDraftsFromOutreach } = await import('./sending/imap-draft.js');
        await createDraftsFromOutreach({
          imapHost: config.imapHost,
          imapPort: config.imapPort,
          imapUser: config.imapUser,
          imapPassword: config.imapPassword,
          fromEmail: config.fromEmail,
          fromName: config.fromName || undefined,
          limit: 1,
          dryRun: false,
        });
        return { status: 200, data: { message: `Draft created for ${lead.company_name}` } };
      }

      return { status: 400, data: { error: 'Unknown action' } };
    }

    if (method === 'GET' && path === '/dashboard') {
      return { status: 200, data: buildDashboard(), html: true };
    }

    if (method === 'POST' && path === '/setup') {
      const keys = JSON.parse(body) as Record<string, string>;
      const { writeFileSync, readFileSync, existsSync } = await import('node:fs');

      const envPath = process.env.ENV_FILE_PATH || '.env';
      let envContent = existsSync(envPath) ? readFileSync(envPath, 'utf-8') : '';

      for (const [key, value] of Object.entries(keys)) {
        if (!value) continue;
        const regex = new RegExp(`^${key}=.*$`, 'm');
        if (regex.test(envContent)) {
          envContent = envContent.replace(regex, `${key}=${value}`);
        } else {
          envContent += `\n${key}=${value}`;
        }
        // Also set in current process so it takes effect immediately
        process.env[key] = value;
      }

      writeFileSync(envPath, envContent);
      console.log(`[setup] Updated keys: ${Object.keys(keys).join(', ')}`);

      // Reload config by updating the in-memory values
      if (keys.LLMC_API_KEY) (config as Record<string, unknown>).llmcApiKey = keys.LLMC_API_KEY;
      if (keys.GEMINI_API_KEY) (config as Record<string, unknown>).geminiApiKey = keys.GEMINI_API_KEY;

      return { status: 200, data: { ok: true, message: 'Keys saved' } };
    }

    if (method === 'GET' && path === '/health') {
      return { status: 200, data: { ok: true, timestamp: Date.now() } };
    }

    return { status: 404, data: { error: 'Not found' } };
  } catch (err) {
    console.error(`API error on ${method} ${path}:`, (err as Error).message);
    return { status: 500, data: { error: (err as Error).message } };
  }
}

const server = createServer(async (req, res) => {
  const method = req.method || 'GET';
  const path = (req.url || '/').split('?')[0];

  let body = '';
  if (method === 'POST') {
    for await (const chunk of req) body += chunk;
  }

  const { status, data, html } = await handleRequest(method, path, body);

  if (html) {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(data as string);
  } else {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  }
});

server.listen(PORT, () => {
  console.log(`Pipeline API listening on http://0.0.0.0:${PORT}`);
  console.log('Dashboard: http://localhost:${PORT}/dashboard');
  console.log('Endpoints: POST /scrape /verify /generate /draft /pipeline | GET /report /leads /dashboard /health');
});

process.on('SIGTERM', () => {
  console.log('Shutting down...');
  closeDb();
  server.close();
});
