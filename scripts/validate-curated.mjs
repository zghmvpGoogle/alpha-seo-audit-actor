import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BASE_INDUSTRY_SLUGS,
  IndustryProfileSchema,
  PendingProfilesFileSchema,
} from '../src/profile-schema.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..');

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

export async function validateAllCurated(repoRoot = REPO_ROOT) {
  const errors = [];
  const profilesDir = path.join(repoRoot, 'data', 'curated', 'industry-profiles');
  const entries = (await fs.readdir(profilesDir)).filter((f) => f.endsWith('.json')).sort();

  const validSlugs = new Set();

  for (const file of entries) {
    const fullPath = path.join(profilesDir, file);
    const expectedSlug = file.replace(/\.json$/, '');
    try {
      const json = await readJson(fullPath);
      const parsed = IndustryProfileSchema.parse(json);
      if (parsed.slug !== expectedSlug) {
        errors.push(`${file}: slug "${parsed.slug}" does not match filename "${expectedSlug}"`);
      } else {
        validSlugs.add(parsed.slug);
      }
    } catch (err) {
      errors.push(`${file}: ${err.message}`);
    }
  }

  for (const baseSlug of BASE_INDUSTRY_SLUGS) {
    if (!validSlugs.has(baseSlug)) {
      errors.push(`Missing required base industry profile: ${baseSlug}.json`);
    }
  }

  // Validate pending profiles inbox if present
  const pendingPath = path.join(repoRoot, 'data', 'inbox', 'pending-profiles.json');
  try {
    await fs.access(pendingPath);
    const pendingJson = await readJson(pendingPath);
    const parsedPending = PendingProfilesFileSchema.parse(pendingJson);
    const seen = new Set();
    for (const c of parsedPending.candidates) {
      if (seen.has(c.slug)) {
        errors.push(`pending-profiles.json: duplicate candidate slug "${c.slug}"`);
      }
      seen.add(c.slug);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      errors.push(`pending-profiles.json: ${err.message}`);
    }
  }

  // Validate .actor schemas consistency
  const actorJsonPath = path.join(repoRoot, '.actor', 'actor.json');
  const inputSchemaPath = path.join(repoRoot, '.actor', 'input_schema.json');
  const datasetSchemaPath = path.join(repoRoot, '.actor', 'dataset_schema.json');

  const actorJson = await readJson(actorJsonPath);
  const inputSchema = await readJson(inputSchemaPath);
  const datasetSchema = await readJson(datasetSchemaPath);

  if (actorJson.actorSpecification !== 1 || actorJson.name !== 'ai-seo-geo-auditor') {
    errors.push('.actor/actor.json: invalid actorSpecification or name');
  }
  if (inputSchema.schemaVersion !== 1) {
    errors.push('.actor/input_schema.json: schemaVersion must be 1');
  }
  const enumSlugs = inputSchema?.properties?.industryProfile?.enum ?? [];
  for (const slug of enumSlugs) {
    if (!validSlugs.has(slug)) {
      errors.push(`.actor/input_schema.json: enum slug "${slug}" missing from data/curated/industry-profiles/`);
    }
  }
  if (datasetSchema.actorSpecification !== 1 || !datasetSchema?.views?.overview) {
    errors.push('.actor/dataset_schema.json: missing actorSpecification=1 or views.overview');
  }

  return {
    ok: errors.length === 0,
    profileCount: validSlugs.size,
    profiles: [...validSlugs].sort(),
    errors,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  validateAllCurated()
    .then((result) => {
      if (!result.ok) {
        console.error('Curated validation FAILED:');
        for (const err of result.errors) {
          console.error(`  - ${err}`);
        }
        process.exit(1);
      }
      console.log(
        `PASS: Validated ${result.profileCount} industry profiles (${result.profiles.join(', ')}), inbox candidates, and .actor schemas.`,
      );
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
