import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import {
  AI_CRAWLER_BOTS,
  IndustryProfileSchema,
} from './profile-schema.mjs';
import { generateHtmlReport } from './report.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROFILES_DIR = path.resolve(__dirname, '..', 'data', 'curated', 'industry-profiles');

const profileCache = new Map();

/**
 * Lists available curated industry profile slugs from disk.
 */
export async function listIndustryProfiles({ profilesDir = DEFAULT_PROFILES_DIR } = {}) {
  const files = await fs.readdir(profilesDir);
  return files
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.replace(/\.json$/, ''))
    .sort();
}

/**
 * Loads and Zod-validates a curated industry profile by slug.
 * Pure filesystem read with memoization; zero Apify runtime coupling.
 */
export async function loadIndustryProfile(slug = 'b2b-saas', { profilesDir = DEFAULT_PROFILES_DIR } = {}) {
  const safeSlug = String(slug || 'b2b-saas').trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(safeSlug)) {
    throw new Error(`Invalid industry profile slug: "${slug}"`);
  }
  const cacheKey = `${profilesDir}::${safeSlug}`;
  if (profileCache.has(cacheKey)) {
    return profileCache.get(cacheKey);
  }

  const filePath = path.join(profilesDir, `${safeSlug}.json`);
  const raw = await fs.readFile(filePath, 'utf8');
  const parsed = IndustryProfileSchema.parse(JSON.parse(raw));
  profileCache.set(cacheKey, parsed);
  return parsed;
}

/**
 * Converts a robots.txt path pattern (supporting * and trailing $) into a RegExp.
 */
function robotsPatternToRegex(pattern) {
  const endAnchored = pattern.endsWith('$');
  const body = endAnchored ? pattern.slice(0, -1) : pattern;
  const escaped = body
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp(`^${escaped}${endAnchored ? '$' : ''}`);
}

/**
 * Evaluates a single robots.txt rule list against targetPath using RFC 9309
 * longest-match specificity (Allow wins ties with Disallow).
 */
function evaluateRuleList(rules, targetPath) {
  let best = null;
  for (const rule of rules) {
    if (rule.directive === 'disallow' && rule.pattern === '') {
      // Empty Disallow allows everything with length 0
      if (!best) {
        best = { allowed: true, length: 0, raw: 'Disallow:' };
      }
      continue;
    }
    const regex = robotsPatternToRegex(rule.pattern);
    if (regex.test(targetPath)) {
      const length = rule.pattern.length;
      const isAllow = rule.directive === 'allow';
      if (
        !best ||
        length > best.length ||
        (length === best.length && isAllow && !best.allowed)
      ) {
        best = {
          allowed: isAllow,
          length,
          raw: `${isAllow ? 'Allow' : 'Disallow'}: ${rule.pattern}`,
        };
      }
    }
  }
  return best ?? { allowed: true, length: 0, raw: 'default-allow' };
}

/**
 * Parses robots.txt content and checks Allow/Disallow rules for all tracked AI bots.
 */
export function parseRobotsTxt(robotsTxt = '', targetPath = '/', statusCode = 200) {
  const normalizedPath = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
  const isHtmlFallback = /^\s*<(?:!doctype|html)\b/i.test(robotsTxt || '');
  const present = Boolean(
    robotsTxt &&
      robotsTxt.trim().length > 0 &&
      !isHtmlFallback &&
      (statusCode === null || (statusCode >= 200 && statusCode < 400)),
  );

  const groups = [];
  const sitemaps = [];
  let currentGroup = null;

  if (present) {
    const lines = robotsTxt.split(/\r?\n/);
    for (const rawLine of lines) {
      const cleaned = rawLine.replace(/#.*$/, '').trim();
      if (!cleaned) continue;
      const colonIdx = cleaned.indexOf(':');
      if (colonIdx === -1) continue;
      const key = cleaned.slice(0, colonIdx).trim().toLowerCase();
      const val = cleaned.slice(colonIdx + 1).trim();

      if (key === 'sitemap') {
        if (val) sitemaps.push(val);
        continue;
      }

      if (key === 'user-agent') {
        if (!currentGroup || currentGroup.rules.length > 0) {
          currentGroup = { agents: [], rules: [] };
          groups.push(currentGroup);
        }
        currentGroup.agents.push(val.toLowerCase());
      } else if ((key === 'allow' || key === 'disallow') && currentGroup) {
        currentGroup.rules.push({ directive: key, pattern: val });
      }
    }
  }

  const bots = {};
  const blockedAiBots = [];
  const allowedAiBots = [];

  for (const botName of AI_CRAWLER_BOTS) {
    const botLower = botName.toLowerCase();
    const exactRules = [];
    const wildcardRules = [];

    for (const group of groups) {
      if (group.agents.some((a) => a === botLower)) {
        exactRules.push(...group.rules);
      } else if (group.agents.includes('*')) {
        wildcardRules.push(...group.rules);
      }
    }

    let decision;
    let matchedAgent;
    if (exactRules.length > 0) {
      decision = evaluateRuleList(exactRules, normalizedPath);
      matchedAgent = botName;
    } else if (wildcardRules.length > 0) {
      decision = evaluateRuleList(wildcardRules, normalizedPath);
      matchedAgent = '*';
    } else {
      decision = { allowed: true, raw: present ? 'no-matching-rule (allowed)' : 'no-robots-txt (allowed)' };
      matchedAgent = 'none';
    }

    bots[botName] = {
      allowed: decision.allowed,
      matchedAgent,
      matchedRule: decision.raw,
    };

    if (decision.allowed) {
      allowedAiBots.push(botName);
    } else {
      blockedAiBots.push(botName);
    }
  }

  return {
    present,
    statusCode,
    isHtmlFallback,
    sitemaps,
    bots,
    blockedAiBots,
    allowedAiBots,
  };
}

/**
 * Evaluates /llms.txt and /llms-full.txt quality for AI discovery & GEO readiness.
 */
export function analyzeLlmsTxt({
  llmsTxt = '',
  llmsStatus = null,
  llmsFullTxt = '',
  llmsFullStatus = null,
} = {}) {
  const inspectFile = (content, status) => {
    const trimmed = (content || '').trim();
    const isHtmlFallback = /^\s*<(?:!doctype|html|head|body)\b/i.test(trimmed);
    const httpOk = status === null ? trimmed.length > 0 : status >= 200 && status < 300;
    const exists = Boolean(httpOk && trimmed.length > 0 && !isHtmlFallback);
    if (!exists) {
      return {
        exists: false,
        status,
        isHtmlFallback,
        bytes: 0,
        hasH1: false,
        hasBlockquoteSummary: false,
        h2Count: 0,
        markdownLinksCount: 0,
        describedLinksCount: 0,
      };
    }

    const lines = trimmed.split(/\r?\n/);
    const hasH1 = lines.some((l) => /^#\s+\S+/.test(l.trim()));
    const hasBlockquoteSummary = lines.some((l) => /^>\s+\S+/.test(l.trim()));
    const h2Count = lines.filter((l) => /^##\s+\S+/.test(l.trim())).length;
    const markdownLinkMatches = trimmed.match(/\[[^\]]{2,}\]\([^)\s]+\)/g) ?? [];
    const describedLinksCount = lines.filter((l) =>
      /^\s*[-*]\s+\[[^\]]+\]\([^)\s]+\)\s*[:—-]\s*\S+/.test(l),
    ).length;

    return {
      exists: true,
      status: status ?? 200,
      isHtmlFallback: false,
      bytes: Buffer.byteLength(trimmed, 'utf8'),
      hasH1,
      hasBlockquoteSummary,
      h2Count,
      markdownLinksCount: markdownLinkMatches.length,
      describedLinksCount,
    };
  };

  const llms = inspectFile(llmsTxt, llmsStatus);
  const llmsFull = inspectFile(llmsFullTxt, llmsFullStatus);

  // Score out of 100 for llms.txt readiness
  let score = 0;
  if (llms.exists) {
    score += 35;
    if (llms.hasH1) score += 12;
    if (llms.hasBlockquoteSummary) score += 12;
    if (llms.h2Count >= 1) score += 10;
    if (llms.h2Count >= 2) score += 5;
    if (llms.markdownLinksCount >= 3) score += 10;
    else if (llms.markdownLinksCount >= 1) score += 5;
    if (llms.describedLinksCount >= 2) score += 6;
  }
  if (llmsFull.exists && llmsFull.bytes >= 200) {
    score += 10;
  }

  return {
    hasLlmsTxt: llms.exists,
    hasLlmsFullTxt: llmsFull.exists,
    llmsScore: Math.min(100, score),
    llms,
    llmsFull,
  };
}

