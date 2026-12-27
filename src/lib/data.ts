import rawFunding from '../data/funding.json';
import entrackrGapRaw from '../data/entrackr-gap.json';

// ---------------------------------------------------------------------------
// Raw types (shape of src/data/funding.json produced by scripts/fetch-notion.mjs)
// ---------------------------------------------------------------------------

interface RawDeal {
  id: string;
  company: string;
  companyUrl: string;
  amountM: number | null;
  series: string;
  sector: string;
  hq: string;
  date: string;
  sourceUrl: string;
  weekId: string;
  week: string;
  weekNum: number;
  quarter: string;
  quarterNum: number;
  fy: string;
  fyStartYear: number;
}

interface RawWeek {
  id: string;
  label: string;
  rawTitle: string;
  weekNum: number;
  quarter: string;
  quarterNum: number;
  fy: string;
  fyStartYear: number;
  startDate: string;
  endDate: string;
  dealCount: number;
  totalAmountM: number;
  notionUrl: string;
}

interface RawCoverage {
  totalWeekPages: number;
  activeWeeks: number;
  emptyWeekPages: number;
  emptyWeeks: { label: string; reason: string }[];
  missingWeekNumbers: { quarter: string; missing: number[] }[];
  gaps: { after: string; before: string; fromDate: string; toDate: string; gapDays: number; emptyWeeks: number }[];
  rowAudit: {
    notionRows: number;
    parsedDeals: number;
    ignoredBlankRows: number;
    duplicates: number;
    droppedRows: number;
    duplicateDetails?: { week: string; company: string; amountM: number | null; date: string }[];
    mismatches: { week: string; problem: string }[];
  };
}

interface RawMeta {
  title: string;
  sourceUrl: string;
  generatedAt: string;
  weekCount: number;
  dealCount: number;
  totalAmountM: number;
  dateStart: string;
  dateEnd: string;
  emptyWeekCount: number;
  emptyWeeks: string[];
  otherPages?: { id: string; title: string; url: string }[];
  coverage?: RawCoverage;
}

const RAW = rawFunding as unknown as { meta: RawMeta; weeks: RawWeek[]; deals: RawDeal[] };

// ---------------------------------------------------------------------------
// Normalization taxonomies
// ---------------------------------------------------------------------------

export const STAGE_ORDER = [
  'Angel / Grant',
  'Pre-Seed',
  'Seed',
  'Pre-Series A',
  'Series A',
  'Series B',
  'Series C',
  'Series D+',
  'Bridge / Growth',
  'Debt',
  'Undisclosed',
] as const;
export type StageGroup = (typeof STAGE_ORDER)[number];

export const STAGE_BUCKETS = [
  'Pre-Seed & Angel',
  'Seed',
  'Pre-Series A',
  'Series A',
  'Series B',
  'Series C+',
  'Other',
] as const;
export type StageBucket = (typeof STAGE_BUCKETS)[number];

export const MACRO_SECTORS = [
  'Fintech',
  'Enterprise & AI',
  'Consumer & D2C',
  'E-Commerce & Quick Commerce',
  'Health & Wellness',
  'Edtech',
  'Food & Agritech',
  'Climate, Energy & EV',
  'Mobility & Logistics',
  'Space & Defence',
  'Industrials & Hardware',
  'Media, Gaming & Entertainment',
  'Real Estate & Hospitality',
  'Other',
] as const;
export type MacroSector = (typeof MACRO_SECTORS)[number];

export function normalizeStage(raw: string): StageGroup {
  const s = raw.trim().toLowerCase();
  if (!s) return 'Undisclosed';
  if (/angel|grant/.test(s)) return 'Angel / Grant';
  if (/pre[\s-]*seed/.test(s)) return 'Pre-Seed';
  if (/pre[\s-]*series[\s-]*a/.test(s)) return 'Pre-Series A';
  if (/pre[\s-]*series[\s-]*b/.test(s)) return 'Series B';
  if (/pre[\s-]*series[\s-]*c/.test(s)) return 'Series C';
  if (/pre[\s-]*series[\s-]*d/.test(s)) return 'Series D+';
  if (/series[\s-]*a/.test(s)) return 'Series A';
  if (/series[\s-]*b/.test(s)) return 'Series B';
  if (/series[\s-]*c/.test(s)) return 'Series C';
  if (/series[\s-]*[d-h]/.test(s)) return 'Series D+';
  if (/seed/.test(s)) return 'Seed';
  if (/debt/.test(s)) return 'Debt';
  if (/bridge|extended|growth|pre[\s-]*ipo|strategic|secondary|acquisition|first institutional/.test(s)) {
    return 'Bridge / Growth';
  }
  return 'Bridge / Growth';
}

export function stageBucketOf(stage: StageGroup): StageBucket {
  switch (stage) {
    case 'Pre-Seed':
    case 'Angel / Grant':
      return 'Pre-Seed & Angel';
    case 'Seed':
      return 'Seed';
    case 'Pre-Series A':
      return 'Pre-Series A';
    case 'Series A':
      return 'Series A';
    case 'Series B':
      return 'Series B';
    case 'Series C':
    case 'Series D+':
    case 'Bridge / Growth':
      return 'Series C+';
    default:
      return 'Other';
  }
}

