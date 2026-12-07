import { describe, expect, it } from 'vitest';
import {
  analyzeLlmsTxt,
  auditPage,
  buildSiteReportSummary,
  generateHtmlReport,
  loadIndustryProfile,
  parseRobotsTxt,
} from '../src/auditor.mjs';

const RICH_SAAS_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>PulseMetrics — AI-Native SaaS Analytics &amp; Cost Control</title>
  <meta name="description" content="Track SaaS revenue, GPU spend, and LLM token margins in real time with deterministic analytics built for engineering leaders." />
  <link rel="canonical" href="https://pulsemetrics.example.com/" />
  <meta property="og:title" content="PulseMetrics AI Analytics" />
  <meta property="og:description" content="Real-time SaaS and AI cost observability." />
  <meta property="og:image" content="https://pulsemetrics.example.com/og.png" />
  <meta name="twitter:card" content="summary_large_image" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        "name": "PulseMetrics",
        "applicationCategory": "BusinessApplication",
        "operatingSystem": "Web",
        "description": "AI cost and product telemetry platform.",
        "offers": { "@type": "Offer", "price": "79", "priceCurrency": "USD" }
      },
      {
        "@type": "Organization",
        "name": "PulseMetrics Inc.",
        "url": "https://pulsemetrics.example.com",
        "logo": "https://pulsemetrics.example.com/logo.png",
        "sameAs": ["https://github.com/pulsemetrics"]
      },
      {
        "@type": "FAQPage",
        "mainEntity": [
          {
            "@type": "Question",
            "name": "Does PulseMetrics support OpenAI and Anthropic?",
            "acceptedAnswer": { "@type": "Answer", "text": "Yes, native connectors sync token usage every five minutes." }
          }
        ]
      }
    ]
  }
  </script>
</head>
<body>
  <main>
    <h1>PulseMetrics AI Cost &amp; SaaS Telemetry</h1>
    <p>PulseMetrics connects billing APIs, cloud warehouses, and model gateways to calculate exact per-customer gross margins across every AI feature in production.</p>
    <h2>How Real-Time Cost Attribution Works</h2>
    <p>Teams drop in a lightweight SDK wrapper that tags OpenAI, Anthropic, and Gemini calls with tenant identifiers, surfacing runaway prompts within sixty seconds.</p>
    <p>Engineering leaders can enforce automated per-tenant budgets, compare quantized model alternatives, and export board-ready margin reports directly to Snowflake or BigQuery.</p>
    <h3>Supported Integrations</h3>
    <ul>
      <li>OpenAI &amp; Azure OpenAI</li>
      <li>Anthropic Claude API</li>
      <li>Google Gemini &amp; Vertex AI</li>
    </ul>
    <h2>Security &amp; Enterprise Compliance</h2>
    <p>PulseMetrics is SOC2 Type II audited, processes metadata only without storing end-user prompt payloads, and supports single-tenant VPC deployment on AWS and GCP.</p>
    <img src="/dashboard.png" alt="PulseMetrics real-time LLM token cost dashboard" />
  </main>
</body>
</html>`;

const GOOD_LLMS_TXT = `# PulseMetrics

> Real-time AI token margin and SaaS telemetry platform for engineering teams.