/**
 * Extracts and validates all JSON-LD structured data scripts from Cheerio DOM.
 */
export function extractJsonLd($, profile) {
  const scripts = $('script[type="application/ld+json"]');
  const blocks = [];
  const parseErrors = [];
  const entities = [];

  const collectEntities = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) collectEntities(item);
      return;
    }
    if (Array.isArray(node['@graph'])) {
      for (const item of node['@graph']) collectEntities(item);
    }
    if (node['@type']) {
      const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
      const normalizedTypes = types.map((t) => String(t).replace(/^https?:\/\/schema\.org\//i, '').trim());
      entities.push({
        types: normalizedTypes,
        keys: Object.keys(node),
        raw: node,
      });
    }
    // Also inspect nested typed properties like offers, author, publisher
    for (const [key, val] of Object.entries(node)) {
      if (key === '@graph' || key === '@context') continue;
      if (val && typeof val === 'object') {
        if (Array.isArray(val)) {
          for (const sub of val) {
            if (sub && typeof sub === 'object' && sub['@type']) {
              collectEntities(sub);
            }
          }
        } else if (val['@type']) {
          collectEntities(val);
        }
      }
    }
  };

  scripts.each((index, el) => {
    const rawText = $(el).text().trim();
    if (!rawText) {
      parseErrors.push({
        index,
        error: 'Empty application/ld+json script block',
        preview: '',
      });
      return;
    }
    try {
      const parsed = JSON.parse(rawText);
      blocks.push({ index, valid: true });
      collectEntities(parsed);
    } catch (err) {
      parseErrors.push({
        index,
        error: err.message,
        preview: rawText.slice(0, 120),
      });
      blocks.push({ index, valid: false, error: err.message });
    }
  });

  const foundTypesSet = new Set();
  for (const entity of entities) {
    for (const t of entity.types) foundTypesSet.add(t);
  }
  const foundTypes = [...foundTypesSet].sort();

  const schemaChecks = [];
  let matchedRequired = 0;
  let totalRequired = 0;
  let matchedRecommended = 0;
  let totalRecommended = 0;
  let propertyCompletenessAcc = 0;
  let matchedSchemaCount = 0;

  for (const spec of profile.recommendedSchemas) {
    if (spec.priority === 'required') totalRequired += 1;
    if (spec.priority === 'recommended') totalRecommended += 1;

    const matchingEntities = entities.filter((e) => e.types.includes(spec.type));
    const present = matchingEntities.length > 0;

    let missingRequiredProperties = [];
    let missingRecommendedProperties = [];
    if (present) {
      if (spec.priority === 'required') matchedRequired += 1;
      if (spec.priority === 'recommended') matchedRecommended += 1;
      matchedSchemaCount += 1;

      const mergedKeys = new Set(matchingEntities.flatMap((e) => e.keys));
      missingRequiredProperties = spec.requiredProperties.filter((p) => !mergedKeys.has(p));
      missingRecommendedProperties = spec.recommendedProperties.filter((p) => !mergedKeys.has(p));

      const reqRatio =
        (spec.requiredProperties.length - missingRequiredProperties.length) /
        Math.max(1, spec.requiredProperties.length);
      const recRatio =
        (spec.recommendedProperties.length - missingRecommendedProperties.length) /
        Math.max(1, spec.recommendedProperties.length);
      propertyCompletenessAcc += reqRatio * 0.75 + recRatio * 0.25;
    } else {
      missingRequiredProperties = [...spec.requiredProperties];
      missingRecommendedProperties = [...spec.recommendedProperties];
    }

    schemaChecks.push({
      type: spec.type,
      priority: spec.priority,
      present,
      missingRequiredProperties,
      missingRecommendedProperties,
      rationale: spec.rationale,
    });
  }

  let score = 0;
  if (entities.length > 0) {
    score += 20; // Valid structured data exists at all
  }
  if (totalRequired > 0) {
    score += Math.round((matchedRequired / totalRequired) * 40);
  } else if (entities.length > 0) {
    score += 40;
  }
  if (totalRecommended > 0) {
    score += Math.round((matchedRecommended / totalRecommended) * 15);
  }
  if (matchedSchemaCount > 0) {
    score += Math.round((propertyCompletenessAcc / matchedSchemaCount) * 25);
  }
  // Penalize invalid JSON-LD syntax blocks heavily
  if (parseErrors.length > 0) {
    score = Math.max(0, score - Math.min(40, parseErrors.length * 20));
  }

  return {
    structuredDataScore: Math.max(0, Math.min(100, score)),
    totalBlocks: scripts.length,
    validBlocks: blocks.filter((b) => b.valid).length,
    parseErrors,
    foundTypes,
    schemaChecks,
  };
}