// Ordered, first-match-wins macro-sector classifier over the free-text sector.
const SECTOR_RULES: [MacroSector, RegExp][] = [
  [
    'Fintech',
    /fintech|fin-tech|financial|finance|payment|payments|lending|loan|insur|nbfc|bank|neobank|wealth|stock|broking|trading|crypto|credit|tax|accounting|treasury|remittance|capital market|asset-servicing|bill payment|upi|debt/,
  ],
  [
    'Space & Defence',
    /spacetech|space[\s-]tech|aerospace|drone|defen[cs]e|rocket|satellite|spacecraft|launch/,
  ],
  [
    'Climate, Energy & EV',
    /climate|clean[\s-]?tech|solar|renewable|energy|battery|charging|\bev\b|ev[\s\-/&]|electric (vehicle|mobility|taxi|bus|two|car|equipment)|sustainab|waste|recycl|circular|carbon|biofuel|water|environmental|fuel|recovery-tech|nanocarbon|green|used cooking oil|air pollution|metering|cooling|subscription-based ro/,
  ],
  [
    'E-Commerce & Quick Commerce',
    /e-?commerce|ecommerce|marketplace|quick commerce|quick-commerce|social commerce|retail tech|grocery|online factory|online marketplace|instant fashion|60 minute fashion|quick fashion|hyperlocal|rural commerce|rural distribution|content-commerce|video commerce/,
  ],
  [
    'Edtech',
    /edtech|education|educational|exam|study abroad|upskilling|learning|edutainment|student|school|college|university|tutoring|coaching|hobby|admissions|math-focused/,
  ],
  [
    'Media, Gaming & Entertainment',
    /gaming|game|esports|social|networking|media|ott|entertainment|streaming|music|audio|video|content|creator|influencer|adtech|advertising|publishing|news|webtoon|storytelling|astrolog|devotional|faith|spiritual|spritual|religious|community|membership|dating|fantasy|link in bio|experience tech|experential/,
  ],
  [
    'Real Estate & Hospitality',
    /proptech|prop tech|real estate|co-?working|co-?living|coliving|hostel|hospitality|hotel|resort|managed office|office space|student housing|rental|apartment|construction|interior|architecture|facility|space transformation|property|accommodation|backpacker|wedding|event|experiential|guest management|home services|home improvement|home resale|concierge|senior citizens/,
  ],
  [
    'Consumer & D2C',
    /d2c|direct.?to.?consumer|brand|fashion|apparel|clothing|footwear|sneaker|ethnic wear|kidswear|lingerie|activewear|athleisure|sportswear|skincare|skin care|beauty|personal care|personalcare|cosmetic|hair|grooming|jewell|jewelry|diamond|luxury watch|watch|eyewear|luggage|backpack|home decor|décor|decor|furniture|furnishing|home essentials|kitchenware|cookware|homeware|dinnerware|fragrance|perfume|toy|pet care|petcare|pet food|dog food|baby|babycare|kids|lifestyle|sports|gear|retail|supermarket|gourmet|gifting|consumer electronics|consumer tech|consumer appliance|consumer lighting|smartwatch|wearable|appliance|fmcg|laundry|salon|at-home|sneakers|jewellery|pickleball|sport|accessor|clothes|eyewear|wellness brand|nutrition brand|supplements brand|food brand|snack|beverage brand|coffee brand|tea brand|dairy brand|ice cream brand|chocolate brand|spice brand|protein brand|organic|home hygiene|home essentials|furniture|household|nail care|self care|self-care|shoe care|teen|vegan|gardening/,
  ],
  [
    'Health & Wellness',
    /health|biotech|pharma|medtech|med tech|medical|diagnostic|hospital|clinic|wellness|nutrition|fitness|ivf|fertility|cancer|dental|ayurved|mental|therapy|veterinary|longevity|feminine|women.?s wellness|women health|sexual health|care giving|eldercare|elder care|agetech|paediatric|pediatric|oral|brain health|sleep science|dietary|supplement|nutraceutical|pharmacy|medicine|surgical|rehab|gym|yoga|physio|ortho|eye care|ophthal|maternity|hygiene|wellbeing|weight|ambulance|senior/,
  ],
  [
    'Food & Agritech',
    /agri|agriculture|dairy|aquaculture|seafood|food|beverage|coffee|tea\b|chai|qsr|restaurant|cloud kitchen|bakery|brewery|microbrewery|alcohol|beer|ice cream|popsicle|chocolate|snack|pickle|spice|sweet|curry|burger|pizza|sauce|breakfast|plant[\s-]based|natural sweetener|cold pressed oil|ready to cook|homemade|farm|harvest|crop|seafood|meat|poultry|milk|cheese|cafe|kitchen|bistro|fresh/,
  ],
  [
    'Mobility & Logistics',
    /logistics|mobility|fleet|ride[\s-]?hailing|ride[\s-]?hail|supply chain|warehous|transport|shipping|delivery|cold[\s-]?chain|parking|automotive|autotech|auto[\s-]|auto service|aftermarket|vehicle|\bcar\b|bus\b|airport|transit|intercity|leasing|tyre|tire|travel|tourism|visa|courier|telematics|two[\s-]?wheeler|used car|pre-owned|flying taxi|train|ticketing/,
  ],
  [
    'Enterprise & AI',
    /saas|\bai\b|ai-|artificial intelligence|genai|gen ai|agentic|llm|machine learning|analytics|data|cloud|cyber|security|devops|enterprise|software|automation|hr.?tech|hrtech|legal.?tech|legaltech|legal ai|recruit|hiring|job portal|workforce|employment|gig work|staffing|payroll|productivity|marketing|adtech|sales|infrastructure platform|api\b|\biot\b|aiot|deeptech|deep tech|quantum|privacy|compliance|voice|conversational|ar\/vr|extended reality|mixed reality|blockchain|web3|it services|it product|^it\b|engineering services|engineering and technology|digital marketing|post-production|developer|low-code|no-code|business intelligence|business automation|procurement|accounting|erp|crm|content creation|video generation|video ai|speech|email|messaging|telephony|cloud operations|market intelligence|asset performance|predictive|dispute resolution|id verification|trust and safety|networking|consulting|loyalty|reward|business process|employee engagement|gamified|customer support|revenue as a service|deployment platform|network as a service|product design|mobile browser|tech-driven|civic tech/,
  ],
  [
    'Industrials & Hardware',
    /manufactur|industrial|robotic|semiconductor|fabless|chip|hardware|electronics|electrical|chemical|nanotech|nanotechnology|nanocarbon|material|metal|steel|textile|fabric|machinery|machine|contract|engineering|equipment|component|motor|controller|packaging|factory|sensor|laser|optics|instrument|device|3d print|automation|smart lock|vacuum|vending/,
  ],
];

