import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function startFixtureServer() {
  const routes = {
    '/robots.txt': {
      contentType: 'text/plain; charset=utf-8',
      body: [
        'User-agent: *',
        'Allow: /',
        'Disallow: /private/',
        '',
        'User-agent: Bytespider',
        'Disallow: /',
      ].join('\n'),
    },
    '/llms.txt': {
      contentType: 'text/markdown; charset=utf-8',
      body: [
        '# Acme Cloud Analytics',
        '',
        '> Real-time warehouse observability and AI cost optimization for modern SaaS engineering teams.',
        '',
        '## Core Documentation',
        '- [Platform Overview](/): Architecture, SLA, and pricing overview for engineering leaders.',
        '- [Pricing & Plans](/pricing): Transparent usage-based tiers and enterprise compliance specs.',
      ].join('\n'),
    },
    '/llms-full.txt': {
      contentType: 'text/markdown; charset=utf-8',
      body: '# Acme Cloud Analytics Full Reference\n\nAcme Cloud Analytics monitors query latency, GPU spend, and token budgets across Snowflake, BigQuery, and Kubernetes clusters with automated anomaly alerts and zero-agent deployment.',
    },
    '/': {
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Acme Cloud Analytics — AI Cost &amp; Observability Platform</title>
  <meta name="description" content="Monitor cloud warehouse latency, GPU clusters, and LLM token spend in real time with automated cost guardrails." />
  <link rel="canonical" href="http://127.0.0.1/" />
  <meta property="og:title" content="Acme Cloud Analytics" />
  <meta property="og:description" content="Real-time cloud and AI cost observability for B2B SaaS teams." />
  <meta property="og:image" content="http://127.0.0.1/og.png" />
  <meta name="twitter:card" content="summary_large_image" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        "name": "Acme Cloud Analytics",
        "applicationCategory": "BusinessApplication",
        "operatingSystem": "Web",
        "offers": { "@type": "Offer", "price": "99", "priceCurrency": "USD" }
      },
      {
        "@type": "Organization",
        "name": "Acme Cloud Inc.",
        "url": "http://127.0.0.1/"
      }
    ]
  }
  </script>
</head>
<body>
  <main>
    <h1>Acme Cloud Analytics for Engineering Teams</h1>
    <p>Acme Cloud Analytics delivers sub-second telemetry across data warehouses and AI inference pipelines, cutting wasted GPU and token expenditure by up to thirty-eight percent within thirty days.</p>
    <h2>Why Teams Choose Acme</h2>
    <p>Engineering organizations connect Snowflake, BigQuery, and OpenAI billing APIs in under five minutes using read-only IAM roles without installing invasive runtime agents.</p>
    <p>Finance and platform leads receive deterministic daily unit-economics reports segmented by customer tenant, model provider, and production microservice.</p>
    <h2>Pricing &amp; Security</h2>
    <p>All production plans include SOC2 Type II controls, regional data residency, role-based access governance, and transparent monthly seatless pricing.</p>
    <p><a href="/pricing">Explore Pricing Tiers</a></p>
  </main>
</body>
</html>`,
    },
    '/pricing': {
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Acme Cloud Analytics Pricing — Usage-Based Plans</title>
  <meta name="description" content="Compare Starter, Growth, and Enterprise pricing tiers for Acme Cloud Analytics with clear SLAs and compliance features." />
  <link rel="canonical" href="http://127.0.0.1/pricing" />
  <meta property="og:title" content="Acme Pricing" />
  <meta property="og:description" content="Transparent monthly tiers for AI observability." />
  <meta property="og:image" content="http://127.0.0.1/og.png" />
  <meta name="twitter:card" content="summary_large_image" />
</head>
<body>
  <main>
    <h1>Transparent Pricing for Every Stage</h1>
    <p>Start free with up to one million monitored events per month and upgrade seamlessly as your AI inference traffic grows across regions.</p>
    <h2>Enterprise Guarantees</h2>
    <p>Enterprise agreements include dedicated Slack channels, ninety-nine point nine five percent uptime SLAs, and custom retention policies.</p>
  </main>
</body>
</html>`,
    },
  };

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = new URL(req.url, 'http://127.0.0.1').pathname;
      const entry = routes[reqPath];
      if (!entry) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'content-type': entry.contentType });
      res.end(entry.body);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function runActor(storageDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(REPO_ROOT, 'src', 'main.mjs')], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        CRAWLEE_STORAGE_DIR: storageDir,
        APIFY_LOCAL_STORAGE_DIR: storageDir,
      },
      stdio: 'inherit',
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Actor exited with code ${code}`));
    });
    child.on('error', reject);
  });
}

async function main() {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alpha-seo-smoke-'));
  const { server, baseUrl } = await startFixtureServer();

  try {
    const kvsDir = path.join(storageDir, 'key_value_stores', 'default');
    await fs.mkdir(kvsDir, { recursive: true });
    await fs.writeFile(
      path.join(kvsDir, 'INPUT.json'),
      JSON.stringify(
        {
          startUrls: [{ url: `${baseUrl}/` }],
          maxPages: 5,
          industryProfile: 'b2b-saas',
          checkLlmsTxt: true,
          checkAiCrawlersRobots: true,
          generateHtmlReport: true,
        },
        null,
        2,
      ),
      'utf8',
    );

    await runActor(storageDir);

    const datasetDir = path.join(storageDir, 'datasets', 'default');
    const datasetFiles = (await fs.readdir(datasetDir)).filter((f) => f.endsWith('.json'));
    if (datasetFiles.length < 2) {
      throw new Error(`Expected >=2 dataset items, got ${datasetFiles.length}`);
    }

    const reportPath = path.join(kvsDir, 'REPORT.html');
    const reportHtml = await fs.readFile(reportPath, 'utf8');
    if (!reportHtml.includes('AI Search (GEO)') || !reportHtml.includes('alpha-radar-hub')) {
      throw new Error('Generated REPORT.html is missing expected content');
    }

    const summaryPath = path.join(kvsDir, 'SUMMARY.json');
    const summary = JSON.parse(await fs.readFile(summaryPath, 'utf8'));
    if (summary.pagesAudited < 2 || summary.scores.overall < 50) {
      throw new Error(`Unexpected smoke summary: ${JSON.stringify(summary.scores)}`);
    }

    console.log(
      `PASS: Smoke audit verified ${summary.pagesAudited} local pages | Overall=${summary.scores.overall} GEO=${summary.scores.geo} Schema=${summary.scores.structuredData} TechSEO=${summary.scores.technicalSeo}`,
    );
  } finally {
    server.close();
    await fs.rm(storageDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Smoke audit FAILED:', err);
  process.exit(1);
});