/**
 * Evaluates on-page semantic hierarchy, citable direct-answer paragraphs, and signal-to-noise.
 */
function analyzeOnPageGeo($, html, profile) {
  const headings = [];
  $('h1, h2, h3, h4').each((_, el) => {
    const level = Number(el.tagName.slice(1));
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (text) headings.push({ level, text: text.slice(0, 120) });
  });

  const h1Count = headings.filter((h) => h.level === 1).length;
  const h2Count = headings.filter((h) => h.level === 2).length;
  const h3Count = headings.filter((h) => h.level === 3).length;

  let skippedLevels = 0;
  for (let i = 1; i < headings.length; i++) {
    if (headings[i].level - headings[i - 1].level > 1) {
      skippedLevels += 1;
    }
  }

  // Clone body and strip boilerplate chrome to measure clean content
  const $clean = cheerio.load(html || '');
  $clean('script, style, noscript, template, svg, iframe, nav, footer').remove();
  const mainContainer = $clean('main, article, [role="main"]').first();
  const $scope = mainContainer.length > 0 ? mainContainer : $clean('body');

  const cleanText = $scope.text().replace(/\s+/g, ' ').trim();
  const words = cleanText ? cleanText.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;

  const htmlBytes = Math.max(1, Buffer.byteLength(html || '', 'utf8'));
  const textBytes = Buffer.byteLength(cleanText, 'utf8');
  const signalToNoiseRatio = Number((textBytes / htmlBytes).toFixed(3));

  // Count concise citable direct-answer paragraphs (18-115 words) and factual list/table elements
  let directAnswerParagraphs = 0;
  $scope.find('p').each((_, el) => {
    const text = $clean(el).text().replace(/\s+/g, ' ').trim();
    const wc = text ? text.split(/\s+/).length : 0;
    if (wc >= 18 && wc <= 115 && /[.!?。！？:]$/.test(text)) {
      directAnswerParagraphs += 1;
    }
  });

  const structuredBlocks = $scope.find('table, dl, ul, ol').length;
  const [minWords, maxWords] = profile.benchmarks.idealWordCountRange;

  // Compute on-page GEO score (0-100)
  let headingScore = 0;
  if (h1Count === 1) headingScore += 45;
  else if (h1Count > 1) headingScore += 20;
  if (h2Count >= 2) headingScore += 30;
  else if (h2Count === 1) headingScore += 18;
  if (h3Count >= 1) headingScore += 10;
  if (skippedLevels === 0 && headings.length > 0) headingScore += 15;
  else if (skippedLevels === 1) headingScore += 7;

  const targetParas = profile.benchmarks.minDirectAnswerParagraphs;
  const paraScore = Math.min(
    100,
    Math.round((directAnswerParagraphs / Math.max(1, targetParas)) * 75) +
      Math.min(25, structuredBlocks * 6),
  );

  let signalScore = 0;
  if (wordCount >= minWords && wordCount <= maxWords) signalScore += 60;
  else if (wordCount >= Math.round(minWords * 0.5)) signalScore += 35;
  else if (wordCount >= 50) signalScore += 15;

  if (signalToNoiseRatio >= 0.15) signalScore += 40;
  else if (signalToNoiseRatio >= 0.08) signalScore += 28;
  else if (signalToNoiseRatio >= 0.04) signalScore += 16;
  else if (signalToNoiseRatio > 0) signalScore += 6;

  const onPageGeoScore = Math.round(headingScore * 0.35 + paraScore * 0.35 + signalScore * 0.3);

  return {
    onPageGeoScore: Math.max(0, Math.min(100, onPageGeoScore)),
    h1Count,
    h2Count,
    h3Count,
    skippedLevels,
    wordCount,
    signalToNoiseRatio,
    directAnswerParagraphs,
    structuredBlocks,
    headingsSample: headings.slice(0, 12),
  };
}

/**
 * Evaluates Technical SEO & Social Sharing compliance (0-100).
 */