export function classifySector(raw: string): MacroSector {
  const s = raw.trim().toLowerCase();
  if (!s) return 'Other';
  for (const [macro, re] of SECTOR_RULES) {
    if (re.test(s)) return macro;
  }
  return 'Other';
}

const CITY_ALIASES: Record<string, string> = {
  bangalore: 'Bengaluru',
  bengaluru: 'Bengaluru',
  gurgaon: 'Gurugram',
  gurugram: 'Gurugram',
  'new delhi': 'Delhi NCR',
  delhi: 'Delhi NCR',
  'delhi-ncr': 'Delhi NCR',
  'delhi - ncr': 'Delhi NCR',
  'delhi ncr': 'Delhi NCR',
  hyderabad: 'Hyderabad',
  hyerabad: 'Hyderabad',
  bhubaneshwar: 'Bhubaneswar',
  bhubaneswar: 'Bhubaneswar',
  mangalore: 'Mangaluru',
  mangaluru: 'Mangaluru',
  belgaum: 'Belagavi',
  belagavi: 'Belagavi',
  nasik: 'Nashik',
  vijaywada: 'Vijayawada',
  mysore: 'Mysuru',
  'kollam, kerala': 'Kollam',
  ernakulam: 'Kochi',
  edappally: 'Kochi',
  kochi: 'Kochi',
  tiruppur: 'Tiruppur',
  'toy manufacturing': '',
  'pre-seed': '',
};

export function cleanCity(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!key) return '';
  if (key in CITY_ALIASES) return CITY_ALIASES[key];
  // Title-case unknown cities we haven't explicitly listed.
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

// ---------------------------------------------------------------------------
// Enriched dataset
// ---------------------------------------------------------------------------

export interface Deal extends RawDeal {
  ts: number;
  stage: StageGroup;
  stageBucket: StageBucket;
  sectorMacro: MacroSector;
  city: string; // cleaned city ('' when unknown)
  cityGroup: string; // one of the top hubs or "Other cities"
  searchKey: string;
  amountKnown: boolean;
}

export interface Week extends RawWeek {}

export const META: RawMeta = RAW.meta;

function parseDateUTC(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1));
}

/** Weeks that actually contain deals, ascending by start date. */
export const WEEKS: Week[] = [...RAW.weeks]
  .filter((w) => w.dealCount > 0)
  .sort(
    (a, b) =>
      a.fyStartYear - b.fyStartYear ||
      a.quarterNum - b.quarterNum ||
      a.weekNum - b.weekNum,
  );

const deals: Deal[] = RAW.deals.map((d) => {
  const stage = normalizeStage(d.series);
  return {
    ...d,
    ts: d.date ? parseDateUTC(d.date).getTime() : 0,
    stage,
    stageBucket: stageBucketOf(stage),
    sectorMacro: classifySector(d.sector),
    city: cleanCity(d.hq),
    cityGroup: 'Other cities',
    searchKey: d.company.toLowerCase(),
    amountKnown: d.amountM != null,
  };
});

// Top hubs by deal count (used for the HQ filter + hub chart).
const cityCounts = new Map<string, number>();
for (const d of deals) {
  if (!d.city) continue;
  cityCounts.set(d.city, (cityCounts.get(d.city) ?? 0) + 1);
}
export const TOP_CITIES: string[] = [...cityCounts.entries()]
  .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  .slice(0, 14)
  .map(([c]) => c);
const topCitySet = new Set(TOP_CITIES);
for (const d of deals) {
  d.cityGroup = topCitySet.has(d.city) ? d.city : 'Other cities';
}

export const DEALS: Deal[] = deals;

/**
 * Gaps in the public Notion source: consecutive deal-bearing weeks that are
 * more than 10 days apart (placeholder week pages with no table rows).
 */
export interface DataGap {
  afterLabel: string;
  beforeLabel: string;
  fromDate: string; // first day without reported deals
  toDate: string; // last day without reported deals
  gapDays: number;
  emptyWeeks: number;
}

export const DATA_GAPS: DataGap[] = (() => {
  // Prefer the coverage audit produced by the scraper.
  if (META.coverage?.gaps?.length) {
    return META.coverage.gaps.map((g) => ({
      afterLabel: g.after,
      beforeLabel: g.before,
      fromDate: g.fromDate,
      toDate: g.toDate,
      gapDays: g.gapDays,
      emptyWeeks: g.emptyWeeks,
    }));
  }
  const out: DataGap[] = [];
  for (let i = 1; i < WEEKS.length; i++) {
    const prev = WEEKS[i - 1];
    const next = WEEKS[i];
    const a = parseDateUTC(prev.endDate);
    const b = parseDateUTC(next.startDate);
    const gapDays = Math.round((b.getTime() - a.getTime()) / 86_400_000);
    if (gapDays > 10) {
      const from = new Date(a.getTime() + 86_400_000);
      const to = new Date(b.getTime() - 86_400_000);
      const iso = (d: Date) => d.toISOString().slice(0, 10);
      out.push({
        afterLabel: prev.label,
        beforeLabel: next.label,
        fromDate: iso(from),
        toDate: iso(to),
        gapDays,
        // All placeholder pages belong to the single large gap in this dataset;
        // fall back to a week estimate if the source ever has several gaps.
        emptyWeeks: out.length === 0 ? META.emptyWeekCount : Math.max(1, Math.round(gapDays / 7) - 1),
      });
    }
  }
  return out;
})();

