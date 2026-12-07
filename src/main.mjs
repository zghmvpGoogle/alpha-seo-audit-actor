import { Actor, log } from 'apify';
import { CheerioCrawler } from 'crawlee';
import { z } from 'zod';
import {
  auditPage,
  buildSiteReportSummary,
  generateHtmlReport,
  loadIndustryProfile,
} from './auditor.mjs';

const InputSchema = z.object({
  startUrls: z
    .array(
      z.union([
        z.string().url(),
        z.object({
          url: z.string().url(),
        }),
      ]),
    )
    .min(1),
  maxPages: z.number().int().min(1).max(200).default(10),
  industryProfile: z.string().trim().min(2).max(64).default('b2b-saas'),
  checkLlmsTxt: z.boolean().default(true),
  checkAiCrawlersRobots: z.boolean().default(true),
  generateHtmlReport: z.boolean().default(true),
});

const ASSET_EXT_REGEX =
  /\.(?:png|jpe?g|gif|webp|svg|ico|pdf|zip|gz|tar|mp4|mp3|woff2?|ttf|eot|css|js|mjs|json|xml|rss|atom|txt|csv)$/i;

async function fetchTextSafe(url, timeoutMs = 10_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'user-agent': 'AlphaSeoGeoAuditor/0.1 (+https://github.com/zghmvpGoogle/alpha-seo-audit-actor)',
        accept: 'text/plain,text/markdown,text/*;q=0.9,*/*;q=0.5',
      },
    });
    const text = await res.text();
    return { status: res.status, text };
  } catch (err) {
    log.debug(`Root artifact fetch failed for ${url}: ${err.message}`);
    return { status: 0, text: '' };
  } finally {
    clearTimeout(timer);
  }
}

async function getOriginArtifacts(origin, cache, { checkLlmsTxt, checkAiCrawlersRobots }) {
  if (cache.has(origin)) return cache.get(origin);

  const [robots, llms, llmsFull] = await Promise.all([
    checkAiCrawlersRobots ? fetchTextSafe(`${origin}/robots.txt`) : Promise.resolve({ status: null, text: '' }),
    checkLlmsTxt ? fetchTextSafe(`${origin}/llms.txt`) : Promise.resolve({ status: null, text: '' }),
    checkLlmsTxt ? fetchTextSafe(`${origin}/llms-full.txt`) : Promise.resolve({ status: null, text: '' }),
  ]);

  const entry = {
    robotsTxt: robots.text,
    robotsStatus: robots.status,
    llmsTxt: llms.text,
    llmsStatus: llms.status,
    llmsFullTxt: llmsFull.text,
    llmsFullStatus: llmsFull.status,
  };
  cache.set(origin, entry);
  return entry;
}

await Actor.init();

try {
  const rawInput = (await Actor.getInput()) ?? {};
  const normalizedInput = {
    startUrls: rawInput.startUrls?.length
      ? rawInput.startUrls
      : [{ url: 'https://zghmvpgoogle.github.io/alpha-radar-hub/' }],
    maxPages: rawInput.maxPages ?? 10,
    industryProfile: rawInput.industryProfile ?? 'b2b-saas',
    checkLlmsTxt: rawInput.checkLlmsTxt ?? true,
    checkAiCrawlersRobots: rawInput.checkAiCrawlersRobots ?? true,
    generateHtmlReport: rawInput.generateHtmlReport ?? true,
  };

  const input = InputSchema.parse(normalizedInput);
  const startUrls = input.startUrls.map((item) => (typeof item === 'string' ? item : item.url));
  const profile = await loadIndustryProfile(input.industryProfile);

  log.info(
    `Starting AI-SEO & GEO Audit for ${startUrls.length} seed URL(s) | profile=${profile.slug} | maxPages=${input.maxPages}`,
  );

  const originCache = new Map();
  const pageResults = [];

  const crawler = new CheerioCrawler({
    maxRequestsPerCrawl: input.maxPages,
    maxConcurrency: 5,
    requestHandlerTimeoutSecs: 30,
    additionalMimeTypes: ['application/xhtml+xml'],
    async requestHandler({ request, response, body, enqueueLinks }) {
      const finalUrl = request.loadedUrl || request.url;
      const statusCode = response?.statusCode ?? 200;
      const headers = response?.headers ?? {};
      const html = typeof body === 'string' ? body : body?.toString('utf8') ?? '';

      let origin;
      try {
        origin = new URL(finalUrl).origin;
      } catch {
        origin = new URL(startUrls[0]).origin;
      }

      const artifacts = await getOriginArtifacts(origin, originCache, {
        checkLlmsTxt: input.checkLlmsTxt,
        checkAiCrawlersRobots: input.checkAiCrawlersRobots,
      });

      const audit = await auditPage({
        url: finalUrl,
        html,
        statusCode,
        headers,
        robotsTxt: artifacts.robotsTxt,
        robotsStatus: artifacts.robotsStatus,
        llmsTxt: artifacts.llmsTxt,
        llmsStatus: artifacts.llmsStatus,
        llmsFullTxt: artifacts.llmsFullTxt,
        llmsFullStatus: artifacts.llmsFullStatus,
        profileConfig: profile,
        checkLlmsTxt: input.checkLlmsTxt,
        checkAiCrawlersRobots: input.checkAiCrawlersRobots,
      });

      pageResults.push(audit);
      await Actor.pushData(audit);

      log.info(
        `Audited ${finalUrl} -> Overall ${audit.overallScore}/100 (GEO ${audit.geoScore} | Schema ${audit.structuredDataScore} | TechSEO ${audit.technicalSeoScore} | Critical ${audit.criticalCount})`,
      );

      if (pageResults.length < input.maxPages) {
        await enqueueLinks({
          strategy: 'same-origin',
          transformRequestFunction(req) {
            try {
              const u = new URL(req.url);
              if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
              if (ASSET_EXT_REGEX.test(u.pathname)) return false;
              u.hash = '';
              req.url = u.href;
              return req;
            } catch {
              return false;
            }
          },
        });
      }
    },
    failedRequestHandler({ request, error }) {
      log.warning(`Failed to crawl ${request.url}: ${error?.message || 'unknown error'}`);
    },
  });

  await crawler.run(startUrls);

  const summary = buildSiteReportSummary(pageResults, { profile, startUrls });
  await Actor.setValue('SUMMARY.json', summary);

  if (input.generateHtmlReport) {
    const htmlReport = generateHtmlReport(summary);
    await Actor.setValue('REPORT.html', htmlReport, {
      contentType: 'text/html; charset=utf-8',
    });
    log.info('Saved self-contained executive audit dashboard to Key-Value Store key "REPORT.html".');
  }

  log.info(
    `Audit finished: ${summary.pagesAudited} page(s) | Overall ${summary.scores.overall}/100 (Grade ${summary.grade}) | GEO ${summary.scores.geo} | Schema ${summary.scores.structuredData} | TechSEO ${summary.scores.technicalSeo}`,
  );
} finally {
  await Actor.exit();
}