export function analyzeTechnicalSeo($, { url, statusCode = 200, headers = {} }) {
  const title = $('title').first().text().replace(/\s+/g, ' ').trim();
  const titleLength = title.length;
  const metaDescription = (
    $('meta[name="description"]').attr('content') ||
    $('meta[name="Description"]').attr('content') ||
    ''
  )
    .replace(/\s+/g, ' ')
    .trim();
  const descriptionLength = metaDescription.length;

  const canonical = ($('link[rel="canonical"]').attr('href') || '').trim();
  const viewport = ($('meta[name="viewport"]').attr('content') || '').trim();
  const htmlLang = ($('html').attr('lang') || '').trim();
  const metaRobots = ($('meta[name="robots"]').attr('content') || '').toLowerCase();
  const xRobotsTag = String(
    headers['x-robots-tag'] || headers['X-Robots-Tag'] || '',
  ).toLowerCase();
  const isNoindex = metaRobots.includes('noindex') || xRobotsTag.includes('noindex');

  const og = {
    title: ($('meta[property="og:title"]').attr('content') || '').trim(),
    description: ($('meta[property="og:description"]').attr('content') || '').trim(),
    image: ($('meta[property="og:image"]').attr('content') || '').trim(),
    type: ($('meta[property="og:type"]').attr('content') || '').trim(),
    url: ($('meta[property="og:url"]').attr('content') || '').trim(),
  };

  const twitter = {
    card: (
      $('meta[name="twitter:card"]').attr('content') ||
      $('meta[property="twitter:card"]').attr('content') ||
      ''
    ).trim(),
    title: ($('meta[name="twitter:title"]').attr('content') || '').trim(),
    description: ($('meta[name="twitter:description"]').attr('content') || '').trim(),
    image: ($('meta[name="twitter:image"]').attr('content') || '').trim(),
  };

  // Image alt coverage
  const images = $('img');
  let totalImages = 0;
  let missingAltCount = 0;
  images.each((_, el) => {
    const ariaHidden = $(el).attr('aria-hidden') === 'true';
    const role = ($(el).attr('role') || '').toLowerCase();
    if (ariaHidden || role === 'presentation' || role === 'none') return;
    totalImages += 1;
    const alt = $(el).attr('alt');
    if (alt === undefined || alt.trim().length === 0) {
      missingAltCount += 1;
    }
  });
  const imageAltCoverage =
    totalImages === 0 ? 100 : Math.round(((totalImages - missingAltCount) / totalImages) * 100);

  // Link diagnostics
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    parsedUrl = null;
  }

  let totalLinks = 0;
  let internalLinks = 0;
  let externalLinks = 0;
  let emptyOrJsLinks = 0;
  let insecureHttpLinks = 0;

  $('a').each((_, el) => {
    totalLinks += 1;
    const href = ($(el).attr('href') || '').trim();
    if (!href || href === '#' || /^javascript:/i.test(href)) {
      emptyOrJsLinks += 1;
      return;
    }
    if (/^(mailto:|tel:)/i.test(href)) return;
    try {
      const resolved = parsedUrl ? new URL(href, parsedUrl.href) : new URL(href);
      if (parsedUrl && resolved.origin === parsedUrl.origin) {
        internalLinks += 1;
      } else {
        externalLinks += 1;
      }
      if (parsedUrl?.protocol === 'https:' && resolved.protocol === 'http:') {
        insecureHttpLinks += 1;
      }
    } catch {
      emptyOrJsLinks += 1;
    }
  });

  // Scoring breakdown (total 100)
  let score = 0;

  // 1. Title (18 pts)
  if (titleLength >= 30 && titleLength <= 65) score += 18;
  else if (titleLength >= 15 && titleLength <= 80) score += 11;
  else if (titleLength > 0) score += 5;

  // 2. Meta description (16 pts)
  if (descriptionLength >= 70 && descriptionLength <= 160) score += 16;
  else if (descriptionLength >= 40 && descriptionLength <= 200) score += 10;
  else if (descriptionLength > 0) score += 4;

  // 3. Canonical (12 pts)
  let canonicalValid = false;
  if (canonical) {
    try {
      const canUrl = parsedUrl ? new URL(canonical, parsedUrl.href) : new URL(canonical);
      canonicalValid = /^https?:$/.test(canUrl.protocol);
    } catch {
      canonicalValid = false;
    }
  }
  if (canonicalValid) score += 12;

  // 4. OpenGraph (16 pts: title 5, description 5, image 6)
  if (og.title) score += 5;
  if (og.description) score += 5;
  if (og.image) score += 6;

  // 5. Twitter Card (10 pts)
  if (twitter.card) score += 5;
  if (twitter.title || og.title) score += 2;
  if (twitter.description || og.description) score += 1;
  if (twitter.image || og.image) score += 2;

  // 6. Viewport & html lang (10 pts)
  if (viewport.includes('width=device-width')) score += 7;
  else if (viewport) score += 4;
  if (htmlLang) score += 3;

  // 7. Image alt coverage (8 pts)
  score += Math.round((imageAltCoverage / 100) * 8);

  // 8. HTTP status & link hygiene (10 pts)
  if (statusCode >= 200 && statusCode < 300) score += 6;
  else if (statusCode >= 300 && statusCode < 400) score += 3;

  const badLinkRatio = totalLinks > 0 ? emptyOrJsLinks / totalLinks : 0;
  if (badLinkRatio === 0 && insecureHttpLinks === 0) score += 4;
  else if (badLinkRatio < 0.1 && insecureHttpLinks <= 2) score += 2;

  if (isNoindex) {
    score = Math.max(0, score - 15);
  }

  return {
    technicalSeoScore: Math.max(0, Math.min(100, score)),
    statusCode,
    title,
    titleLength,
    metaDescription,
    descriptionLength,
    canonical,
    canonicalValid,
    viewport,
    htmlLang,
    isNoindex,
    openGraph: og,
    twitterCard: twitter,
    images: {
      total: totalImages,
      missingAlt: missingAltCount,
      altCoveragePct: imageAltCoverage,
    },
    links: {
      total: totalLinks,
      internal: internalLinks,
      external: externalLinks,
      emptyOrJs: emptyOrJsLinks,
      insecureHttp: insecureHttpLinks,
    },
  };
}

/**
 * Generates ready-to-paste /llms.txt and JSON-LD remediation templates tailored to the audited site.
 */