export const CITY_OPTIONS = [...TOP_CITIES, 'Other cities'];
export const SECTOR_OPTIONS: string[] = [...MACRO_SECTORS];

// ---------------------------------------------------------------------------
// Period presets
// ---------------------------------------------------------------------------

export type PeriodGroup = 'Recent' | 'Fiscal year' | 'Quarter';

export interface PeriodPreset {
  id: string;
  label: string;
  group: PeriodGroup;
  weekIds: Set<string> | null; // null = all weeks
  priorWeekIds: Set<string> | null;
  priorLabel: string | null;
  startDate: string; // first Notion week start
  endDate: string; // last Notion week end
  windowStart: string; // calendar window implied by the preset (used for gap backfill)
  windowEnd: string;
}

function weekSet(weeks: Week[]): Set<string> {
  return new Set(weeks.map((w) => w.id));
}

function uniqueOrdered<T>(items: T[]): T[] {
  return [...new Set(items)];
}

function buildPeriods(): PeriodPreset[] {
  const presets: PeriodPreset[] = [];
  const allStart = WEEKS[0]?.startDate ?? '';
  const allEnd = WEEKS[WEEKS.length - 1]?.endDate ?? '';

  presets.push({
    id: 'all',
    label: 'All periods',
    group: 'Recent',
    weekIds: null,
    priorWeekIds: null,
    priorLabel: null,
    startDate: allStart,
    endDate: allEnd,
    windowStart: '2024-01-01',
    windowEnd: '2026-12-31',
  });

  for (const n of [4, 13, 26, 52]) {
    if (WEEKS.length < n) continue;
    const current = WEEKS.slice(-n);
    const priorAll = WEEKS.slice(0, WEEKS.length - n);
    const prior = priorAll.slice(-n);
    const hasFullPrior = prior.length === n;
    presets.push({
      id: `last${n}`,
      label: `Last ${n} weeks`,
      group: 'Recent',
      weekIds: weekSet(current),
      priorWeekIds: hasFullPrior ? weekSet(prior) : null,
      priorLabel: hasFullPrior ? `prior ${n} weeks` : null,
      startDate: current[0].startDate,
      endDate: current[current.length - 1].endDate,
      windowStart: current[0].startDate,
      windowEnd: current[current.length - 1].endDate,
    });
  }

  // Fiscal years (newest first).
  const fys = uniqueOrdered([...WEEKS].reverse().map((w) => w.fy));
  for (const fy of fys) {
    const current = WEEKS.filter((w) => w.fy === fy);
    const fyNum = Number(fy.replace('FY', ''));
    const prevFy = `FY${String(fyNum - 1).padStart(2, '0')}`;
    const prior = WEEKS.filter((w) => w.fy === prevFy);
    presets.push({
      id: `fy:${fy}`,
      label: fy,
      group: 'Fiscal year',
      weekIds: weekSet(current),
      priorWeekIds: prior.length ? weekSet(prior) : null,
      priorLabel: prior.length ? `FY${String(fyNum - 1).padStart(2, '0')}` : null,
      startDate: current[0].startDate,
      endDate: current[current.length - 1].endDate,
      windowStart: `${2000 + fyNum - 1}-04-01`,
      windowEnd: `${2000 + fyNum}-03-31`,
    });
  }

  // Quarters, chronological so we can find the prior one.
  const quartersChrono = uniqueOrdered(
    WEEKS.map((w) => `${w.fyStartYear}|${w.quarterNum}|${w.quarter}`),
  );
  for (let i = quartersChrono.length - 1; i >= 0; i--) {
    const [fyStartStr, qNumStr, qLabel] = quartersChrono[i].split('|');
    const qFyStart = Number(fyStartStr);
    const qNum = Number(qNumStr);
    const current = WEEKS.filter((w) => w.quarter === qLabel);
    const prevParts = i > 0 ? quartersChrono[i - 1].split('|') : null;
    const prevLabel = prevParts ? prevParts[2] : null;
    const prior = prevParts ? WEEKS.filter((w) => w.quarter === prevLabel) : [];
    // Indian fiscal quarters: Q1 Apr–Jun, Q2 Jul–Sep, Q3 Oct–Dec, Q4 Jan–Mar (+1 year).
    const qStartMonth = [4, 7, 10, 1][qNum - 1];
    const qStartYear = qNum === 4 ? qFyStart + 1 : qFyStart;
    const qEndMonth = [6, 9, 12, 3][qNum - 1];
    const qEndYear = qNum === 4 ? qFyStart + 1 : qFyStart;
    const lastDay = new Date(Date.UTC(qEndYear, qEndMonth, 0)).getUTCDate();
    presets.push({
      id: `q:${qLabel}`,
      label: qLabel,
      group: 'Quarter',
      weekIds: weekSet(current),
      priorWeekIds: prior.length ? weekSet(prior) : null,
      priorLabel: prior.length ? prevLabel : null,
      startDate: current[0].startDate,
      endDate: current[current.length - 1].endDate,
      windowStart: `${qStartYear}-${String(qStartMonth).padStart(2, '0')}-01`,
      windowEnd: `${qEndYear}-${String(qEndMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
    });
  }

  return presets;
}

export const PERIODS: PeriodPreset[] = buildPeriods();
export const DEFAULT_PERIOD_ID = 'all';

export function getPeriod(id: string): PeriodPreset {
  return PERIODS.find((p) => p.id === id) ?? PERIODS[0];
}

// ---------------------------------------------------------------------------
// Filtering
// ---------------------------------------------------------------------------

export interface Filters {
  periodId: string;
  stage: string; // 'all' | StageGroup
  sector: string; // 'all' | MacroSector
  city: string; // 'all' | city option
  search: string;
}

export const DEFAULT_FILTERS: Filters = {
  periodId: DEFAULT_PERIOD_ID,
  stage: 'all',
  sector: 'all',
  city: 'all',
  search: '',
};

export function applyFilters(
  deals: Deal[],
  filters: Filters,
  weekIds: Set<string> | null,
): Deal[] {
  const q = filters.search.trim().toLowerCase();
  return deals.filter((d) => {
    if (weekIds && !weekIds.has(d.weekId)) return false;
    if (filters.stage !== 'all' && d.stage !== filters.stage) return false;
    if (filters.sector !== 'all' && d.sectorMacro !== filters.sector) return false;
    if (filters.city !== 'all' && d.cityGroup !== filters.city) return false;
    if (q && !d.searchKey.includes(q)) return false;
    return true;
  });
}

export function activeFilterCount(f: Filters): number {
  let n = 0;
  if (f.periodId !== DEFAULT_PERIOD_ID) n++;
  if (f.stage !== 'all') n++;
  if (f.sector !== 'all') n++;
  if (f.city !== 'all') n++;
  if (f.search.trim()) n++;
  return n;
}

// ---------------------------------------------------------------------------
// Aggregations
// ---------------------------------------------------------------------------

export interface Summary {
  count: number;
  priced: number;
  totalM: number;
  companies: number;
  avgM: number | null;
  medianM: number | null;
  largest: Deal | null;
}

function median(sorted: number[]): number | null {
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function summarize(deals: Deal[]): Summary {
  let totalM = 0;
  let priced = 0;
  let largest: Deal | null = null;
  const amounts: number[] = [];
  const companies = new Set<string>();
  for (const d of deals) {
    companies.add(d.searchKey);
    if (d.amountM != null) {
      totalM += d.amountM;
      priced++;
      amounts.push(d.amountM);
      if (!largest || d.amountM > (largest.amountM ?? 0)) largest = d;
    }
  }
  amounts.sort((a, b) => a - b);
  return {
    count: deals.length,
    priced,
    totalM,
    companies: companies.size,
    avgM: priced ? totalM / priced : null,
    medianM: median(amounts),
    largest,
  };
}

export interface AggRow {
  key: string;
  label: string;
  value: number; // capital in $M
  deals: number;
  companies: number;
  avgM: number | null;
}

export function rankBy(
  deals: Deal[],
  keyFn: (d: Deal) => string,
  opts: { order?: string[]; topN?: number; foldLabel?: string } = {},
): AggRow[] {
  const map = new Map<string, { value: number; deals: number; priced: number; companies: Set<string> }>();
  for (const d of deals) {
    const key = keyFn(d);
    let row = map.get(key);
    if (!row) {
      row = { value: 0, deals: 0, priced: 0, companies: new Set() };
      map.set(key, row);
    }
    row.deals++;
    row.companies.add(d.searchKey);
    if (d.amountM != null) {
      row.value += d.amountM;
      row.priced++;
    }
  }
  let rows: AggRow[] = [...map.entries()].map(([key, r]) => ({
    key,
    label: key,
    value: r.value,
    deals: r.deals,
    companies: r.companies.size,
    avgM: r.priced ? r.value / r.priced : null,
  }));

  if (opts.order) {
    const idx = new Map(opts.order.map((k, i) => [k, i]));
    rows.sort((a, b) => (idx.get(a.key) ?? 999) - (idx.get(b.key) ?? 999));
  } else {
    rows.sort((a, b) => b.value - a.value || b.deals - a.deals || a.label.localeCompare(b.label));
  }

  if (opts.topN && rows.length > opts.topN) {
    const head = rows.slice(0, opts.topN);
    const tail = rows.slice(opts.topN);
    const foldLabel = opts.foldLabel ?? 'Other';
    const value = tail.reduce((s, r) => s + r.value, 0);
    const dealCount = tail.reduce((s, r) => s + r.deals, 0);
    const priced = tail.reduce((s, r) => s + (r.avgM != null ? r.deals : 0), 0);
    head.push({
      key: foldLabel,
      label: foldLabel,
      value,
      deals: dealCount,
      companies: tail.reduce((s, r) => s + r.companies, 0),
      avgM: priced ? value / priced : null,
    });
    rows = head;
  }
  return rows;
}

export interface TimeBucket {
  key: string;
  label: string; // full label for tables/tooltips
  axisLabel: string; // compact axis tick
  sub: string; // secondary context (date range, deal count)
  value: number; // capital $M
  deals: number;
  avgM: number | null;
  startDate: string; // chronological sort key (ISO date)
  external?: boolean; // true = Entrackr gap aggregate, not a Notion row
}

export type Granularity = 'week' | 'month' | 'quarter';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function weekRangeLabel(start: string, end: string): string {
  if (!start) return '';
  const s = parseDateUTC(start);
  const e = parseDateUTC(end || start);
  const sd = s.getUTCDate();
  const ed = e.getUTCDate();
  const sm = MONTHS_SHORT[s.getUTCMonth()];
  const em = MONTHS_SHORT[e.getUTCMonth()];
  if (s.getUTCFullYear() === e.getUTCFullYear() && s.getUTCMonth() === e.getUTCMonth()) {
    return sd === ed
      ? `${sd} ${sm} ${s.getUTCFullYear()}`
      : `${sd}–${ed} ${sm} ${s.getUTCFullYear()}`;
  }
  if (s.getUTCFullYear() === e.getUTCFullYear()) {
    return `${sd} ${sm} – ${ed} ${em} ${s.getUTCFullYear()}`;
  }
  return `${sd} ${sm} ${s.getUTCFullYear()} – ${ed} ${em} ${e.getUTCFullYear()}`;
}

export { weekRangeLabel };

export function bucketTime(
  deals: Deal[],
  granularity: Granularity,
  weekIds: Set<string> | null,
): TimeBucket[] {
  if (granularity === 'week') {
    const byWeek = new Map<string, { value: number; deals: number; priced: number }>();
    for (const d of deals) {
      let row = byWeek.get(d.weekId);
      if (!row) {
        row = { value: 0, deals: 0, priced: 0 };
        byWeek.set(d.weekId, row);
      }
      row.deals++;
      if (d.amountM != null) {
        row.value += d.amountM;
        row.priced++;
      }
    }
    const weeks = weekIds ? WEEKS.filter((w) => weekIds.has(w.id)) : WEEKS;
    return weeks.map((w) => {
      const row = byWeek.get(w.id) ?? { value: 0, deals: 0, priced: 0 };
      const start = parseDateUTC(w.startDate);
      return {
        key: w.id,
        label: w.label,
        axisLabel: `${start.getUTCDate()} ${MONTHS_SHORT[start.getUTCMonth()]} '${String(start.getUTCFullYear()).slice(2)}`,
        sub: `${weekRangeLabel(w.startDate, w.endDate)} · ${w.label}`,
        value: row.value,
        deals: row.deals,
        avgM: row.priced ? row.value / row.priced : null,
        startDate: w.startDate,
      };
    });
  }

  if (granularity === 'month') {
    const map = new Map<string, { value: number; deals: number; priced: number }>();
    for (const d of deals) {
      const key = d.date.slice(0, 7);
      let row = map.get(key);
      if (!row) {
        row = { value: 0, deals: 0, priced: 0 };
        map.set(key, row);
      }
      row.deals++;
      if (d.amountM != null) {
        row.value += d.amountM;
        row.priced++;
      }
    }
    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, row]) => {
        const [y, m] = key.split('-').map(Number);
        return {
          key,
          label: `${MONTHS_SHORT[m - 1]} ${y}`,
          axisLabel: `${MONTHS_SHORT[m - 1]} '${String(y).slice(2)}`,
          sub: `${row.deals} deals`,
          value: row.value,
          deals: row.deals,
          avgM: row.priced ? row.value / row.priced : null,
          startDate: `${key}-01`,
        };
      });
  }

  // quarter
  const map = new Map<string, { value: number; deals: number; priced: number; q: string; start: string; end: string }>();
  for (const d of deals) {
    const key = `${d.fyStartYear}|${d.quarterNum}`;
    let row = map.get(key);
    if (!row) {
      const ws = WEEKS.filter((w) => w.quarter === d.quarter);
      row = {
        value: 0,
        deals: 0,
        priced: 0,
        q: d.quarter,
        start: ws[0]?.startDate ?? '',
        end: ws[ws.length - 1]?.endDate ?? '',
      };
      map.set(key, row);
    }
    row.deals++;
    if (d.amountM != null) {
      row.value += d.amountM;
      row.priced++;
    }
  }
  return [...map.entries()]
    .sort((a, b) => {
      const [ya, qa] = a[0].split('|').map(Number);
      const [yb, qb] = b[0].split('|').map(Number);
      return ya - yb || qa - qb;
    })
    .map(([key, row]) => {
      const [qy, qq] = key.split('|').map(Number);
      const qMonth = [4, 7, 10, 1][qq - 1];
      const qYear = qq === 4 ? qy + 1 : qy;
      return {
        key,
        label: row.q,
        axisLabel: row.q,
        sub: row.start ? weekRangeLabel(row.start, row.end) : row.q,
        value: row.value,
        deals: row.deals,
        avgM: row.priced ? row.value / row.priced : null,
        startDate: `${qYear}-${String(qMonth).padStart(2, '0')}-01`,
      };
    });
}

