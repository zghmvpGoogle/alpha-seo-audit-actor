import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PendingProfilesFileSchema } from '../src/profile-schema.mjs';
import { assertGrokWritePath, REPO_ROOT } from './check-grok-boundary.mjs';

const CANDIDATE_VERTICALS = [
  {
    slug: 'shopify-dtc',
    name: 'Shopify DTC Storefront',
    category: 'E-commerce & DTC',
    buyerPersona: 'DTC growth leads and Shopify Plus SEO agencies',
    monetizationIntent: 'very-high',
    priorityRank: 1,
    suggestedSchemas: ['Product', 'Offer', 'BreadcrumbList', 'Organization'],
    keyAuditFocus: [
      'Variant SKU pricing parity between HTML and JSON-LD Offer',
      'Collection pagination canonicalization and filter crawl traps',
      'AI shopping assistant discovery via /llms.txt collection summaries',
    ],
    status: 'pending',
  },
  {
    slug: 'nextjs-saas-landing',
    name: 'Next.js SaaS Marketing Site',
    category: 'Software & Cloud',
    buyerPersona: 'Startup founders and PLG engineering teams',
    monetizationIntent: 'very-high',
    priorityRank: 2,
    suggestedSchemas: ['SoftwareApplication', 'Organization', 'FAQPage', 'WebSite'],
    keyAuditFocus: [
      'SSR/SSG HTML text-to-script signal ratio for Cheerio and LLM crawlers',
      'Pricing and comparison table direct-answer citability',
      'OpenGraph dynamic card completeness across landing routes',
    ],
    status: 'pending',
  },
  {
    slug: 'b2b-fintech-platform',
    name: 'B2B FinTech & Payments Platform',
    category: 'Financial Technology',
    buyerPersona: 'FinTech marketing VPs and compliance-aware growth teams',
    monetizationIntent: 'very-high',
    priorityRank: 3,
    suggestedSchemas: ['FinancialProduct', 'Organization', 'SoftwareApplication', 'FAQPage'],
    keyAuditFocus: [
      'Regulatory trust signals, transparent fee structures, and authoritativeness',
      'API and webhook documentation discoverability in /llms.txt',
      'Strict canonical and social preview hygiene across regional locales',
    ],
    status: 'pending',
  },
  {
    slug: 'cybersecurity-vendor',
    name: 'Enterprise Cybersecurity Vendor',
    category: 'Security & Compliance',
    buyerPersona: 'Product marketing teams at SOC2/Zero-Trust SaaS vendors',
    monetizationIntent: 'very-high',
    priorityRank: 4,
    suggestedSchemas: ['SoftwareApplication', 'Organization', 'TechArticle', 'FAQPage'],
    keyAuditFocus: [
      'WAF and robots.txt false-positive blocking of OAI-SearchBot and PerplexityBot',
      'Threat research report attribution and Article/TechArticle schema freshness',
      'Trust center and compliance certification citability',
    ],
    status: 'pending',
  },
  {
    slug: 'local-medical-clinic',
    name: 'Medical & Dental Clinic',
    category: 'Healthcare & Local Services',
    buyerPersona: 'Healthcare marketing agencies and multi-location clinics',
    monetizationIntent: 'very-high',
    priorityRank: 5,
    suggestedSchemas: ['MedicalClinic', 'Physician', 'FAQPage', 'LocalBusiness'],
    keyAuditFocus: [
      'Accurate clinic NAP, hours, specialty, and practitioner credentials in JSON-LD',
      'Plain-language treatment Q&A structured for safe AI health citations',
      'Mobile viewport, canonical, and accessible image alt coverage',
    ],
    status: 'pending',
  },
  {
    slug: 'legal-services-firm',
    name: 'Law Firm & Legal Practice',
    category: 'Professional Services',
    buyerPersona: 'Legal SEO consultants and managing partners',
    monetizationIntent: 'very-high',
    priorityRank: 6,
    suggestedSchemas: ['LegalService', 'Attorney', 'FAQPage', 'Organization'],
    keyAuditFocus: [
      'Jurisdiction and practice-area entity clarity for local AI referrals',
      'Attorney bio provenance and case-result disclaimer structure',
      'Direct-answer legal FAQ blocks with crisp heading hierarchy',
    ],
    status: 'pending',
  },
  {
    slug: 'real-estate-marketplace',
    name: 'Real Estate & PropTech Portal',
    category: 'Real Estate',
    buyerPersona: 'PropTech SEO directors and brokerage networks',
    monetizationIntent: 'very-high',
    priorityRank: 7,
    suggestedSchemas: ['RealEstateListing', 'Offer', 'BreadcrumbList', 'Organization'],
    keyAuditFocus: [
      'Listing freshness, price currency, and geo coordinates in structured data',
      'Neighborhood guide citability and /llms.txt market summary index',
      'Canonical discipline across map-filtered search URLs',
    ],
    status: 'pending',
  },
  {
    slug: 'online-education-course',
    name: 'Online Course & EdTech Platform',
    category: 'Education & Training',
    buyerPersona: 'Course creators, bootcamps, and EdTech growth leads',
    monetizationIntent: 'high',
    priorityRank: 8,
    suggestedSchemas: ['Course', 'CourseInstance', 'FAQPage', 'Organization'],
    keyAuditFocus: [
      'Syllabus structure, tuition offers, and instructor credentials in Course JSON-LD',
      'Clear learning-outcome summaries for AI career-advice citations',
      'Video/curriculum page meta descriptions and social share previews',
    ],
    status: 'pending',
  },
  {
    slug: 'cloud-devops-platform',
    name: 'Cloud & DevOps Infrastructure',
    category: 'Cloud & Infrastructure',
    buyerPersona: 'DevRel engineers and cloud infrastructure marketers',
    monetizationIntent: 'very-high',
    priorityRank: 9,
    suggestedSchemas: ['SoftwareApplication', 'APIReference', 'TechArticle', 'Organization'],
    keyAuditFocus: [
      'Dual /llms.txt + /llms-full.txt coverage for Terraform, CLI, and Kubernetes docs',
      'Pricing per vCPU/GB direct-answer clarity for cloud cost comparison prompts',
      'Unblocked AI coding crawlers across public docs and status pages',
    ],
    status: 'pending',
  },
  {
    slug: 'ai-agent-marketplace',
    name: 'AI Agent & MCP Server Marketplace',
    category: 'AI Ecosystem',
    buyerPersona: 'AI platform builders and MCP directory operators',
    monetizationIntent: 'very-high',
    priorityRank: 10,
    suggestedSchemas: ['SoftwareApplication', 'ItemList', 'APIReference', 'FAQPage'],
    keyAuditFocus: [
      'Machine-readable MCP/tool capability catalog in /llms.txt',
      'Structured pricing, rate limit, and authentication specs per agent listing',
      'Zero malformed JSON-LD across dynamic user-submitted tool pages',
    ],
    status: 'pending',
  },
  {
    slug: 'crypto-web3-docs',
    name: 'Web3 Protocol & DeFi Docs',
    category: 'Web3 & Blockchain',
    buyerPersona: 'Protocol DevRel teams and smart-contract foundations',
    monetizationIntent: 'high',
    priorityRank: 11,
    suggestedSchemas: ['TechArticle', 'SoftwareSourceCode', 'APIReference', 'Organization'],
    keyAuditFocus: [
      'Canonical contract address and audit-report verification links in /llms.txt',
      'Strict heading outline across SDK, ABI, and governance references',
      'Date-modified freshness signals to prevent stale RPC endpoint citations',
    ],
    status: 'pending',
  },
  {
    slug: 'open-source-project-hub',
    name: 'Open Source Project & Maintainer Hub',
    category: 'Developer Tools',
    buyerPersona: 'Open-core founders and OSS DevRel teams',
    monetizationIntent: 'high',
    priorityRank: 12,
    suggestedSchemas: ['SoftwareSourceCode', 'SoftwareApplication', 'TechArticle', 'FAQPage'],
    keyAuditFocus: [
      'Clean comparison tables vs proprietary alternatives for LLM recommendations',
      'Automated /llms.txt and /llms-full.txt generated from release docs',
      'Repository, license, and quickstart install command visibility',
    ],
    status: 'pending',
  },
  {
    slug: 'enterprise-data-warehouse',
    name: 'Enterprise Data & Analytics Platform',
    category: 'Data Infrastructure',
    buyerPersona: 'Enterprise SaaS SEO teams and analytics vendors',
    monetizationIntent: 'very-high',
    priorityRank: 13,
    suggestedSchemas: ['SoftwareApplication', 'Dataset', 'TechArticle', 'Organization'],
    keyAuditFocus: [
      'Architecture benchmark tables and SQL connector matrices in static HTML',
      'High-signal technical whitepaper summaries for executive AI queries',
      'Clean canonical and OpenGraph hierarchy across solutions pages',
    ],
    status: 'pending',
  },
  {
    slug: 'travel-hospitality-booking',
    name: 'Travel, Hotel & Booking Platform',
    category: 'Travel & Hospitality',
    buyerPersona: 'Hospitality digital directors and OTA SEO teams',
    monetizationIntent: 'high',
    priorityRank: 14,
    suggestedSchemas: ['Hotel', 'Offer', 'BreadcrumbList', 'FAQPage'],
    keyAuditFocus: [
      'Amenity, location, check-in policy, and seasonal offer schema completeness',
      'Curated destination guides structured for AI trip-planning itineraries',
      'High-resolution photo alt coverage and fast mobile viewport compliance',
    ],
    status: 'pending',
  },
  {
    slug: 'indie-mobile-app',
    name: 'Mobile App Marketing & ASO Hub',
    category: 'Consumer & Mobile Apps',
    buyerPersona: 'Indie app founders and mobile growth studios',
    monetizationIntent: 'high',
    priorityRank: 15,
    suggestedSchemas: ['MobileApplication', 'Offer', 'FAQPage', 'Organization'],
    keyAuditFocus: [
      'iOS/Android operatingSystem, app store ratings, and subscription pricing JSON-LD',
      'Use-case comparison copy targeting conversational app-discovery queries',
      'Social share cards and clean mobile-first responsive landing markup',
    ],
    status: 'pending',
  },
  {
    slug: 'b2b-agency-consultancy',
    name: 'B2B SEO & Digital Agency',
    category: 'Agencies & Consulting',
    buyerPersona: 'Agency principals packaging recurring AI-SEO audits for clients',
    monetizationIntent: 'very-high',
    priorityRank: 16,
    suggestedSchemas: ['ProfessionalService', 'Organization', 'FAQPage', 'Review'],
    keyAuditFocus: [
      'Case study outcome metrics formatted as citable factual paragraphs',
      'Service tier deliverables and geographic/vertical specialization in /llms.txt',
      'Authoritative team/founder entity linking via sameAs and Organization schema',
    ],
    status: 'pending',
  },
];

export async function prepareGrokProfiles(repoRoot = REPO_ROOT) {
  const outputPath = assertGrokWritePath('data/inbox/pending-profiles.json', repoRoot);
  const payload = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString().slice(0, 10),
    description:
      'High-willingness-to-pay niche vertical industry profile candidates queued for Grok curation into data/curated/industry-profiles/.',
    candidates: CANDIDATE_VERTICALS,
  };

  const validated = PendingProfilesFileSchema.parse(payload);
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(validated, null, 2)}\n`, 'utf8');
  return { outputPath, count: validated.candidates.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prepareGrokProfiles()
    .then(({ outputPath, count }) => {
      console.log(`Prepared ${count} high-intent vertical profile candidates at ${outputPath}`);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
