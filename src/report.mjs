import { AI_CRAWLER_BOTS } from './profile-schema.mjs';

/**
 * Escapes HTML special characters to guarantee XSS-safe self-contained reports.
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function scoreTone(score) {
  if (score >= 80) return 'good';
  if (score >= 55) return 'warn';
  return 'bad';
}

function badgeClass(severity) {
  if (severity === 'critical') return 'badge-critical';
  if (severity === 'warning') return 'badge-warning';
  return 'badge-pass';
}

/**
 * Generates a zero-external-dependency, responsive, self-contained HTML audit report.
 * Suitable for Apify Key-Value Store (REPORT.html) and Phase 7 SaaS/MCP exports.
 */
export function generateHtmlReport(summary) {
  const overall = summary?.scores?.overall ?? 0;
  const geo = summary?.scores?.geo ?? 0;
  const schemaScore = summary?.scores?.structuredData ?? 0;
  const techSeo = summary?.scores?.technicalSeo ?? 0;
  const crawlerAndLlms = Math.round(
    ((summary?.scores?.aiCrawlerAccess ?? 0) + (summary?.scores?.llmsReadiness ?? 0)) / 2,
  );

  const circumference = 2 * Math.PI * 52;
  const dashOffset = Math.max(0, circumference * (1 - overall / 100));

  const botsMatrixRows = AI_CRAWLER_BOTS.map((bot) => {
    const botStatus = summary?.siteSignals?.robots?.bots?.[bot];
    const allowed = botStatus ? botStatus.allowed : true;
    const rule = botStatus ? botStatus.matchedRule : 'not checked';
    const rec = summary?.profile?.aiCrawlerPolicy?.bots?.[bot] ?? 'allow';
    const isConflict = !allowed && (rec === 'allow' || rec === 'allow-with-attribution');
    return `
      <tr>
        <td class="mono">${escapeHtml(bot)}</td>
        <td><span class="pill ${allowed ? 'pill-good' : isConflict ? 'pill-bad' : 'pill-warn'}">${allowed ? 'Allowed' : 'Blocked'}</span></td>
        <td class="mono small-cell">${escapeHtml(rule)}</td>
        <td><span class="pill pill-neutral">${escapeHtml(rec)}</span></td>
      </tr>
    `;
  }).join('');

  const radarBars = [
    { label: 'AI Search / GEO Readiness', score: geo, desc: 'llms.txt, AI bots, headings & citable copy' },
    { label: 'Schema.org / JSON-LD', score: schemaScore, desc: 'Syntax validity & industry entity coverage' },
    { label: 'Technical SEO & Social', score: techSeo, desc: 'Meta, canonical, OG/Twitter, viewport, alt' },
    { label: 'Crawler & LLMs Manifest', score: crawlerAndLlms, desc: 'Root /robots.txt AI policy + /llms.txt score' },
  ]
    .map(
      (bar) => `
      <div class="bar-row">
        <div class="bar-head">
          <div>
            <strong>${escapeHtml(bar.label)}</strong>
            <div class="muted small">${escapeHtml(bar.desc)}</div>
          </div>
          <span class="score-chip tone-${scoreTone(bar.score)}">${bar.score}/100</span>
        </div>
        <div class="bar-track" role="progressbar" aria-valuenow="${bar.score}" aria-valuemin="0" aria-valuemax="100">
          <div class="bar-fill tone-${scoreTone(bar.score)}" style="width: ${bar.score}%"></div>
        </div>
      </div>
    `,
    )
    .join('');

  const pagesHtml = (summary.pages || [])
    .map((page, index) => {
      const issuesHtml = (page.issues || [])
        .map(
          (issue) => `
          <li class="issue-item" data-severity="${escapeHtml(issue.severity)}">
            <div class="issue-top">
              <span class="badge ${badgeClass(issue.severity)}">${escapeHtml(issue.severity.toUpperCase())}</span>
              <span class="dim-tag">${escapeHtml(issue.dimension)}</span>
              <strong class="issue-title">${escapeHtml(issue.title)}</strong>
            </div>
            <p class="issue-detail">${escapeHtml(issue.detail)}</p>
            <p class="issue-fix"><strong>Fix:</strong> ${escapeHtml(issue.recommendation)}</p>
          </li>
        `,
        )
        .join('');

      const foundSchemas = page.details?.structuredData?.foundTypes?.length
        ? page.details.structuredData.foundTypes.join(', ')
        : 'None detected';

      return `
        <details class="page-card" ${index === 0 ? 'open' : ''}>
          <summary class="page-summary">
            <div class="page-summary-main">
              <span class="score-chip tone-${scoreTone(page.overallScore)}">${page.overallScore}</span>
              <div class="page-url-wrap">
                <div class="page-url">${escapeHtml(page.url)}</div>
                <div class="muted small">
                  GEO ${page.geoScore} · Schema ${page.structuredDataScore} · Tech SEO ${page.technicalSeoScore} · Critical ${page.criticalCount} · Warn ${page.warningCount}
                </div>
              </div>
            </div>
            <span class="chevron" aria-hidden="true">▾</span>
          </summary>
          <div class="page-body">
            <div class="mini-grid">
              <div class="mini-stat"><span class="muted">HTTP</span><strong>${escapeHtml(page.details?.technicalSeo?.statusCode ?? 200)}</strong></div>
              <div class="mini-stat"><span class="muted">Title</span><strong>${escapeHtml(page.details?.technicalSeo?.titleLength ?? 0)} chars</strong></div>
              <div class="mini-stat"><span class="muted">Words</span><strong>${escapeHtml(page.details?.geo?.onPage?.wordCount ?? 0)}</strong></div>
              <div class="mini-stat"><span class="muted">Schemas</span><strong>${escapeHtml(foundSchemas)}</strong></div>
            </div>
            <ul class="issue-list">
              ${issuesHtml}
            </ul>
          </div>
        </details>
      `;
    })
    .join('');

  const playbooksHtml = (summary?.profile?.remediationPlaybooks || [])
    .slice(0, 4)
    .map(
      (pb) => `
      <div class="playbook-card">
        <div class="issue-top">
          <span class="badge ${badgeClass(pb.severity)}">${escapeHtml(pb.severity.toUpperCase())}</span>
          <strong>${escapeHtml(pb.headline)}</strong>
        </div>
        <p class="muted small">${escapeHtml(pb.businessImpact)}</p>
        <ol class="steps-list">
          ${pb.fixSteps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}
        </ol>
      </div>
    `,
    )
    .join('');

  const llmsTemplate = summary?.templates?.llmsTxtTemplate || '# Site Title\n\n> Summary\n';
  const jsonLdTemplate = summary?.templates?.jsonLdTemplate || '{}';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>AI-SEO &amp; GEO Readiness Audit — ${escapeHtml(summary.origin || 'Website Report')}</title>
  <style>
    :root {
      --bg: #0b1020;
      --surface: #131a2e;
      --surface-2: #1a233d;
      --border: #273357;
      --text: #eef2ff;
      --muted: #9aa7c7;
      --accent: #6366f1;
      --accent-2: #22d3ee;
      --good: #22c55e;
      --warn: #f59e0b;
      --bad: #ef4444;
      --radius: 14px;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Helvetica, Arial, sans-serif;
      line-height: 1.55;
      -webkit-font-smoothing: antialiased;
    }
    a { color: var(--accent-2); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .container {
      width: 100%;
      max-width: 1120px;
      margin: 0 auto;
      padding: 20px 16px 48px;
    }
    .hero {
      background: linear-gradient(135deg, #151e38 0%, #0f172a 60%, #162447 100%);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 22px;
      margin-bottom: 20px;
    }
    .hero-top {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: flex-start;
      gap: 14px;
    }
    .eyebrow {
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--accent-2);
      font-weight: 700;
      margin-bottom: 6px;
    }
    h1 {
      margin: 0 0 8px;
      font-size: clamp(22px, 3vw, 30px);
      line-height: 1.2;
      word-break: break-word;
    }
    h2 {
      margin: 0 0 14px;
      font-size: 18px;
      line-height: 1.3;
    }
    .meta-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 8px;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--text);
      max-width: 100%;
      word-break: break-word;
    }
    .pill-good { background: rgba(34, 197, 94, 0.14); color: #86efac; border-color: rgba(34, 197, 94, 0.35); }
    .pill-warn { background: rgba(245, 158, 11, 0.14); color: #fcd34d; border-color: rgba(245, 158, 11, 0.35); }
    .pill-bad { background: rgba(239, 68, 68, 0.16); color: #fca5a5; border-color: rgba(239, 68, 68, 0.4); }
    .pill-neutral { background: rgba(148, 163, 184, 0.12); color: #cbd5e1; }
    .grid-2 {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr);
      gap: 18px;
      margin-bottom: 20px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 18px;
      min-width: 0;
    }
    .gauge-box {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      gap: 12px;
    }
    .gauge-svg {
      width: 148px;
      height: 148px;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
      width: 100%;
    }
    .kpi {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px 12px;
      text-align: left;
    }
    .kpi-val {
      font-size: 20px;
      font-weight: 800;
      display: block;
    }
    .muted { color: var(--muted); }
    .small { font-size: 13px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .bar-row { margin-bottom: 14px; }
    .bar-row:last-child { margin-bottom: 0; }
    .bar-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 10px;
      margin-bottom: 6px;
    }
    .bar-track {
      height: 10px;
      border-radius: 999px;
      background: var(--surface-2);
      overflow: hidden;
    }
    .bar-fill {
      height: 100%;
      border-radius: 999px;
    }
    .tone-good { background: var(--good); color: #052e16; }
    .tone-warn { background: var(--warn); color: #451a03; }
    .tone-bad { background: var(--bad); color: #450a0a; }
    .score-chip {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 48px;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 800;
      flex-shrink: 0;
    }
    .table-scroll {
      width: 100%;
      overflow-x: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 14px;
    }
    th, td {
      text-align: left;
      padding: 10px 8px;
      border-bottom: 1px solid var(--border);
      vertical-align: middle;
    }
    th {
      color: var(--muted);
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .small-cell { font-size: 12px; word-break: break-word; }
    .section { margin-bottom: 20px; }
    .controls-bar {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      margin-bottom: 14px;
    }
    .btn-group {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    button.btn {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--text);
      padding: 7px 12px;
      border-radius: 9px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    button.btn:hover { border-color: var(--accent-2); }
    button.btn.active {
      background: var(--accent);
      border-color: var(--accent);
      color: #ffffff;
    }
    .page-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      margin-bottom: 12px;
      overflow: hidden;
    }
    .page-summary {
      list-style: none;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 14px 16px;
      cursor: pointer;
    }
    .page-summary::-webkit-details-marker { display: none; }
    .page-summary-main {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      min-width: 0;
      flex: 1;
    }
    .page-url-wrap { min-width: 0; flex: 1; }
    .page-url {
      font-weight: 700;
      font-size: 14px;
      word-break: break-all;
    }
    .chevron { color: var(--muted); flex-shrink: 0; }
    .page-body {
      padding: 0 16px 16px;
      border-top: 1px solid var(--border);
    }
    .mini-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 10px;
      margin: 14px 0;
    }
    .mini-stat {
      background: var(--surface-2);
      border-radius: 8px;
      padding: 8px 10px;
      font-size: 13px;
      min-width: 0;
    }
    .mini-stat strong { display: block; word-break: break-word; }
    .issue-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      gap: 10px;
    }
    .issue-item {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px;
    }
    .issue-item.hidden { display: none; }
    .issue-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      margin-bottom: 6px;
    }
    .badge {
      font-size: 11px;
      font-weight: 800;
      padding: 2px 8px;
      border-radius: 6px;
      letter-spacing: 0.04em;
    }
    .badge-critical { background: rgba(239, 68, 68, 0.2); color: #fca5a5; }
    .badge-warning { background: rgba(245, 158, 11, 0.2); color: #fcd34d; }
    .badge-pass { background: rgba(34, 197, 94, 0.18); color: #86efac; }
    .dim-tag {
      font-size: 11px;
      color: var(--accent-2);
      background: rgba(34, 211, 238, 0.12);
      padding: 2px 7px;
      border-radius: 6px;
    }
    .issue-title { font-size: 14px; word-break: break-word; }
    .issue-detail, .issue-fix {
      margin: 4px 0 0;
      font-size: 13px;
      color: var(--muted);
      word-break: break-word;
    }
    .issue-fix strong { color: var(--text); }
    .template-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px;
    }
    .code-head {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-bottom: 8px;
    }
    pre.code-block {
      margin: 0;
      padding: 12px;
      background: #090e1a;
      border: 1px solid var(--border);
      border-radius: 10px;
      color: #dbeafe;
      font-size: 12px;
      line-height: 1.5;
      max-width: 100%;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .playbook-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 14px;
    }
    .playbook-card {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px;
    }
    .steps-list {
      margin: 8px 0 0;
      padding-left: 18px;
      font-size: 13px;
      color: #cbd5e1;
    }
    footer.report-footer {
      margin-top: 28px;
      padding: 18px;
      border-radius: var(--radius);
      border: 1px solid var(--border);
      background: var(--surface);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 13px;
      color: var(--muted);
    }
    .cta-link {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 14px;
      border-radius: 9px;
      background: var(--accent);
      color: #ffffff;
      font-weight: 700;
      text-decoration: none;
    }
    .cta-link:hover { text-decoration: none; opacity: 0.92; }
    @media (max-width: 820px) {
      .grid-2, .template-grid, .playbook-grid { grid-template-columns: minmax(0, 1fr); }
      .mini-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (max-width: 480px) {
      .container { padding: 14px 12px 36px; }
      .hero, .card { padding: 14px; }
      th, td { padding: 8px 6px; font-size: 12px; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header class="hero">
      <div class="hero-top">
        <div>
          <div class="eyebrow">AI Search (GEO) &amp; Technical SEO Readiness Report</div>
          <h1>${escapeHtml(summary.origin || summary.primaryUrl)}</h1>
          <div class="meta-row">
            <span class="pill">Profile: ${escapeHtml(summary.industryName)}</span>
            <span class="pill">Pages Audited: ${escapeHtml(summary.pagesAudited)}</span>
            <span class="pill">Grade: ${escapeHtml(summary.grade)}</span>
            <span class="pill ${summary.siteSignals?.hasLlmsTxt ? 'pill-good' : 'pill-bad'}">/llms.txt: ${summary.siteSignals?.hasLlmsTxt ? 'Live' : 'Missing'}</span>
            <span class="pill">Generated: ${escapeHtml((summary.generatedAt || '').slice(0, 10))}</span>
          </div>
        </div>
      </div>
    </header>

    <section class="grid-2" aria-label="Score overview">
      <div class="card gauge-box">
        <svg class="gauge-svg" viewBox="0 0 120 120" role="img" aria-label="Overall readiness score ${overall} out of 100">
          <circle cx="60" cy="60" r="52" fill="none" stroke="#1f2a4a" stroke-width="10"></circle>
          <circle
            cx="60"
            cy="60"
            r="52"
            fill="none"
            stroke="${overall >= 80 ? '#22c55e' : overall >= 55 ? '#f59e0b' : '#ef4444'}"
            stroke-width="10"
            stroke-linecap="round"
            stroke-dasharray="${circumference.toFixed(2)}"
            stroke-dashoffset="${dashOffset.toFixed(2)}"
            transform="rotate(-90 60 60)"
          ></circle>
          <text x="60" y="57" text-anchor="middle" fill="#eef2ff" font-size="28" font-weight="800">${overall}</text>
          <text x="60" y="76" text-anchor="middle" fill="#9aa7c7" font-size="11">OVERALL / 100</text>
        </svg>
        <div class="kpi-grid">
          <div class="kpi"><span class="muted small">Critical</span><span class="kpi-val" style="color:#fca5a5">${summary.totals?.critical ?? 0}</span></div>
          <div class="kpi"><span class="muted small">Warnings</span><span class="kpi-val" style="color:#fcd34d">${summary.totals?.warning ?? 0}</span></div>
          <div class="kpi"><span class="muted small">Passed</span><span class="kpi-val" style="color:#86efac">${summary.totals?.pass ?? 0}</span></div>
          <div class="kpi"><span class="muted small">Blocked Bots</span><span class="kpi-val">${summary.siteSignals?.blockedAiBots?.length ?? 0}</span></div>
        </div>
      </div>

      <div class="card">
        <h2>4-Dimension Readiness Breakdown</h2>
        ${radarBars}
      </div>
    </section>

    <section class="card section" aria-label="AI crawler policy matrix">
      <h2>AI Crawler Access Matrix (/robots.txt)</h2>
      <p class="muted small" style="margin-top:-6px;margin-bottom:12px;">${escapeHtml(summary.profile?.aiCrawlerPolicy?.summary || '')}</p>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Crawler</th>
              <th>Site Status</th>
              <th>Matched Rule</th>
              <th>Industry Guidance</th>
            </tr>
          </thead>
          <tbody>
            ${botsMatrixRows}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card section" aria-label="Copyable fix templates">
      <h2>Ready-to-Paste Remediation Templates</h2>
      <div class="template-grid">
        <div>
          <div class="code-head">
            <strong>Suggested /llms.txt</strong>
            <button type="button" class="btn copy-btn" data-copy-target="tpl-llms">Copy /llms.txt</button>
          </div>
          <pre id="tpl-llms" class="code-block mono">${escapeHtml(llmsTemplate)}</pre>
        </div>
        <div>
          <div class="code-head">
            <strong>Tailored JSON-LD (${escapeHtml(summary.industryName)})</strong>
            <button type="button" class="btn copy-btn" data-copy-target="tpl-jsonld">Copy JSON-LD</button>
          </div>
          <pre id="tpl-jsonld" class="code-block mono">${escapeHtml(jsonLdTemplate)}</pre>
        </div>
      </div>
    </section>

    <section class="section" aria-label="Per-page audit details">
      <div class="controls-bar">
        <h2 style="margin:0;">Per-Page Diagnostics (${summary.pagesAudited})</h2>
        <div class="btn-group">
          <button type="button" class="btn filter-btn active" data-filter="all">All</button>
          <button type="button" class="btn filter-btn" data-filter="critical">Critical</button>
          <button type="button" class="btn filter-btn" data-filter="warning">Warning</button>
          <button type="button" class="btn filter-btn" data-filter="pass">Pass</button>
          <button type="button" class="btn" id="expand-all-btn">Expand All</button>
          <button type="button" class="btn" id="collapse-all-btn">Collapse All</button>
        </div>
      </div>
      ${pagesHtml}
    </section>

    ${
      playbooksHtml
        ? `<section class="card section" aria-label="Industry playbooks">
            <h2>${escapeHtml(summary.industryName)} Remediation Playbooks</h2>
            <div class="playbook-grid">${playbooksHtml}</div>
          </section>`
        : ''
    }

    <footer class="report-footer">
      <div>
        <strong>AI Search (GEO) &amp; Technical SEO Auditor</strong><br />
        <span>Zero-dependency self-contained report · Need AI GPU, LLM token, and inference cost benchmarks? Explore our 算力与 AI 成本工具箱.</span>
      </div>
      <a class="cta-link" href="https://zghmvpgoogle.github.io/alpha-radar-hub/" target="_blank" rel="noopener noreferrer">
        Open Alpha Radar Hub &rarr;
      </a>
    </footer>
  </div>

  <script>
    (function () {
      function fallbackCopy(text) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch (e) {}
        document.body.removeChild(ta);
      }

      document.querySelectorAll('.copy-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var targetId = btn.getAttribute('data-copy-target');
          var el = targetId ? document.getElementById(targetId) : null;
          if (!el) return;
          var text = el.textContent || '';
          var original = btn.getAttribute('data-original-label') || btn.textContent;
          btn.setAttribute('data-original-label', original);

          function markCopied() {
            btn.textContent = 'Copied!';
            btn.setAttribute('data-copied', 'true');
            window.setTimeout(function () {
              btn.textContent = original;
            }, 1800);
          }

          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(text).then(markCopied).catch(function () {
              fallbackCopy(text);
              markCopied();
            });
          } else {
            fallbackCopy(text);
            markCopied();
          }
        });
      });

      document.querySelectorAll('.filter-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var mode = btn.getAttribute('data-filter') || 'all';
          document.querySelectorAll('.filter-btn').forEach(function (b) {
            b.classList.toggle('active', b === btn);
          });
          document.querySelectorAll('.issue-item').forEach(function (item) {
            var sev = item.getAttribute('data-severity');
            item.classList.toggle('hidden', mode !== 'all' && sev !== mode);
          });
        });
      });

      var expandBtn = document.getElementById('expand-all-btn');
      var collapseBtn = document.getElementById('collapse-all-btn');
      if (expandBtn) {
        expandBtn.addEventListener('click', function () {
          document.querySelectorAll('details.page-card').forEach(function (d) { d.open = true; });
        });
      }
      if (collapseBtn) {
        collapseBtn.addEventListener('click', function () {
          document.querySelectorAll('details.page-card').forEach(function (d) { d.open = false; });
        });
      }
    })();
  </script>
</body>
</html>
`;
}