/** Week-level rollup of a deal slice, ascending by week start. */
export interface WeekRollup {
  week: Week;
  capitalM: number;
  deals: number;
  priced: number;
  avgM: number | null;
}

export function rollupWeeks(deals: Deal[], weekIds: Set<string> | null): WeekRollup[] {
  const map = new Map<string, { value: number; deals: number; priced: number }>();
  for (const d of deals) {
    let row = map.get(d.weekId);
    if (!row) {
      row = { value: 0, deals: 0, priced: 0 };
      map.set(d.weekId, row);
    }
    row.deals++;
    if (d.amountM != null) {
      row.value += d.amountM;
      row.priced++;
    }
  }
  return WEEKS.filter((w) => !weekIds || weekIds.has(w.id))
    .map((w) => {
      const row = map.get(w.id) ?? { value: 0, deals: 0, priced: 0 };
      return {
        week: w,
        capitalM: row.value,
        deals: row.deals,
        priced: row.priced,
        avgM: row.priced ? row.value / row.priced : null,
      };
    })
    .filter((r) => r.deals > 0);
}

/** Distribution of deal sizes (priced deals only). */
export interface SizeBucket {
  label: string;
  min: number;
  max: number;
  deals: number;
  capitalM: number;
}

const SIZE_BINS: { label: string; min: number; max: number }[] = [
  { label: '<$1M', min: 0, max: 1 },
  { label: '$1-5M', min: 1, max: 5 },
  { label: '$5-10M', min: 5, max: 10 },
  { label: '$10-25M', min: 10, max: 25 },
  { label: '$25-50M', min: 25, max: 50 },
  { label: '$50-100M', min: 50, max: 100 },
  { label: '$100M+', min: 100, max: Infinity },
];

