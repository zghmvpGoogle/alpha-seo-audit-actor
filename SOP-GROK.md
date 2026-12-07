# SOP-GROK: Vertical Industry Profile Curation Pipeline

This repository uses a strict **fill-in-the-blank curation boundary** so Grok (or any scheduled data-curation assistant) can expand vertical industry AI-SEO & GEO profiles safely without ever modifying Actor runtime code, schemas, CI, or dependencies.

## 1. Hard Write-Boundary Rules

Grok curation operations may **ONLY** write inside these three directories:

- `data/curated/` — Published, Zod-validated vertical industry profiles (`data/curated/industry-profiles/<slug>.json`)
- `data/inbox/` — Candidate queues (`pending-profiles.json`), batch request briefs (`grok-batch-request.json`), and incoming Grok drafts (`grok-batch-response.json`)
- `data/snapshots/` — Timestamped backup snapshots automatically created before publishing new curated profiles

All other directories (`src/`, `.actor/`, `scripts/`, `tests/`, `.github/`, `Dockerfile`, `package.json`) are **read-only** for Grok workflows and enforced by `pnpm run check:grok-boundary`.

## 2. Content Safety & Anti-Injection Guardrails

Every string field in curated profiles is validated by `IndustryProfileSchema` (`src/profile-schema.mjs`):

- **Zero executable HTML/JS**: Rejects `<script>`, `<iframe>`, `<svg>`, `<img ...>`, `javascript:`, `data:text/html`, inline `on*=` handlers, and `eval(` / `new Function(`.
- **Zero placeholders**: Rejects `TODO`, `FIXME`, `TBD`, `PLACEHOLDER`, `lorem ipsum`, and unresolved `{{mustache}}` tokens.
- **Mathematical integrity**: `weights.geo + weights.structuredData + weights.technicalSeo` must equal `1.0` (±0.001), and `idealWordCountRange[0] < idealWordCountRange[1]`.
- **Complete AI crawler matrix**: Must include explicit recommendations for all 6 tracked crawlers (`GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, `Bytespider`).

## 3. Standard Curation Workflow

1. **Refresh the candidate queue** (16+ high-intent verticals):
   ```bash
   pnpm run grok:prepare-profiles
   ```
   Generates `data/inbox/pending-profiles.json`.

2. **Initialize a fill-in-the-blank batch brief** for Grok:
   ```bash
   pnpm run grok:batch-init -- --count=5
   ```
   Produces `data/inbox/grok-batch-request.json` containing the top 5 pending verticals and exact contract constraints.

3. **Run Grok curation** using `data/inbox/grok-batch-request.json` and save the structured JSON output to `data/inbox/grok-batch-response.json`.

4. **Publish with automatic snapshot + Zod verification**:
   ```bash
   pnpm run grok:publish -- --input=data/inbox/grok-batch-response.json
   ```

5. **Run mandatory CI guardrails before opening a PR**:
   ```bash
   pnpm run validate
   pnpm run check:grok-boundary
   pnpm test
   ```
   For Grok-only PRs, also verify the branch diff stays strictly within `data/`:
   ```bash
   node scripts/check-grok-boundary.mjs --check-git
   ```
