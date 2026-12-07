# AI Search (GEO), LLMs.txt & Technical SEO Readiness Auditor

> **Apify Store Commercial Actor + Reusable Pure-ESM Audit Core (`src/auditor.mjs`)**
>
> Audit any website for **Generative Engine Optimization (GEO)**, `/llms.txt` & `/llms-full.txt` compliance, AI crawler `/robots.txt` policies (`GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, `Bytespider`), **JSON-LD Schema.org** validation, and **Technical SEO** — powered by ultra-low-memory **Crawlee `CheerioCrawler`** to keep compute costs minimal and Apify Store margins high.

---

## Why Teams Pay for AI-SEO & GEO Audits

Traditional SEO crawlers miss why modern websites disappear from **ChatGPT Search, Perplexity, Claude, and Google AI Overviews**:

1. **Invisible to Answer Engines**: Missing or malformed `/llms.txt` and `/llms-full.txt` manifests force LLMs to guess your pricing, positioning, and canonical URLs from noisy navigation chrome.
2. **Accidental AI Crawler Blocks**: Legacy WAF or `/robots.txt` templates silently block `OAI-SearchBot`, `PerplexityBot`, or `ClaudeBot`, handing citation share directly to competitors.
3. **Broken or Wrong-Vertical Schema.org**: A single trailing comma in `<script type="application/ld+json">` invalidates rich entity extraction, while generic audits fail to check vertical-specific schemas (`SoftwareApplication`, `Product`, `APIReference`, `TechArticle`, `ItemList`).
4. **Zero-Waste Compute Economics**: Built on **Apify SDK v4 + Crawlee `CheerioCrawler`** (zero headless browser overhead), auditing 10–200 pages in seconds on minimal memory (`256 MB–512 MB`), maximizing Apify Store 80% subscription revenue margins.

---

## Four Core Audit Dimensions

| Dimension | Score Key | What It Audits |
| :--- | :--- | :--- |
| **1. AI Search / GEO Readiness** | `geoScore` (0–100) | Root `/llms.txt` & `/llms-full.txt` quality (HTTP status, H1, blockquote summary, H2 sections, markdown link density, SPA HTML-404 rejection), `/robots.txt` rules for 6 major AI bots, H1–H3 semantic outline, direct-answer paragraph density, and clean text-to-HTML signal-to-noise ratio. |
| **2. Schema.org / JSON-LD** | `structuredDataScore` (0–100) | Parses all `<script type="application/ld+json">` blocks, captures JSON syntax errors with block indices, flattens `@graph` nodes, and grades presence & required properties against the selected industry profile. |
| **3. Technical SEO & Social** | `technicalSeoScore` (0–100) | `<title>` (30–65 chars), `<meta name="description">` (70–160 chars), `<link rel="canonical">`, OpenGraph (`og:title`/`og:description`/`og:image`), Twitter Card, responsive `viewport`, image `alt` coverage, `noindex` headers, HTTP status, and broken/`javascript:` link hygiene. |
| **4. Self-Contained HTML Report** | `REPORT.html` (Key-Value Store) | Zero-external-dependency, mobile-responsive executive dashboard with SVG score ring, 4-dimension breakdown bars, AI crawler policy matrix, filterable/collapsible page findings, and **one-click copyable `/llms.txt` and JSON-LD fix templates**. |

---

## Vertical Industry Profiles

Built-in curated vertical profiles (`data/curated/industry-profiles/*.json`):

- `b2b-saas` — B2B SaaS & Software (`SoftwareApplication`, `Organization`, `FAQPage`)
- `ecommerce-store` — E-commerce Store (`Product`, `Offer`, `BreadcrumbList`, `Organization`)
- `developer-docs` — Developer Documentation (`TechArticle`, `SoftwareSourceCode`, `BreadcrumbList`)
- `ai-tool-directory` — AI Tool Directory & Hub (`ItemList`, `WebApplication`, `Dataset`, `FAQPage`)
- `content-blog` — Content & Editorial Blog (`Article`, `BlogPosting`, `Person`)
- `api-platform` — API & Developer Platform (`APIReference`, `SoftwareApplication`, `Organization`)

Additional high-intent niche verticals (16+ queued in `data/inbox/pending-profiles.json`) can be curated safely via the write-locked Grok pipeline documented in [`SOP-GROK.md`](./SOP-GROK.md).

---

## Input Example (Apify Console / API)

```json
{
  "startUrls": [
    { "url": "https://zghmvpgoogle.github.io/alpha-radar-hub/" }
  ],
  "maxPages": 10,
  "industryProfile": "ai-tool-directory",
  "checkLlmsTxt": true,
  "checkAiCrawlersRobots": true,
  "generateHtmlReport": true
}
```

## Output Example (Dataset Item)

```json
{
  "url": "https://example.com/",
  "industryProfile": "b2b-saas",
  "overallScore": 88,
  "geoScore": 86,
  "structuredDataScore": 90,
  "technicalSeoScore": 89,
  "hasLlmsTxt": true,
  "hasLlmsFullTxt": false,
  "blockedAiBots": ["Bytespider"],
  "criticalCount": 0,
  "warningCount": 2,
  "passCount": 6,
  "topAction": "Incomplete OpenGraph / Twitter Card tags — Add og:image (1200x630) and twitter:card=summary_large_image."
}
```

Key-Value Store outputs:
- `SUMMARY` (`SUMMARY.json`): Site-wide rollups, grade (`A`–`F`), AI crawler matrix, and tailored templates.
- `REPORT.html`: Standalone HTML executive report ready to email to clients or share internally.

---

## Apify Store Pricing Recommendation

- **Monthly Rental Model**: **$19–$39/month** unlimited scheduled audits (agencies, SaaS growth teams, and DevRel teams running weekly CI/regression checks).
- **Pay-Per-Event (PPE) Alternative**: `$0.005` per audited page + `$0.05` per executive HTML report generation.
- Because `CheerioCrawler` avoids headless Chromium completely, 100 audited pages consume only fractions of a cent in Apify Compute Units.

---

## Reusable Pure-ESM Audit Core (SaaS API & MCP Ready)

`src/auditor.mjs` has **zero dependency on Apify global runtime state**. Downstream APIs and remote MCP servers can import it directly:

```js
import { auditPage, buildSiteReportSummary, generateHtmlReport } from 'alpha-seo-audit-actor';

const pageAudit = await auditPage({
  url: 'https://example.com/',
  html: '<!doctype html>...',
  headers: { 'content-type': 'text/html' },
  robotsTxt: 'User-agent: *\nAllow: /\n',
  llmsTxt: '# Example\n\n> Summary...\n',
  industryProfile: 'b2b-saas',
  includeHtmlReport: true,
});
```

---

## Local Development & Verification

```bash
pnpm install
pnpm test                    # Vitest unit & guardrail suites
pnpm run validate            # Zod validation for curated profiles & .actor schemas
pnpm run check:grok-boundary # Verify data-only Grok write boundaries & no tracked storage/
pnpm run smoke:audit         # End-to-end local static Actor audit in temp CRAWLEE_STORAGE_DIR
pnpm run actor:ego-apify -- --check # Read-only Apify Console status check via Ego Lite
```

---

## 中文简要说明

本项目是一个面向 **Apify Store** 按月订阅变现的商业级自动化审计 Actor（**AI Search / GEO、`/llms.txt`、JSON-LD 结构化数据与技术 SEO 合规审计**），同时将核心解析、评分与单文件 HTML 报告生成完全抽离为无 Apify 状态耦合的纯 ESM 模块（`src/auditor.mjs` + `src/report.mjs`），供后续 SaaS API 与远程 MCP 服务直接复用。底层采用极低内存占用的 `CheerioCrawler`，无需无头浏览器即可高速审计多页站点并输出自带一键复制修复模板（`llms.txt` / JSON-LD）的自包含 HTML 报告（`REPORT.html`），页脚自然引流回主站 [Alpha Radar Hub](https://zghmvpgoogle.github.io/alpha-radar-hub/)（算力与 AI 成本工具箱）。
