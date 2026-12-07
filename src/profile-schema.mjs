import { z } from 'zod';

export const AI_CRAWLER_BOTS = [
  'GPTBot',
  'OAI-SearchBot',
  'ClaudeBot',
  'PerplexityBot',
  'Google-Extended',
  'Bytespider',
];

export const BASE_INDUSTRY_SLUGS = [
  'b2b-saas',
  'ecommerce-store',
  'developer-docs',
  'ai-tool-directory',
  'content-blog',
  'api-platform',
];

export const ALLOWED_GROK_WRITE_PREFIXES = [
  'data/curated/',
  'data/inbox/',
  'data/snapshots/',
];

export const FORBIDDEN_PATTERNS = [
  {
    name: 'html-executable-tag',
    regex: /<\s*\/?\s*(script|iframe|object|embed|svg|style|img|link|meta|form)\b/i,
    message: 'HTML or executable tag injection is strictly forbidden in curated data.',
  },
  {
    name: 'js-uri-scheme',
    regex: /\b(javascript|vbscript)\s*:/i,
    message: 'Executable URI schemes (javascript:, vbscript:) are strictly forbidden.',
  },
  {
    name: 'data-html-uri',
    regex: /\bdata\s*:\s*text\/html/i,
    message: 'data:text/html payloads are strictly forbidden.',
  },
  {
    name: 'inline-event-handler',
    regex: /\bon(error|load|click|mouseover|mouseenter|focus|blur|submit|change|input|keydown)\s*=/i,
    message: 'Inline DOM event handlers are strictly forbidden.',
  },
  {
    name: 'dynamic-code-exec',
    regex: /\b(eval|new\s+Function|Function|setTimeout|setInterval)\s*\(/i,
    message: 'Dynamic JavaScript execution primitives are strictly forbidden.',
  },
  {
    name: 'todo-placeholder',
    regex: /\b(TODO|FIXME|TBD|XXX|PLACEHOLDER)\b/i,
    message: 'Unfinished TODO/TBD/PLACEHOLDER markers are not allowed in curated profiles.',
  },
  {
    name: 'lorem-ipsum',
    regex: /\blorem\s+ipsum\b/i,
    message: 'Lorem ipsum placeholder text is not allowed.',
  },
  {
    name: 'mustache-template-token',
    regex: /\{\{\s*[a-zA-Z0-9_.-]+\s*\}\}/,
    message: 'Unresolved template placeholders ({{...}}) are not allowed.',
  },
];

/**
 * Inspects a string for forbidden injection or placeholder patterns.
 * Returns the first matched rule or null if safe.
 */
export function findForbiddenPattern(value) {
  if (typeof value !== 'string') return null;
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.regex.test(value)) {
      return rule;
    }
  }
  return null;
}

export function safeString(min = 2, max = 600) {
  return z
    .string()
    .trim()
    .min(min)
    .max(max)
    .superRefine((val, ctx) => {
      const hit = findForbiddenPattern(val);
      if (hit) {
        ctx.addIssue({
          code: 'custom',
          message: `[${hit.name}] ${hit.message}`,
        });
      }
    });
}

const slugSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase kebab-case.');

const recommendedSchemaEntry = z.object({
  type: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[A-Z][A-Za-z0-9]+$/, 'Schema.org type must be PascalCase.'),
  priority: z.enum(['required', 'recommended', 'bonus']),
  requiredProperties: z.array(safeString(2, 64)).min(1).max(12),
  recommendedProperties: z.array(safeString(2, 64)).min(1).max(16),
  rationale: safeString(15, 400),
});

const botRecommendationEnum = z.enum(['allow', 'allow-with-attribution', 'optional', 'monitor']);

const remediationPlaybookSchema = z.object({
  id: slugSchema,
  issueKey: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[a-z0-9_.-]+$/),
  severity: z.enum(['critical', 'warning', 'info']),
  headline: safeString(8, 160),
  businessImpact: safeString(15, 400),
  fixSteps: z.array(safeString(10, 260)).min(2).max(6),
  snippetHint: safeString(10, 400),
});

export const IndustryProfileSchema = z
  .object({
    schemaVersion: z.literal(1),
    slug: slugSchema,
    name: safeString(3, 80),
    category: safeString(3, 64),
    description: safeString(25, 450),
    weights: z.object({
      geo: z.number().min(0.15).max(0.6),
      structuredData: z.number().min(0.15).max(0.5),
      technicalSeo: z.number().min(0.15).max(0.5),
    }),
    recommendedSchemas: z.array(recommendedSchemaEntry).min(2).max(8),
    aiCrawlerPolicy: z.object({
      summary: safeString(20, 400),
      llmsTxtGuidance: safeString(20, 450),
      bots: z.object({
        GPTBot: botRecommendationEnum,
        'OAI-SearchBot': botRecommendationEnum,
        ClaudeBot: botRecommendationEnum,
        PerplexityBot: botRecommendationEnum,
        'Google-Extended': botRecommendationEnum,
        Bytespider: botRecommendationEnum,
      }),
    }),
    remediationPlaybooks: z.array(remediationPlaybookSchema).min(3).max(10),
    benchmarks: z.object({
      targetOverallScore: z.number().int().min(60).max(98),
      targetGeoScore: z.number().int().min(60).max(98),
      idealWordCountRange: z.tuple([z.number().int().min(80), z.number().int().max(12000)]),
      minDirectAnswerParagraphs: z.number().int().min(1).max(20),
    }),
    updatedAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'updatedAt must use YYYY-MM-DD format.'),
  })
  .superRefine((data, ctx) => {
    const sum = Number(
      (data.weights.geo + data.weights.structuredData + data.weights.technicalSeo).toFixed(4),
    );
    if (Math.abs(sum - 1) > 0.001) {
      ctx.addIssue({
        code: 'custom',
        path: ['weights'],
        message: `Dimension weights must sum to 1.0 (got ${sum}).`,
      });
    }
    if (data.benchmarks.idealWordCountRange[0] >= data.benchmarks.idealWordCountRange[1]) {
      ctx.addIssue({
        code: 'custom',
        path: ['benchmarks', 'idealWordCountRange'],
        message: 'idealWordCountRange[0] must be strictly less than idealWordCountRange[1].',
      });
    }
  });

export const PendingProfileCandidateSchema = z.object({
  slug: slugSchema,
  name: safeString(3, 80),
  category: safeString(3, 64),
  buyerPersona: safeString(10, 180),
  monetizationIntent: z.enum(['high', 'very-high']),
  priorityRank: z.number().int().min(1).max(100),
  suggestedSchemas: z.array(z.string().regex(/^[A-Z][A-Za-z0-9]+$/)).min(2).max(6),
  keyAuditFocus: z.array(safeString(8, 180)).min(2).max(5),
  status: z.enum(['pending', 'in-review', 'published']),
});

export const PendingProfilesFileSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  description: safeString(15, 300),
  candidates: z.array(PendingProfileCandidateSchema).min(15),
});
