// API usage records, budgets and price estimates. Pure: the DB-backed tracker is
// DbUsageTracker in @leadgen/db/repo/usage; MemoryUsageTracker below is for tests.

export const API_PROVIDERS = [
  'google_places',
  'brave',
  'gemini',
  'pagespeed',
  'claude_api',
  'claude_code',
  'gmail',
  'zoho',
  'google_calendar',
  'google_sheets',
  'slack',
] as const;
export type ApiProvider = (typeof API_PROVIDERS)[number];

export interface UsageRecord {
  provider: ApiProvider;
  endpoint: string;
  units: number;
  costUsd: number;
  campaignId?: string | null;
}

export interface UsageRecorder {
  record(r: UsageRecord): Promise<void>;
}

export interface BudgetGuard {
  /** Throws BudgetExceededError when `units` more would exceed a daily or monthly budget. */
  assertWithinBudget(provider: ApiProvider, endpoint: string, units?: number): Promise<void>;
}

export class BudgetExceededError extends Error {
  /** The budget key that was exceeded: `provider:endpoint` or `provider`. */
  readonly key: string;
  constructor(
    readonly provider: ApiProvider,
    readonly endpoint: string,
    readonly window: 'day' | 'month',
    key?: string,
  ) {
    super(`API budget exceeded for ${key ?? `${provider}:${endpoint}`} (${window})`);
    this.name = 'BudgetExceededError';
    this.key = key ?? `${provider}:${endpoint}`;
  }
}

export interface ProviderBudget {
  dailyUnits: number | null;
  monthlyUnits: number | null;
  monthlyUsd: number | null;
}

/** Keyed by `provider` or `provider:endpoint`. A key with no entry is unlimited. */
export type ApiBudgets = Record<string, ProviderBudget>;

const units = (dailyUnits: number | null, monthlyUnits: number | null): ProviderBudget => ({
  dailyUnits,
  monthlyUnits,
  monthlyUsd: null,
});

/**
 * Decision: conservative defaults meant to stay inside the free monthly limits. Confirm them
 * against Google's and Brave's current pricing pages (table in
 * docs/runbooks/google-cloud-setup.md). Everything not listed is unlimited.
 */
export const DEFAULT_API_BUDGETS: ApiBudgets = {
  // Enterprise SKU because of the phone and website fields.
  'google_places:details': units(40, 950),
  'google_places:reviews': units(40, 950),
  'google_places:searchText': units(200, 4800),
  'google_places:searchNearby': units(200, 4800),
  brave: units(60, 1800),
  gemini: units(20, 500),
  pagespeed: units(500, null),
  claude_api: { dailyUnits: null, monthlyUnits: null, monthlyUsd: 50 },
};

/** USD per unit (confirm on the pricing pages), and per million tokens for the Claude API. */
export const API_PRICING_USD = {
  perUnit: {
    'google_places:searchText': 0, // IDs only
    'google_places:searchNearby': 0.032,
    'google_places:details': 0.02,
    'google_places:reviews': 0.025,
    'brave:web': 0.005,
    'gemini:grounded': 0.035,
    'pagespeed:run': 0,
    claude_code: 0, // covered by the plan
  } as Record<string, number>,
  perMTok: {
    'claude-sonnet-5-5': { input: 2, output: 10 },
    'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  } as Record<string, { input: number; output: number }>,
};

/**
 * Estimated cost of a call. With `tokens` for a priced model, the token rates are used;
 * otherwise the `provider:endpoint` unit price, then the `provider` unit price, else 0.
 */
export function estimateCostUsd(
  provider: ApiProvider,
  endpoint: string,
  units: number,
  tokens?: { model: string; input: number; output: number },
): number {
  if (tokens) {
    const rate = API_PRICING_USD.perMTok[tokens.model];
    if (rate) return (tokens.input * rate.input + tokens.output * rate.output) / 1_000_000;
  }
  const price =
    API_PRICING_USD.perUnit[`${provider}:${endpoint}`] ?? API_PRICING_USD.perUnit[provider] ?? 0;
  return price * units;
}

/** The budget keys that apply to a call, most specific first. */
export function budgetKeys(provider: ApiProvider, endpoint: string): [string, string] {
  return [`${provider}:${endpoint}`, provider];
}

/**
 * Whether `units` more stay within budget `b`, given what was used in the current day and
 * month. Returns the exceeded window, or null. A cap is reached when used + units > cap; the
 * USD cap when the month's spend is already at or above it.
 */
export function exceededWindow(
  b: ProviderBudget,
  used: { dayUnits: number; monthUnits: number; monthUsd: number },
  units: number,
): 'day' | 'month' | null {
  if (b.dailyUnits != null && used.dayUnits + units > b.dailyUnits) return 'day';
  if (b.monthlyUnits != null && used.monthUnits + units > b.monthlyUnits) return 'month';
  if (b.monthlyUsd != null && used.monthUsd >= b.monthlyUsd) return 'month';
  return null;
}

/** In-memory tracker for tests. Days and months are UTC calendar periods of `now()`. */
export class MemoryUsageTracker implements UsageRecorder, BudgetGuard {
  readonly records: (UsageRecord & { at: Date })[] = [];

  constructor(
    public budgets: ApiBudgets = DEFAULT_API_BUDGETS,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async record(r: UsageRecord): Promise<void> {
    this.records.push({ ...r, at: this.now() });
  }

  async assertWithinBudget(provider: ApiProvider, endpoint: string, units = 1): Promise<void> {
    const now = this.now();
    const day = now.toISOString().slice(0, 10);
    const month = day.slice(0, 7);
    for (const key of budgetKeys(provider, endpoint)) {
      const b = this.budgets[key];
      if (!b) continue;
      const matching = this.records.filter(
        (r) => r.provider === provider && (key === provider || r.endpoint === endpoint),
      );
      const inMonth = matching.filter((r) => r.at.toISOString().slice(0, 7) === month);
      const inDay = inMonth.filter((r) => r.at.toISOString().slice(0, 10) === day);
      const sum = (rs: UsageRecord[], f: (r: UsageRecord) => number) =>
        rs.reduce((s, r) => s + f(r), 0);
      const window = exceededWindow(
        b,
        {
          dayUnits: sum(inDay, (r) => r.units),
          monthUnits: sum(inMonth, (r) => r.units),
          monthUsd: sum(inMonth, (r) => r.costUsd),
        },
        units,
      );
      if (window) throw new BudgetExceededError(provider, endpoint, window, key);
    }
  }

  /** Records for one `provider` (and optionally one endpoint), for assertions. */
  calls(provider: ApiProvider, endpoint?: string): (UsageRecord & { at: Date })[] {
    return this.records.filter(
      (r) => r.provider === provider && (endpoint === undefined || r.endpoint === endpoint),
    );
  }
}