export function sizeDistribution(deals: Deal[]): SizeBucket[] {
  const rows = SIZE_BINS.map((b) => ({ ...b, deals: 0, capitalM: 0 }));
  for (const d of deals) {
    if (d.amountM == null) continue;
    const bin = rows.find((b) => d.amountM! >= b.min && d.amountM! < b.max);
    if (bin) {
      bin.deals++;
      bin.capitalM += d.amountM;
    }
  }
  return rows;
}

/** Quarter × macro-sector matrix for the heatmap. */
export interface HeatmapData {
  rows: string[];
  cols: string[];
  cells: { value: number; deals: number }[][]; // [row][col]
  max: number;
}

export function sectorQuarterMatrix(deals: Deal[], topN = 8): HeatmapData {
  const quartersChrono = uniqueOrdered(
    WEEKS.map((w) => `${w.fyStartYear}|${w.quarterNum}|${w.quarter}`),
  )
    .sort((a, b) => {
      const [ya, qa] = a.split('|').map(Number);
      const [yb, qb] = b.split('|').map(Number);
      return ya - yb || qa - qb;
    })
    .map((s) => s.split('|')[2]);

  const totals = new Map<string, number>();
  for (const d of deals) totals.set(d.sectorMacro, (totals.get(d.sectorMacro) ?? 0) + (d.amountM ?? 0));
  const rows = [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([s]) => s);

  const rowIdx = new Map(rows.map((r, i) => [r, i]));
  const colIdx = new Map(quartersChrono.map((q, i) => [q, i]));
  const cells = rows.map(() => quartersChrono.map(() => ({ value: 0, deals: 0 })));
  let max = 0;
  for (const d of deals) {
    const ri = rowIdx.get(d.sectorMacro);
    const ci = colIdx.get(d.quarter);
    if (ri == null || ci == null) continue;
    cells[ri][ci].deals++;
    cells[ri][ci].value += d.amountM ?? 0;
  }
  for (const row of cells) for (const c of row) if (c.value > max) max = c.value;
  return { rows, cols: quartersChrono, cells, max };
}

