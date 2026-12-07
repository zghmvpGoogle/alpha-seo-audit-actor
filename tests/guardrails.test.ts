import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BASE_INDUSTRY_SLUGS,
  IndustryProfileSchema,
  findForbiddenPattern,
} from '../src/profile-schema.mjs';
import {
  REPO_ROOT,
  assertGrokWritePath,
  checkGrokBoundaryPaths,
  checkNoTrackedStorage,
} from '../scripts/check-grok-boundary.mjs';
import { validateAllCurated } from '../scripts/validate-curated.mjs';

async function loadBaseB2bProfile() {
  const file = path.join(REPO_ROOT, 'data', 'curated', 'industry-profiles', 'b2b-saas.json');
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

describe('Zod anti-injection and anti-placeholder guardrails', () => {
  it('detects HTML/JS injection payloads and placeholder markers', () => {
    expect(findForbiddenPattern('<script>alert(1)</script>')?.name).toBe('html-executable-tag');
    expect(findForbiddenPattern('Click javascript:void(0) to fix')?.name).toBe('js-uri-scheme');
    expect(findForbiddenPattern('Use onerror=fetch(1) handler')?.name).toBe('inline-event-handler');
    expect(findForbiddenPattern('Call eval(code) dynamically')?.name).toBe('dynamic-code-exec');
    expect(findForbiddenPattern('TODO fill in pricing later')?.name).toBe('todo-placeholder');
    expect(findForbiddenPattern('Lorem ipsum dolor sit amet')?.name).toBe('lorem-ipsum');
    expect(findForbiddenPattern('Replace {{brandName}} here')?.name).toBe('mustache-template-token');
    expect(findForbiddenPattern('Clean factual B2B SaaS schema guidance.')).toBeNull();
  });

  it('rejects curated profiles containing injected scripts, TODOs, or invalid weight sums', async () => {
    const base = await loadBaseB2bProfile();

    const withScript = structuredClone(base);
    withScript.description = 'Valid prefix text <script>alert(1)</script> malicious payload.';
    expect(() => IndustryProfileSchema.parse(withScript)).toThrow(/html-executable-tag/);

    const withTodo = structuredClone(base);
    withTodo.aiCrawlerPolicy.summary = 'TODO finish writing AI crawler recommendation copy later.';
    expect(() => IndustryProfileSchema.parse(withTodo)).toThrow(/todo-placeholder/);

    const badWeights = structuredClone(base);
    badWeights.weights = { geo: 0.5, structuredData: 0.5, technicalSeo: 0.5 };
    expect(() => IndustryProfileSchema.parse(badWeights)).toThrow(/sum to 1\.0/);
  });
});

describe('Grok write-boundary & repository hygiene guardrails', () => {
  it('allows writes only inside data/curated/, data/inbox/, and data/snapshots/', () => {
    expect(() => assertGrokWritePath('data/curated/industry-profiles/shopify-dtc.json')).not.toThrow();
    expect(() => assertGrokWritePath('data/inbox/pending-profiles.json')).not.toThrow();
    expect(() => assertGrokWritePath('data/snapshots/backup.json')).not.toThrow();

    expect(() => assertGrokWritePath('src/auditor.mjs')).toThrow(/Grok boundary violation/);
    expect(() => assertGrokWritePath('.actor/input_schema.json')).toThrow(/Grok boundary violation/);
    expect(() => assertGrokWritePath('Dockerfile')).toThrow(/Grok boundary violation/);
    expect(() => assertGrokWritePath('data/curated/../../src/main.mjs')).toThrow(/Grok boundary violation/);
  });

  it('reports boundary violations for changed path lists', () => {
    const clean = checkGrokBoundaryPaths([
      'data/curated/industry-profiles/shopify-dtc.json',
      'data/inbox/pending-profiles.json',
    ]);
    expect(clean.ok).toBe(true);

    const dirty = checkGrokBoundaryPaths([
      'data/curated/industry-profiles/shopify-dtc.json',
      'scripts/grok-pipeline.mjs',
    ]);
    expect(dirty.ok).toBe(false);
    expect(dirty.violations).toEqual(['scripts/grok-pipeline.mjs']);
  });

  it('validates all 6 base curated industry profiles, pending inbox (>=15), and .actor schemas', async () => {
    const result = await validateAllCurated(REPO_ROOT);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    for (const slug of BASE_INDUSTRY_SLUGS) {
      expect(result.profiles).toContain(slug);
    }

    const pending = JSON.parse(
      await fs.readFile(path.join(REPO_ROOT, 'data', 'inbox', 'pending-profiles.json'), 'utf8'),
    );
    expect(pending.candidates.length).toBeGreaterThanOrEqual(15);

    const storageCheck = checkNoTrackedStorage(REPO_ROOT);
    expect(storageCheck.ok).toBe(true);
  });
});