## Core Product
- [Platform Overview](https://pulsemetrics.example.com/): Real-time per-tenant margin tracking across LLM providers.
- [Pricing Tiers](https://pulsemetrics.example.com/pricing): Transparent usage-based monthly subscriptions with SOC2 security.
- [Documentation](https://pulsemetrics.example.com/docs): SDK installation, webhook setup, and OpenAPI reference.

## Security
- [Trust Center](https://pulsemetrics.example.com/security): SOC2 Type II, GDPR, and zero-prompt-storage architecture.
`;

describe('robots.txt AI crawler parser', () => {
  it('respects exact AI user-agent precedence over wildcard and Allow specificity', () => {
    const robots = [
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin/',
      '',
      'User-agent: GPTBot',
      'Disallow: /',
      'Allow: /docs/',
      '',
      'User-agent: ClaudeBot',
      'Disallow: /',
    ].join('\n');

    const rootCheck = parseRobotsTxt(robots, '/', 200);
    expect(rootCheck.present).toBe(true);
    expect(rootCheck.blockedAiBots).toContain('GPTBot');
    expect(rootCheck.blockedAiBots).toContain('ClaudeBot');
    expect(rootCheck.allowedAiBots).toContain('PerplexityBot');
    expect(rootCheck.allowedAiBots).toContain('OAI-SearchBot');

    const docsCheck = parseRobotsTxt(robots, '/docs/quickstart', 200);
    expect(docsCheck.bots.GPTBot.allowed).toBe(true);
    expect(docsCheck.bots.ClaudeBot.allowed).toBe(false);
  });

  it('ignores HTML 404 fallback pages served for /robots.txt', () => {
    const html404 = '<!DOCTYPE html><html><body><h1>404 Not Found</h1></body></html>';
    const res = parseRobotsTxt(html404, '/', 200);
    expect(res.present).toBe(false);
    expect(res.isHtmlFallback).toBe(true);
    expect(res.blockedAiBots).toEqual([]);
  });
});

describe('llms.txt analyzer', () => {
  it('scores structured /llms.txt and /llms-full.txt highly', () => {
    const res = analyzeLlmsTxt({
      llmsTxt: GOOD_LLMS_TXT,
      llmsStatus: 200,
      llmsFullTxt: `${GOOD_LLMS_TXT}\n${'Detailed SDK guide content. '.repeat(20)}`,
      llmsFullStatus: 200,
    });
    expect(res.hasLlmsTxt).toBe(true);
    expect(res.hasLlmsFullTxt).toBe(true);
    expect(res.llmsScore).toBeGreaterThanOrEqual(90);
    expect(res.llms.hasH1).toBe(true);
    expect(res.llms.hasBlockquoteSummary).toBe(true);
    expect(res.llms.markdownLinksCount).toBe(4);
  });

  it('rejects SPA HTML fallbacks masquerading as /llms.txt', () => {
    const res = analyzeLlmsTxt({
      llmsTxt: '<!doctype html><html><head><title>App</title></head><body>SPA</body></html>',
      llmsStatus: 200,
    });
    expect(res.hasLlmsTxt).toBe(false);
    expect(res.llms.isHtmlFallback).toBe(true);
    expect(res.llmsScore).toBe(0);
  });
});

describe('auditPage core engine (pure ESM, zero Apify coupling)', () => {
  it('produces high scores for a well-optimized B2B SaaS page', async () => {
    const result = await auditPage({
      url: 'https://pulsemetrics.example.com/',
      html: RICH_SAAS_HTML,
      statusCode: 200,
      robotsTxt: 'User-agent: *\nAllow: /\n',
      robotsStatus: 200,
      llmsTxt: GOOD_LLMS_TXT,
      llmsStatus: 200,
      llmsFullTxt: '# Full Docs\n' + 'Comprehensive product specification and SDK reference. '.repeat(12),
      llmsFullStatus: 200,
      industryProfile: 'b2b-saas',
    });

    expect(result.overallScore).toBeGreaterThanOrEqual(85);
    expect(result.geoScore).toBeGreaterThanOrEqual(80);
    expect(result.structuredDataScore).toBeGreaterThanOrEqual(85);
    expect(result.technicalSeoScore).toBeGreaterThanOrEqual(90);
    expect(result.hasLlmsTxt).toBe(true);
    expect(result.blockedAiBots).toEqual([]);
    expect(result.criticalCount).toBe(0);
  });

  it('captures malformed JSON-LD syntax errors and penalizes score', async () => {
    const brokenHtml = `<!DOCTYPE html><html lang="en"><head>
      <title>Broken Schema Page For Testing Malformed JSON-LD</title>
      <script type="application/ld+json">{ "@context": "https://schema.org", "@type": "Product", "name": "Widget", }</script>
    </head><body><h1>Widget</h1><p>Short copy.</p></body></html>`;

    const result = await auditPage({
      url: 'https://shop.example.com/widget',
      html: brokenHtml,
      robotsTxt: 'User-agent: GPTBot\nDisallow: /\nUser-agent: PerplexityBot\nDisallow: /\n',
      robotsStatus: 200,
      llmsTxt: '',
      llmsStatus: 404,
      industryProfile: 'ecommerce-store',
    });

    expect(result.details.structuredData.parseErrors.length).toBe(1);
    expect(result.issues.some((i) => i.id === 'invalid_json_ld_syntax' && i.severity === 'critical')).toBe(true);
    expect(result.issues.some((i) => i.id === 'blocked_ai_crawlers' && i.severity === 'critical')).toBe(true);
    expect(result.issues.some((i) => i.id === 'missing_llms_txt' && i.severity === 'critical')).toBe(true);
    expect(result.blockedAiBots).toEqual(expect.arrayContaining(['GPTBot', 'PerplexityBot']));
    expect(result.structuredDataScore).toBe(0);
  });

  it('applies industry-specific weighting and schema expectations across profiles', async () => {
    const saasResult = await auditPage({
      url: 'https://pulsemetrics.example.com/',
      html: RICH_SAAS_HTML,
      robotsTxt: 'User-agent: *\nAllow: /\n',
      robotsStatus: 200,
      llmsTxt: GOOD_LLMS_TXT,
      llmsStatus: 200,
      industryProfile: 'b2b-saas',
    });

    const ecomResult = await auditPage({
      url: 'https://pulsemetrics.example.com/',
      html: RICH_SAAS_HTML,
      robotsTxt: 'User-agent: *\nAllow: /\n',
      robotsStatus: 200,
      llmsTxt: GOOD_LLMS_TXT,
      llmsStatus: 200,
      industryProfile: 'ecommerce-store',
    });

    // Same SaaS page satisfies SoftwareApplication/Organization, not Product/Offer
    expect(saasResult.structuredDataScore).toBeGreaterThan(ecomResult.structuredDataScore);
    expect(saasResult.overallScore).toBeGreaterThan(ecomResult.overallScore);
  });

  it('generates a self-contained, XSS-escaped HTML report with zero external CDN assets', async () => {
    const xssTitle = 'Test <script>alert("xss")</script> Site Title For Security Check';
    const html = `<!DOCTYPE html><html lang="en"><head><title>${xssTitle}</title></head><body><h1>Hello</h1></body></html>`;
    const profile = await loadIndustryProfile('ai-tool-directory');
    const pageResult = await auditPage({
      url: 'https://example.com/?q=<img src=x onerror=alert(1)>',
      html,
      industryProfile: 'ai-tool-directory',
    });

    const summary = buildSiteReportSummary([pageResult], { profile });
    const report = generateHtmlReport(summary);

    expect(report).toContain('<!DOCTYPE html>');
    expect(report).not.toMatch(/<link[^>]+href=["']https?:\/\//i);
    expect(report).not.toMatch(/<script[^>]+src=["']https?:\/\//i);
    expect(report).not.toContain('<script>alert("xss")</script>');
    expect(report).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(report).toContain('https://zghmvpgoogle.github.io/alpha-radar-hub/');
    expect(report).toContain('data-copy-target="tpl-llms"');
    expect(report).toContain('data-copy-target="tpl-jsonld"');
  });
});