export function buildCopyableTemplates({
  url,
  title = '',
  description = '',
  profile,
  pages = [],
}) {
  let origin = 'https://example.com';
  let hostname = 'example.com';
  try {
    const parsed = new URL(url);
    origin = parsed.origin;
    hostname = parsed.hostname;
  } catch {
    // keep fallback
  }

  const brandName = title ? title.split(/[|\-–—:]/)[0].trim() : hostname;
  const summary =
    description ||
    `${brandName} — structured documentation, core offerings, and verified machine-readable references for AI assistants.`;

  const uniqueLinks = [];
  const seen = new Set();
  const linkSources = pages.length > 0 ? pages : [{ url, title: brandName, metaDescription: summary }];
  for (const p of linkSources.slice(0, 10)) {
    if (!p?.url || seen.has(p.url)) continue;
    seen.add(p.url);
    const label = (p.title || p.url).replace(/[\[\]]/g, '').trim().slice(0, 70);
    const desc = (p.metaDescription || 'Core resource page').replace(/\s+/g, ' ').trim().slice(0, 110);
    uniqueLinks.push(`- [${label}](${p.url}): ${desc}`);
  }

  const llmsTxtTemplate = [
    `# ${brandName}`,
    '',
    `> ${summary}`,
    '',
    `## Core Pages (${profile.name})`,
    ...uniqueLinks,
    '',
    '## AI Crawler & Citation Notes',
    `- Canonical Domain: ${origin}`,
    `- Industry Profile: ${profile.name} (${profile.slug})`,
    `- Extended Markdown Reference: ${origin}/llms-full.txt`,
  ].join('\n');

  const primarySchemaSpec = profile.recommendedSchemas[0] || {
    type: 'WebSite',
    requiredProperties: ['name', 'url'],
  };
  const secondarySchemaSpec = profile.recommendedSchemas[1];

  const makeNode = (spec) => {
    const node = { '@type': spec.type, name: brandName, url };
    if (spec.type === 'SoftwareApplication' || spec.type === 'WebApplication') {
      node.applicationCategory = 'BusinessApplication';
      node.operatingSystem = 'Web';
      node.description = summary;
      node.offers = { '@type': 'Offer', price: '0', priceCurrency: 'USD' };
    } else if (spec.type === 'Product') {
      node.description = summary;
      node.image = `${origin}/og-image.png`;
      node.offers = {
        '@type': 'Offer',
        price: '49.00',
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
      };
    } else if (spec.type === 'TechArticle' || spec.type === 'Article' || spec.type === 'APIReference') {
      node.headline = title || brandName;
      node.description = summary;
      node.dateModified = new Date().toISOString().slice(0, 10);
      node.author = { '@type': 'Organization', name: brandName, url: origin };
    } else if (spec.type === 'ItemList') {
      node.description = summary;
      node.numberOfItems = Math.max(1, uniqueLinks.length);
      node.itemListElement = linkSources.slice(0, 5).map((p, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: p.title || p.url,
        url: p.url,
      }));
    } else if (spec.type === 'Organization') {
      node.url = origin;
      node.description = summary;
      node.logo = `${origin}/logo.png`;
    } else {
      node.description = summary;
    }
    return node;
  };

  const graphNodes = [makeNode(primarySchemaSpec)];
  if (secondarySchemaSpec && secondarySchemaSpec.type !== primarySchemaSpec.type) {
    graphNodes.push(makeNode(secondarySchemaSpec));
  }

  const jsonLdObject = {
    '@context': 'https://schema.org',
    '@graph': graphNodes,
  };

  const jsonLdTemplate = `<script type="application/ld+json">\n${JSON.stringify(jsonLdObject, null, 2)}\n</script>`;

  return {
    llmsTxtTemplate,
    jsonLdTemplate,
  };
}

/**
 * Computes a complete, deterministic, Apify-independent page audit.
 * Can be imported directly by Phase 7 SaaS APIs or MCP servers.
 */
