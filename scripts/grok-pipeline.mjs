import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AI_CRAWLER_BOTS,
  IndustryProfileSchema,
  PendingProfilesFileSchema,
} from '../src/profile-schema.mjs';
import { assertGrokWritePath, REPO_ROOT } from './check-grok-boundary.mjs';

function parseArg(args, prefix, fallback = null) {
  const found = args.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

export async function runBatchInit({ count = 5, repoRoot = REPO_ROOT } = {}) {
  const pendingPath = path.join(repoRoot, 'data', 'inbox', 'pending-profiles.json');
  const pendingRaw = await fs.readFile(pendingPath, 'utf8');
  const pending = PendingProfilesFileSchema.parse(JSON.parse(pendingRaw));

  const selected = pending.candidates
    .filter((c) => c.status === 'pending')
    .sort((a, b) => a.priorityRank - b.priorityRank)
    .slice(0, count);

  const batchRequest = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    instructions: {
      role: 'Grok vertical industry SEO & GEO profile curator',
      allowedOutputFormat: 'JSON object { "profiles": IndustryProfile[] }',
      forbiddenContent: [
        'No HTML/JS tags (<script>, <iframe>, <svg>, inline on*= handlers, javascript: URIs)',
        'No eval/Function/setTimeout expressions',
        'No TODO, TBD, FIXME, PLACEHOLDER, lorem ipsum, or {{template}} tokens',
      ],
      requiredBotKeys: AI_CRAWLER_BOTS,
      weightConstraint: 'weights.geo + weights.structuredData + weights.technicalSeo must equal 1.0',
    },
    targets: selected,
  };

  const outPath = assertGrokWritePath('data/inbox/grok-batch-request.json', repoRoot);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, `${JSON.stringify(batchRequest, null, 2)}\n`, 'utf8');

  return { outPath, targetSlugs: selected.map((s) => s.slug) };
}

export async function runPublish({
  inputFile = 'data/inbox/grok-batch-response.json',
  repoRoot = REPO_ROOT,
} = {}) {
  const resolvedInput = path.isAbsolute(inputFile)
    ? inputFile
    : path.resolve(repoRoot, inputFile);
  const raw = await fs.readFile(resolvedInput, 'utf8');
  const parsedPayload = JSON.parse(raw);
  const incomingProfiles = Array.isArray(parsedPayload)
    ? parsedPayload
    : parsedPayload.profiles;

  if (!Array.isArray(incomingProfiles) || incomingProfiles.length === 0) {
    throw new Error('Input payload must contain a non-empty profiles array.');
  }

  // Validate EVERY profile up front before writing anything
  const validatedProfiles = incomingProfiles.map((profile) => IndustryProfileSchema.parse(profile));

  // Snapshot existing curated profiles into data/snapshots/
  const curatedDir = path.join(repoRoot, 'data', 'curated', 'industry-profiles');
  const existingFiles = (await fs.readdir(curatedDir)).filter((f) => f.endsWith('.json')).sort();
  const snapshotData = {};
  for (const file of existingFiles) {
    snapshotData[file] = JSON.parse(await fs.readFile(path.join(curatedDir, file), 'utf8'));
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const snapshotPath = assertGrokWritePath(
    `data/snapshots/industry-profiles-${stamp}.json`,
    repoRoot,
  );
  await fs.mkdir(path.dirname(snapshotPath), { recursive: true });
  await fs.writeFile(snapshotPath, `${JSON.stringify(snapshotData, null, 2)}\n`, 'utf8');

  // Write validated profiles strictly inside data/curated/industry-profiles/
  const publishedSlugs = [];
  for (const profile of validatedProfiles) {
    const dest = assertGrokWritePath(
      `data/curated/industry-profiles/${profile.slug}.json`,
      repoRoot,
    );
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, `${JSON.stringify(profile, null, 2)}\n`, 'utf8');
    publishedSlugs.push(profile.slug);
  }

  // Update pending-profiles.json status if present
  const pendingPath = assertGrokWritePath('data/inbox/pending-profiles.json', repoRoot);
  try {
    const pending = PendingProfilesFileSchema.parse(
      JSON.parse(await fs.readFile(pendingPath, 'utf8')),
    );
    const publishedSet = new Set(publishedSlugs);
    for (const candidate of pending.candidates) {
      if (publishedSet.has(candidate.slug)) {
        candidate.status = 'published';
      }
    }
    await fs.writeFile(pendingPath, `${JSON.stringify(pending, null, 2)}\n`, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  return { snapshotPath, publishedSlugs };
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'batch-init') {
    const count = Number(parseArg(rest, '--count=', '5'));
    const res = await runBatchInit({ count });
    console.log(
      `Initialized Grok batch request at ${res.outPath} for [${res.targetSlugs.join(', ')}]`,
    );
    return;
  }

  if (command === 'publish') {
    const inputFile = parseArg(rest, '--input=', 'data/inbox/grok-batch-response.json');
    const res = await runPublish({ inputFile });
    console.log(
      `Published ${res.publishedSlugs.length} profile(s) [${res.publishedSlugs.join(', ')}]; snapshot saved to ${res.snapshotPath}`,
    );
    return;
  }

  console.error('Usage: node scripts/grok-pipeline.mjs <batch-init|publish> [--count=5] [--input=...]');
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