/** Company-level rollup for the follow-on tracker. */
export interface CompanyRow {
  key: string;
  company: string;
  companyUrl: string;
  rounds: number;
  totalM: number;
  avgM: number | null;
  firstDate: string;
  lastDate: string;
  latestStage: string;
  latestAmountM: number | null;
  sectors: string;
  city: string;
  deals: Deal[];
}

export function companyRollup(deals: Deal[]): CompanyRow[] {
  const map = new Map<string, Deal[]>();
  for (const d of deals) {
    const arr = map.get(d.searchKey);
    if (arr) arr.push(d);
    else map.set(d.searchKey, [d]);
  }
  const rows: CompanyRow[] = [];
  for (const [key, list] of map) {
    const sorted = [...list].sort((a, b) => (a.ts || 0) - (b.ts || 0) || a.weekNum - b.weekNum);
    const latest = sorted[sorted.length - 1];
    let totalM = 0;
    let priced = 0;
    for (const d of sorted) {
      if (d.amountM != null) {
        totalM += d.amountM;
        priced++;
      }
    }
    const sectors = uniqueOrdered(sorted.map((d) => d.sectorMacro)).join(', ');
    rows.push({
      key,
      company: latest.company,
      companyUrl: sorted.find((d) => d.companyUrl)?.companyUrl ?? '',
      rounds: sorted.length,
      totalM,
      avgM: priced ? totalM / priced : null,
      firstDate: sorted[0].date,
      lastDate: latest.date,
      latestStage: latest.stage,
      latestAmountM: latest.amountM,
      sectors,
      city: latest.city,
      deals: sorted,
    });
  }
  rows.sort((a, b) => b.totalM - a.totalM || b.rounds - a.rounds || a.company.localeCompare(b.company));
  return rows;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export function trimZeros(s: string): string {
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/** Compact capital figure, e.g. $27.51B, $162.3M, $9.45M. */
export function fmtCapital(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v >= 1000) return `$${trimZeros((v / 1000).toFixed(v >= 10000 ? 1 : 2))}B`;
  if (v >= 100) return `$${trimZeros(v.toFixed(0))}M`;
  if (v >= 10) return `$${trimZeros(v.toFixed(1))}M`;
  return `$${trimZeros(v.toFixed(2))}M`;
}

/** Single deal amount: $20M, $13.25M, $1.2B; null → Undisclosed. */
export function fmtDealAmount(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return 'Undisclosed';
  if (v >= 1000) return `$${trimZeros((v / 1000).toFixed(2))}B`;
  return `$${trimZeros(v.toFixed(v >= 100 ? 1 : 2))}M`;
}

/** Axis tick label in $M units. */
export function fmtAxisM(v: number): string {
  if (v === 0) return '$0';
  if (v >= 1000) return `$${trimZeros((v / 1000).toFixed(1))}B`;
  return `$${trimZeros(v.toFixed(0))}M`;
}

export function fmtInt(n: number): string {
  return n.toLocaleString('en-US');
}

export function fmtPct(ratio: number, digits = 1): string {
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function fmtSignedPct(ratio: number, digits = 1): string {
  const pct = ratio * 100;
  const sign = pct > 0 ? '+' : pct < 0 ? '−' : '';
  return `${sign}${Math.abs(pct).toFixed(digits)}%`;
}

export function deltaRatio(cur: number | null, prior: number | null): number | null {
  if (cur == null || prior == null || prior === 0) return null;
  return (cur - prior) / prior;
}

export function fmtDate(iso: string): string {
  if (!iso) return '—';
  const d = parseDateUTC(iso);
  return `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function fmtDateShort(iso: string): string {
  if (!iso) return '—';
  const d = parseDateUTC(iso);
  return `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]}`;
}

export function fmtDateTime(isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function monthsBetween(a: string, b: string): number {
  if (!a || !b) return 0;
  const da = parseDateUTC(a);
  const db = parseDateUTC(b);
  return Math.max(
    0,
    (db.getUTCFullYear() - da.getUTCFullYear()) * 12 + (db.getUTCMonth() - da.getUTCMonth()),
  );
}

// ---------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------

function csvCell(value: string | number | null | undefined): string {
  if (value == null) return '';
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function dealsToCsv(deals: Deal[]): string {
  const header = [
    'Date',
    'Company',
    'Amount ($M)',
    'Stage',
    'Series (source)',
    'Sector',
    'Macro sector',
    'HQ',
    'Week',
    'Quarter',
    'FY',
    'Source URL',
    'Company URL',
  ];
  const lines = [header.join(',')];
  for (const d of deals) {
    lines.push(
      [
        d.date,
        d.company,
        d.amountM ?? '',
        d.stage,
        d.series,
        d.sector,
        d.sectorMacro,
        d.city,
        d.week,
        d.quarter,
        d.fy,
        d.sourceUrl,
        d.companyUrl,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return lines.join('\n');
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Stage / sector color slot helpers (fixed order — color follows the entity).
export function stageBucketColorVar(bucket: StageBucket): string {
  const i = STAGE_BUCKETS.indexOf(bucket);
  if (i < 0 || i >= 6) return 'var(--series-other)';
  return `var(--series-${i + 1})`;
}


// ---------------------------------------------------------------------------
// Entrackr gap backfill (aggregates only — see scripts/fetch-entrackr-gap.mjs)
// ---------------------------------------------------------------------------

interface RawGapMonth {
  month: string; // YYYY-MM
  label: string;
  totalM: number;
  deals: number;
  growthDeals: number | null;
  growthM: number | null;
  earlyDeals: number | null;
  earlyM: number | null;
  undisclosedDeals: number | null;
  derived: boolean;
  sourceUrl: string;
  sourceTitle: string;
  note: string | null;
  altSourceUrl?: string;
}

interface RawGapWeek {
  id: string;
  startDate: string;
  endDate: string;
  label: string;
  totalM: number;
  deals: number;
  sourceUrl: string;
  sourceTitle: string;
  publishedAt: string | null;
  dateNote: string | null;
}

interface RawEntrackrGap {
  meta: {
    source: string;
    sourceIndexUrl: string;
    fetchedAt: string;
    gapFrom: string;
    gapTo: string;
    granularity: string;
    monthsTotalM: number;
    monthsDeals: number;
    weeksTotalM: number;
    weeksDeals: number;
    weeklyEditions: number;
    missingWeeklyEditions: string[];
    note: string;
  };
  months: RawGapMonth[];
  weeks: RawGapWeek[];
}

const ENTRACKR = entrackrGapRaw as unknown as RawEntrackrGap;
export type GapMonth = RawGapMonth;
export type GapWeek = RawGapWeek;
export const GAP_MONTHS: GapMonth[] = ENTRACKR.months;
export const GAP_WEEKS: GapWeek[] = ENTRACKR.weeks;
export const GAP_META = ENTRACKR.meta;

function monthStart(month: string): string {
  return `${month}-01`;
}

function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Entrackr gap data is aggregate-only, so it only applies when no deal-level filter is active. */
export function gapCoverageApplies(filters: Filters): boolean {
  return (
    filters.stage === 'all' &&
    filters.sector === 'all' &&
    filters.city === 'all' &&
    !filters.search.trim()
  );
}

/** Entrackr months whose calendar month overlaps the preset's window. */
export function gapMonthsForPeriod(period: PeriodPreset): GapMonth[] {
  return GAP_MONTHS.filter(
    (m) => monthStart(m.month) <= period.windowEnd && monthEnd(m.month) >= period.windowStart,
  );
}

/** Entrackr weekly editions fully inside the preset's window. */
export function gapWeeksForPeriod(period: PeriodPreset): GapWeek[] {
  return GAP_WEEKS.filter(
    (w) => w.startDate >= period.windowStart && w.endDate <= period.windowEnd,
  );
}

/** Entrackr aggregates as chart buckets (marked external). */
export function externalTimeBuckets(gran: 'week' | 'month', period: PeriodPreset): TimeBucket[] {
  if (gran === 'month') {
    return gapMonthsForPeriod(period).map((m) => {
      const [y, mm] = m.month.split('-').map(Number);
      return {
        key: `entrackr:${m.month}`,
        label: m.label,
        axisLabel: `${MONTHS_SHORT[mm - 1]} '${String(y).slice(2)}`,
        sub: `Entrackr monthly report · ${fmtInt(m.deals)} deals${m.derived ? ' · derived from Q3 report' : ''}`,
        value: m.totalM,
        deals: m.deals,
        avgM: m.deals ? m.totalM / m.deals : null,
        startDate: monthStart(m.month),
        external: true,
      };
    });
  }
  return gapWeeksForPeriod(period).map((w) => {
    const d = parseDateUTC(w.startDate);
    return {
      key: w.id,
      label: w.label,
      axisLabel: `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]} '${String(d.getUTCFullYear()).slice(2)}`,
      sub: `Entrackr weekly report · ${fmtInt(w.deals)} deals`,
      value: w.totalM,
      deals: w.deals,
      avgM: w.deals ? w.totalM / w.deals : null,
      startDate: w.startDate,
      external: true,
    };
  });
}

/**
 * Capital series for the main chart. For week/month granularity, fills the
 * Notion gap with Entrackr aggregates (external: true) when no deal-level
 * dimension filter is active. External months replace any partial Notion month
 * (e.g. July 2026 only has the last days of W1 Q2 FY27 in Notion).
 */
export function capitalSeries(
  gran: Granularity,
  deals: Deal[],
  period: PeriodPreset,
  filters: Filters,
): TimeBucket[] {
  const base = bucketTime(deals, gran, period.weekIds);
  if (gran === 'quarter' || !gapCoverageApplies(filters)) return base;
  const ext = externalTimeBuckets(gran, period);
  if (!ext.length) return base;
  let kept = base;
  if (gran === 'month') {
    const covered = new Set(ext.map((b) => b.key.replace('entrackr:', '')));
    kept = base.filter((b) => !(b.key.length === 7 && covered.has(b.key)));
  }
  return [...kept, ...ext].sort(
    (a, b) =>
      a.startDate.localeCompare(b.startDate) ||
      Number(Boolean(a.external)) - Number(Boolean(b.external)),
  );
}