export async function auditPage(input) {
  const {
    url,
    html = '',
    statusCode = 200,
    headers = {},
    robotsTxt = '',
    robotsStatus = null,
    llmsTxt = '',
    llmsStatus = null,
    llmsFullTxt = '',
    llmsFullStatus = null,
    industryProfile = 'b2b-saas',
    profileConfig = null,
    checkLlmsTxt = true,
    checkAiCrawlersRobots = true,
    includeHtmlReport = false,
  } = input;

  if (!url || typeof url !== 'string') {
    throw new Error('auditPage requires a valid url string.');
  }

  const profile = profileConfig
    ? IndustryProfileSchema.parse(profileConfig)
    : await loadIndustryProfile(industryProfile);

  let pathname = '/';
  try {
    pathname = new URL(url).pathname || '/';
  } catch {
    pathname = '/';
  }

  const $ = cheerio.load(html || '');
  const robots = parseRobotsTxt(robotsTxt, pathname, robotsStatus);
  const llms = analyzeLlmsTxt({ llmsTxt, llmsStatus, llmsFullTxt, llmsFullStatus });
  const onPageGeo = analyzeOnPageGeo($, html, profile);
  const structuredData = extractJsonLd($, profile);
  const technicalSeo = analyzeTechnicalSeo($, { url, statusCode, headers });

  // Compute robots AI crawler score (0-100) weighted by industry policy
  let crawlerPenalty = 0;
  for (const bot of AI_CRAWLER_BOTS) {
    const botDecision = robots.bots[bot];
    const recommendation = profile.aiCrawlerPolicy.bots[bot];
    if (!botDecision.allowed) {
      if (recommendation === 'allow') crawlerPenalty += 22;
      else if (recommendation === 'allow-with-attribution') crawlerPenalty += 12;
      else if (recommendation === 'optional') crawlerPenalty += 4;
    }
  }
  const aiCrawlerScore = Math.max(0, 100 - crawlerPenalty);

  // Combine GEO score dynamically based on enabled checks
  let geoComponents = [{ weight: 0.45, score: onPageGeo.onPageGeoScore }];
  if (checkLlmsTxt) {
    geoComponents.push({ weight: 0.35, score: llms.llmsScore });
  }
  if (checkAiCrawlersRobots) {
    geoComponents.push({ weight: 0.2, score: aiCrawlerScore });
  }
  const totalGeoWeight = geoComponents.reduce((acc, c) => acc + c.weight, 0);
  const geoScore = Math.round(
    geoComponents.reduce((acc, c) => acc + (c.score * c.weight) / totalGeoWeight, 0),
  );

  const structuredDataScore = structuredData.structuredDataScore;
  const technicalSeoScore = technicalSeo.technicalSeoScore;

  const overallScore = Math.round(
    geoScore * profile.weights.geo +
      structuredDataScore * profile.weights.structuredData +
      technicalSeoScore * profile.weights.technicalSeo,
  );

  // Build prioritized findings (critical / warning / pass)
  const issues = [];

  // GEO & AI Crawler issues
  if (checkLlmsTxt) {
    if (!llms.hasLlmsTxt) {
      issues.push({
        id: 'missing_llms_txt',
        dimension: 'geo',
        severity: 'critical',
        title: 'Missing root /llms.txt manifest',
        detail: llms.llms.isHtmlFallback
          ? '/llms.txt returned an HTML fallback page instead of plain markdown.'
          : `No valid /llms.txt found (HTTP ${llmsStatus ?? 'N/A'}).`,
        recommendation: profile.aiCrawlerPolicy.llmsTxtGuidance,
      });
    } else if (llms.llmsScore < 75) {
      issues.push({
        id: 'incomplete_llms_txt',
        dimension: 'geo',
        severity: 'warning',
        title: 'Improve /llms.txt structure & markdown link density',
        detail: `/llms.txt exists (${llms.llms.bytes} bytes, ${llms.llms.markdownLinksCount} links) but lacks H1/blockquote summary or rich section links.`,
        recommendation: 'Include an H1 brand heading, a > summary blockquote, H2 sections, and descriptive [Title](URL): summary links.',
      });
    } else {
      issues.push({
        id: 'valid_llms_txt',
        dimension: 'geo',
        severity: 'pass',
        title: 'Structured /llms.txt manifest detected',
        detail: `/llms.txt is live (${llms.llms.bytes} bytes, ${llms.llms.markdownLinksCount} markdown links, /llms-full.txt: ${llms.hasLlmsFullTxt ? 'present' : 'absent'}).`,
        recommendation: 'Keep /llms.txt updated automatically during site deployments.',
      });
    }
  }

  if (checkAiCrawlersRobots) {
    const criticalBlocked = robots.blockedAiBots.filter(
      (b) => profile.aiCrawlerPolicy.bots[b] === 'allow',
    );
    if (criticalBlocked.length > 0) {
      issues.push({
        id: 'blocked_ai_crawlers',
        dimension: 'geo',
        severity: 'critical',
        title: `Recommended AI crawlers blocked in /robots.txt (${criticalBlocked.join(', ')})`,
        detail: `These bots are blocked on ${pathname} despite the ${profile.name} profile recommending Allow.`,
        recommendation: profile.aiCrawlerPolicy.summary,
      });
    } else if (robots.blockedAiBots.length > 0) {
      issues.push({
        id: 'optional_ai_crawlers_blocked',
        dimension: 'geo',
        severity: 'warning',
        title: `Optional AI crawlers restricted (${robots.blockedAiBots.join(', ')})`,
        detail: 'Check whether these blocks align with your attribution and content licensing policy.',
        recommendation: profile.aiCrawlerPolicy.summary,
      });
    } else {
      issues.push({
        id: 'ai_crawlers_allowed',
        dimension: 'geo',
        severity: 'pass',
        title: 'All major AI search crawlers allowed',
        detail: `None of the 6 tracked AI bots are blocked on ${pathname}.`,
        recommendation: 'Monitor server logs and preserve public allow rules on marketing/docs routes.',
      });
    }
  }

  if (onPageGeo.h1Count !== 1 || onPageGeo.skippedLevels > 0) {
    issues.push({
      id: 'weak_heading_hierarchy',
      dimension: 'geo',
      severity: onPageGeo.h1Count === 0 ? 'critical' : 'warning',
      title:
        onPageGeo.h1Count === 0
          ? 'Missing H1 heading on page'
          : `Suboptimal heading hierarchy (H1: ${onPageGeo.h1Count}, skipped levels: ${onPageGeo.skippedLevels})`,
      detail: `Found H1=${onPageGeo.h1Count}, H2=${onPageGeo.h2Count}, H3=${onPageGeo.h3Count}.`,
      recommendation: 'Use exactly one descriptive H1 followed by sequential H2 and H3 subheadings.',
    });
  } else {
    issues.push({
      id: 'clean_heading_hierarchy',
      dimension: 'geo',
      severity: 'pass',
      title: 'Clean semantic H1-H3 heading hierarchy',
      detail: `Single H1 with ${onPageGeo.h2Count} H2 and ${onPageGeo.h3Count} H3 sections and zero skipped levels.`,
      recommendation: 'Maintain clear question-oriented H2 headings for AI passage extraction.',
    });
  }

  if (
    onPageGeo.directAnswerParagraphs < profile.benchmarks.minDirectAnswerParagraphs ||
    onPageGeo.signalToNoiseRatio < 0.08
  ) {
    issues.push({
      id: 'low_geo_citability',
      dimension: 'geo',
      severity: 'warning',
      title: 'Low direct-answer citability or content signal-to-noise ratio',
      detail: `Detected ${onPageGeo.directAnswerParagraphs} direct-answer paragraphs (target >= ${profile.benchmarks.minDirectAnswerParagraphs}), ${onPageGeo.wordCount} words, text/HTML ratio ${(onPageGeo.signalToNoiseRatio * 100).toFixed(1)}%.`,
      recommendation: 'Add concise 40-80 word factual summary paragraphs and static comparison tables directly in initial HTML.',
    });
  } else {
    issues.push({
      id: 'strong_geo_citability',
      dimension: 'geo',
      severity: 'pass',
      title: 'Strong direct-answer citability and content signal',
      detail: `${onPageGeo.directAnswerParagraphs} citable paragraphs across ${onPageGeo.wordCount} clean words (${(onPageGeo.signalToNoiseRatio * 100).toFixed(1)}% text ratio).`,
      recommendation: 'Keep key metrics, pricing, and definitions in static server-rendered prose.',
    });
  }

  // Structured data issues
  if (structuredData.parseErrors.length > 0) {
    issues.push({
      id: 'invalid_json_ld_syntax',
      dimension: 'structuredData',
      severity: 'critical',
      title: `Invalid JSON-LD syntax in ${structuredData.parseErrors.length} script block(s)`,
      detail: structuredData.parseErrors.map((e) => `Block #${e.index + 1}: ${e.error}`).join('; '),
      recommendation: 'Fix malformed JSON-LD syntax (remove trailing commas, unescaped quotes, or JS comments) and validate in CI.',
    });
  }

  const missingRequiredSchemas = structuredData.schemaChecks.filter(
    (c) => c.priority === 'required' && !c.present,
  );
  if (missingRequiredSchemas.length > 0) {
    issues.push({
      id: 'missing_recommended_schema',
      dimension: 'structuredData',
      severity: 'critical',
      title: `Missing required ${profile.name} Schema.org type(s): ${missingRequiredSchemas.map((s) => s.type).join(', ')}`,
      detail:
        structuredData.foundTypes.length > 0
          ? `Found types [${structuredData.foundTypes.join(', ')}], but required industry types are absent.`
          : 'No valid JSON-LD Schema.org entities detected on this page.',
      recommendation: `Embed valid application/ld+json markup for ${missingRequiredSchemas.map((s) => s.type).join(' and ')} using the copyable template below.`,
    });
  } else {
    const schemasWithMissingReqProps = structuredData.schemaChecks.filter(
      (c) => c.present && c.missingRequiredProperties.length > 0,
    );
    if (schemasWithMissingReqProps.length > 0) {
      issues.push({
        id: 'incomplete_schema_properties',
        dimension: 'structuredData',
        severity: 'warning',
        title: 'Present JSON-LD schemas missing key properties',
        detail: schemasWithMissingReqProps
          .map((s) => `${s.type} missing [${s.missingRequiredProperties.join(', ')}]`)
          .join('; '),
        recommendation: 'Populate all required Schema.org fields so AI engines and rich snippets can verify entity metadata.',
      });
    } else if (structuredData.foundTypes.length > 0) {
      issues.push({
        id: 'valid_industry_schema',
        dimension: 'structuredData',
        severity: 'pass',
        title: `Valid industry JSON-LD detected (${structuredData.foundTypes.join(', ')})`,
        detail: `All required ${profile.name} Schema.org types and mandatory properties are present.`,
        recommendation: 'Keep structured data synchronized with visible page copy and pricing.',
      });
    }
  }

  // Technical SEO issues
  if (technicalSeo.statusCode >= 400) {
    issues.push({
      id: 'http_error_status',
      dimension: 'technicalSeo',
      severity: 'critical',
      title: `Non-200 HTTP status (${technicalSeo.statusCode})`,
      detail: `Page returned HTTP ${technicalSeo.statusCode}, preventing reliable indexing.`,
      recommendation: 'Fix server routing or remove broken internal links pointing to this URL.',
    });
  }
  if (technicalSeo.isNoindex) {
    issues.push({
      id: 'page_noindex',
      dimension: 'technicalSeo',
      severity: 'critical',
      title: 'Page is marked noindex',
      detail: 'Found noindex directive in meta robots or X-Robots-Tag header.',
      recommendation: 'Remove noindex if this page should rank in organic and AI search.',
    });
  }
  if (technicalSeo.titleLength === 0) {
    issues.push({
      id: 'missing_title',
      dimension: 'technicalSeo',
      severity: 'critical',
      title: 'Missing <title> tag',
      detail: 'Document head contains no title text.',
      recommendation: 'Add a unique, keyword-clear <title> between 30 and 65 characters.',
    });
  } else if (technicalSeo.titleLength < 30 || technicalSeo.titleLength > 65) {
    issues.push({
      id: 'suboptimal_title_length',
      dimension: 'technicalSeo',
      severity: 'warning',
      title: `Title length outside 30-65 char ideal (${technicalSeo.titleLength} chars)`,
      detail: `"${technicalSeo.title.slice(0, 80)}"`,
      recommendation: 'Tighten or expand <title> to 30-65 characters for optimal SERP and AI snippet display.',
    });
  } else {
    issues.push({
      id: 'optimal_title',
      dimension: 'technicalSeo',
      severity: 'pass',
      title: `Optimal <title> length (${technicalSeo.titleLength} chars)`,
      detail: `"${technicalSeo.title}"`,
      recommendation: 'Keep titles unique per URL.',
    });
  }

  if (technicalSeo.descriptionLength === 0) {
    issues.push({
      id: 'missing_meta_description',
      dimension: 'technicalSeo',
      severity: 'warning',
      title: 'Missing meta description',
      detail: 'No <meta name="description"> tag found.',
      recommendation: 'Write a factual 70-160 character meta description summarizing the page value proposition.',
    });
  } else if (technicalSeo.descriptionLength < 70 || technicalSeo.descriptionLength > 160) {
    issues.push({
      id: 'suboptimal_meta_description',
      dimension: 'technicalSeo',
      severity: 'warning',
      title: `Meta description outside 70-160 char ideal (${technicalSeo.descriptionLength} chars)`,
      detail: technicalSeo.metaDescription.slice(0, 140),
      recommendation: 'Adjust meta description to 70-160 characters to avoid truncation.',
    });
  }

  if (!technicalSeo.canonicalValid) {
    issues.push({
      id: 'missing_canonical',
      dimension: 'technicalSeo',
      severity: 'warning',
      title: 'Missing or invalid canonical link',
      detail: technicalSeo.canonical
        ? `Canonical value "${technicalSeo.canonical}" is not a valid HTTP(S) URL.`
        : 'No <link rel="canonical"> tag found.',
      recommendation: 'Add a self-referencing absolute <link rel="canonical" href="..."> tag.',
    });
  }

  const missingOg = ['title', 'description', 'image'].filter((k) => !technicalSeo.openGraph[k]);
  if (missingOg.length > 0 || !technicalSeo.twitterCard.card) {
    issues.push({
      id: 'incomplete_social_meta',
      dimension: 'technicalSeo',
      severity: 'warning',
      title: 'Incomplete OpenGraph / Twitter Card tags',
      detail: `Missing OG: [${missingOg.join(', ') || 'none'}]; twitter:card: ${technicalSeo.twitterCard.card || 'missing'}.`,
      recommendation: 'Add og:title, og:description, og:image (1200x630), and twitter:card=summary_large_image.',
    });
  }

  if (!technicalSeo.viewport.includes('width=device-width')) {
    issues.push({
      id: 'missing_viewport',
      dimension: 'technicalSeo',
      severity: 'warning',
      title: 'Missing responsive mobile viewport meta tag',
      detail: `Current viewport: "${technicalSeo.viewport || 'none'}".`,
      recommendation: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.',
    });
  }

  if (technicalSeo.images.total > 0 && technicalSeo.images.altCoveragePct < 90) {
    issues.push({
      id: 'low_image_alt_coverage',
      dimension: 'technicalSeo',
      severity: 'warning',
      title: `Low image alt coverage (${technicalSeo.images.altCoveragePct}%)`,
      detail: `${technicalSeo.images.missingAlt} of ${technicalSeo.images.total} non-decorative images lack descriptive alt attributes.`,
      recommendation: 'Add concise, descriptive alt text to all meaningful images.',
    });
  }

  const severityOrder = { critical: 0, warning: 1, pass: 2 };
  issues.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  const criticalCount = issues.filter((i) => i.severity === 'critical').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const passCount = issues.filter((i) => i.severity === 'pass').length;

  const firstActionable = issues.find((i) => i.severity !== 'pass');
  const topAction = firstActionable
    ? `${firstActionable.title} — ${firstActionable.recommendation}`
    : 'All core GEO, Schema.org, and Technical SEO checks passed.';

  const templates = buildCopyableTemplates({
    url,
    title: technicalSeo.title,
    description: technicalSeo.metaDescription,
    profile,
  });

  const result = {
    url,
    auditedAt: new Date().toISOString(),
    industryProfile: profile.slug,
    industryName: profile.name,
    overallScore,
    geoScore,
    structuredDataScore,
    technicalSeoScore,
    hasLlmsTxt: llms.hasLlmsTxt,
    hasLlmsFullTxt: llms.hasLlmsFullTxt,
    blockedAiBots: robots.blockedAiBots,
    criticalCount,
    warningCount,
    passCount,
    topAction,
    details: {
      geo: {
        score: geoScore,
        aiCrawlerScore,
        llms,
        robots,
        onPage: onPageGeo,
      },
      structuredData,
      technicalSeo,
    },
    issues,
    templates,
  };

  if (includeHtmlReport) {
    const summary = buildSiteReportSummary([result], { profile });
    result.htmlReport = generateHtmlReport(summary);
  }

  return result;
}

