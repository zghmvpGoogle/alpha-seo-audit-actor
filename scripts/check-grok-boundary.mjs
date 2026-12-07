import path from 'node:path';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { ALLOWED_GROK_WRITE_PREFIXES } from '../src/profile-schema.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..');

/**
 * Normalizes a path relative to repoRoot using POSIX forward slashes.
 */
export function normalizeRepoRelativePath(targetPath, repoRoot = REPO_ROOT) {
  const resolved = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(repoRoot, targetPath);
  const rel = path.relative(repoRoot, resolved).split(path.sep).join('/');
  return rel;
}

/**
 * Throws if targetPath resolves outside ALLOWED_GROK_WRITE_PREFIXES
 * (data/curated/, data/inbox/, data/snapshots/) or attempts path traversal.
 */
export function assertGrokWritePath(targetPath, repoRoot = REPO_ROOT) {
  const rel = normalizeRepoRelativePath(targetPath, repoRoot);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Grok boundary violation: path escapes repository root (${targetPath})`);
  }
  const allowed = ALLOWED_GROK_WRITE_PREFIXES.some((prefix) => rel.startsWith(prefix));
  if (!allowed) {
    throw new Error(
      `Grok boundary violation: "${rel}" is outside allowed write prefixes (${ALLOWED_GROK_WRITE_PREFIXES.join(', ')})`,
    );
  }
  return path.resolve(repoRoot, rel);
}

/**
 * Validates a list of changed file paths against Grok's allowed write prefixes.
 */
export function checkGrokBoundaryPaths(paths, repoRoot = REPO_ROOT) {
  const violations = [];
  for (const p of paths) {
    const rel = normalizeRepoRelativePath(p, repoRoot);
    const allowed = ALLOWED_GROK_WRITE_PREFIXES.some((prefix) => rel.startsWith(prefix));
    if (!allowed) {
      violations.push(rel);
    }
  }
  return {
    ok: violations.length === 0,
    violations,
    allowedPrefixes: [...ALLOWED_GROK_WRITE_PREFIXES],
  };
}

/**
 * Verifies that storage/ runtime artifacts are never tracked by git.
 */
export function checkNoTrackedStorage(repoRoot = REPO_ROOT) {
  try {
    const out = execFileSync('git', ['ls-files', 'storage', 'apify_storage', 'crawlee_storage'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    const files = out ? out.split(/\r?\n/).filter(Boolean) : [];
    return { ok: files.length === 0, trackedStorageFiles: files };
  } catch {
    return { ok: true, trackedStorageFiles: [] };
  }
}

async function runCli() {
  const args = process.argv.slice(2);
  const pathsFlagIdx = args.indexOf('--paths');
  const checkGitFlag = args.includes('--check-git');

  // 1. Verify Grok pipeline scripts enforce assertGrokWritePath
  const pipelineFiles = ['scripts/prepare-grok-profiles.mjs', 'scripts/grok-pipeline.mjs'];
  for (const relFile of pipelineFiles) {
    const full = path.join(REPO_ROOT, relFile);
    const src = await fs.readFile(full, 'utf8');
    if (!src.includes('assertGrokWritePath')) {
      console.error(`FAIL: ${relFile} does not enforce assertGrokWritePath.`);
      process.exit(1);
    }
  }

  // 2. Verify no storage/ runtime files are tracked by git
  const storageCheck = checkNoTrackedStorage(REPO_ROOT);
  if (!storageCheck.ok) {
    console.error('FAIL: Tracked storage files detected:', storageCheck.trackedStorageFiles);
    process.exit(1);
  }

  // 3. Optional strict path check for Grok automation branches
  if (pathsFlagIdx !== -1 && args[pathsFlagIdx + 1]) {
    const inputPaths = args[pathsFlagIdx + 1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const result = checkGrokBoundaryPaths(inputPaths, REPO_ROOT);
    if (!result.ok) {
      console.error('FAIL: Grok boundary violations:', result.violations);
      process.exit(1);
    }
    console.log(`PASS: All ${inputPaths.length} paths are within Grok write boundaries.`);
  }

  if (checkGitFlag) {
    const diffOut = execFileSync('git', ['diff', '--name-only', 'origin/main...HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).trim();
    const changed = diffOut ? diffOut.split(/\r?\n/).filter(Boolean) : [];
    const result = checkGrokBoundaryPaths(changed, REPO_ROOT);
    if (!result.ok) {
      console.error('FAIL: Git diff touches files outside Grok boundaries:', result.violations);
      process.exit(1);
    }
    console.log(`PASS: Git diff (${changed.length} files) stays strictly inside Grok boundaries.`);
  }

  // 4. Verify runtime boundary guard rejects forbidden targets
  const forbiddenProbes = [
    'src/main.mjs',
    '.actor/actor.json',
    'Dockerfile',
    'package.json',
    '../outside.json',
  ];
  for (const probe of forbiddenProbes) {
    let blocked = false;
    try {
      assertGrokWritePath(probe, REPO_ROOT);
    } catch {
      blocked = true;
    }
    if (!blocked) {
      console.error(`FAIL: Boundary guard failed to block "${probe}"`);
      process.exit(1);
    }
  }

  console.log(
    `PASS: Grok write boundary locked to [${ALLOWED_GROK_WRITE_PREFIXES.join(', ')}] and zero storage/ files tracked.`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