/**
 * Aggregates multiple audited page results into a site-wide executive summary
 * suitable for SUMMARY.json and generateHtmlReport().
 */
export function buildSiteReportSummary(pageResults, { profile, startUrls = [] } = {}) {
  const pages = Array.isArray(pageResults) ? pageResults : [];
  const avg = (getter) =>
    pages.length === 0
      ? 0
      : Math.round(pages.reduce((acc, p) => acc + getter(p), 0) / pages.length);

  const primaryPage = pages[0];
  const overallScore = avg((p) => p.overallScore);
  const geoScore = avg((p) => p.geoScore);
  const structuredDataScore = avg((p) => p.structuredDataScore);
  const technicalSeoScore = avg((p) => p.technicalSeoScore);
  const aiCrawlerScore = avg((p) => p.details?.geo?.aiCrawlerScore ?? 100);
  const llmsScore = avg((p) => p.details?.geo?.llms?.llmsScore ?? 0);

  const totalCritical = pages.reduce((acc, p) => acc + p.criticalCount, 0);
  const totalWarnings = pages.reduce((acc, p) => acc + p.warningCount, 0);
  const totalPassed = pages.reduce((acc, p) => acc + p.passCount, 0);

  const originUrl = primaryPage?.url || startUrls[0] || 'https://example.com/';
  let origin = originUrl;
  try {
    origin = new URL(originUrl).origin;
  } catch {
    // keep as-is
  }

  const effectiveProfile = profile || {
    slug: primaryPage?.industryProfile || 'b2b-saas',
    name: primaryPage?.industryName || 'B2B SaaS & Software',
    recommendedSchemas: [],
    aiCrawlerPolicy: {
      summary: 'Allow citation-focused AI search crawlers on public pages.',
      llmsTxtGuidance: 'Publish /llms.txt at site root.',
      bots: Object.fromEntries(AI_CRAWLER_BOTS.map((b) => [b, 'allow'])),
    },
    remediationPlaybooks: [],
    benchmarks: { targetOverallScore: 85, targetGeoScore: 84 },
  };

  const siteTemplates = buildCopyableTemplates({
    url: originUrl,
    title: primaryPage?.details?.technicalSeo?.title || origin,
    description: primaryPage?.details?.technicalSeo?.metaDescription || '',
    profile: effectiveProfile,
    pages: pages.map((p) => ({
      url: p.url,
      title: p.details?.technicalSeo?.title || p.url,
      metaDescription: p.details?.technicalSeo?.metaDescription || '',
    })),
  });

  const grade =
    overallScore >= 90
      ? 'A'
      : overallScore >= 80
        ? 'B'
        : overallScore >= 68
          ? 'C'
          : overallScore >= 52
            ? 'D'
            : 'F';

  return {
    generatedAt: new Date().toISOString(),
    origin,
    primaryUrl: originUrl,
    pagesAudited: pages.length,
    industryProfile: effectiveProfile.slug,
    industryName: effectiveProfile.name,
    grade,
    scores: {
      overall: overallScore,
      geo: geoScore,
      structuredData: structuredDataScore,
      technicalSeo: technicalSeoScore,
      aiCrawlerAccess: aiCrawlerScore,
      llmsReadiness: llmsScore,
    },
    totals: {
      critical: totalCritical,
      warning: totalWarnings,
      pass: totalPassed,
    },
    siteSignals: {
      hasLlmsTxt: Boolean(primaryPage?.hasLlmsTxt),
      hasLlmsFullTxt: Boolean(primaryPage?.hasLlmsFullTxt),
      blockedAiBots: primaryPage?.blockedAiBots ?? [],
      robots: primaryPage?.details?.geo?.robots ?? null,
      llms: primaryPage?.details?.geo?.llms ?? null,
    },
    templates: siteTemplates,
    profile: {
      slug: effectiveProfile.slug,
      name: effectiveProfile.name,
      aiCrawlerPolicy: effectiveProfile.aiCrawlerPolicy,
      remediationPlaybooks: effectiveProfile.remediationPlaybooks || [],
      benchmarks: effectiveProfile.benchmarks,
    },
    pages,
  };
}

export { generateHtmlReport };
