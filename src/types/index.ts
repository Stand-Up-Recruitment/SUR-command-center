import type { PlanSettings } from '../lib/placementPlan';
import type { FeeLine } from '../lib/placementFees';

// ─── Airtable raw record shape ──────────────────────────────────────────────
export interface AirtableRecord<T> {
  id: string;
  createdTime: string;
  fields: T;
}

export interface AirtableResponse<T> {
  records: AirtableRecord<T>[];
  offset?: string;
}

// ─── Sales ────────────────────────────────────────────────────────────────────
export interface SalesKPIs {
  bookedCalls: number;
  prevBookedCalls: number;
  closedClients: number;
  prevClosedClients: number;
  callsToCloseRate: number;      // %
  prevCallsToCloseRate: number;
  leadToCloseRate: number;       // %
  prevLeadToCloseRate: number;
  openPipeline: number;          // total CRM records (current snapshot)
  newPipelineThisWeek: number;
  newPipelinePrevWeek: number;
  leadsThisWeek: number;
  leadsPrevWeek: number;
  hotPipeline: number;           // CRM records with TOB Status set (snapshot)
  tobSignedThisMonth: number;    // T.O.B.s signed, real calendar month-to-date
  tobSignedLastMonth: number;    // T.O.B.s signed, full previous calendar month
}

// ─── Recruiter ────────────────────────────────────────────────────────────────
export interface RecruiterStat {
  name: string;
  phoneInterviews: number;
  prevPhoneInterviews: number;
  internalInterviews: number;
  prevInternalInterviews: number;
  clientInterviews: number;
  prevClientInterviews: number;
  // Internal interviews missed. The Recruitment card overrides this with the JobAdder
  // "No Show-up" candidate status (JobAdderStageStat.noShows) once that webhook loads.
  noShows: number;
  prevNoShows: number;
  placements: number;
  prevPlacements: number;
  fallThroughRate: number;     // % of contracts signed this period later terminated (Status='End' + Cancellation Date)
  prevFallThroughRate: number;
  // Optional — merged in from the JobAdder webhook; absent until that hook's data has
  // loaded, or if the recruiter has no matching JobAdder owner.
  referenceChecks?: number;
  prevReferenceChecks?: number;
  candidatesPitched?: number;
  prevCandidatesPitched?: number;
  internalInterviewsBotBooked?: number;
  prevInternalInterviewsBotBooked?: number;
  // Rolling rates over the last 4 full calendar months — only used for the
  // "What it takes" line. 0 when the recruiter has no denominator in the window.
  rolling: RollingRates;
  // Placements per month, last 12 months oldest-first (current month last, partial);
  // null for months before the recruiter's first activity.
  monthlyPlacements: (number | null)[];
  // Career track: contracts signed in the last 3 months (fall-overs still count), and the
  // Sourcer tally from sourcedTally() in lib/recruitment.ts.
  placements3m: number;
  sourcedSubmissions: number;
  sourcedPlacements: number;
  // Sourcers only: screens and interviews booked for Placers today, this week and this month.
  sourcer?: Record<'day' | 'week' | 'month', { screened: number; booked: number }>;
}

export interface RollingRates {
  intToClient: number;       // client interviews ÷ internal interviews, 0–1
  clientToContract: number;  // placements ÷ client interviews, 0–1
  monthsOfData: number;      // full months in the window with interview data (0–4)
}

// ─── Voice Call Log (leads contacted + interviews booked by bot) ───────────────
export interface VoiceCallKPIs {
  // All counted per unique phone number, so retries and callbacks count once.
  teamLeads: number;       // numbers dialled, current period
  prevTeamLeads: number;   // numbers dialled, previous period
  teamAnswered: number;    // numbers that answered, current period
  prevTeamAnswered: number; // numbers that answered, previous period
  teamBooked: number;      // numbers booked into an internal interview, current period
  prevTeamBooked: number;  // numbers booked into an internal interview, previous period
}

// ─── JobAdder pipeline stages + Calendly bot bookings ──────────────────────────
// referenceChecks/candidatesPitched come from JobAdder; internalInterviewsBotBooked
// comes from Calendly (the bot books via Autocalls -> Calendly, not via a JobAdder
// field) — manually-booked is derived client-side as internalInterviews (existing
// Airtable total) minus this bot count, not tracked separately here.
export interface JobAdderStageStat {
  name: string;
  referenceChecks: number;
  prevReferenceChecks: number;
  candidatesPitched: number;
  prevCandidatesPitched: number;
  internalInterviewsBotBooked: number;
  prevInternalInterviewsBotBooked: number;
  // Candidates in the JobAdder "No Show-up" candidate status, credited to whoever last
  // updated the candidate, by when they did.
  noShows: number;
  prevNoShows: number;
}

export interface JobAdderStageKPIs {
  byRecruiter: JobAdderStageStat[];
}

// ─── Stage cohorts (n8n "Recruiter KPI - Stage Cohorts", from JobAdder status-change notes) ──
// Each application counts once per stage (its first arrival). Cohorts follow the applications that
// first reached a stage in the last 28 days to the next stage, so a rate can never pass 100%.
export interface Cohort { n: number; converted: number }

export interface StageCohortStat {
  internal: number; cv: number; client: number;
  prevInternal: number; prevCv: number; prevClient: number;
  cohorts: { internalToCv: Cohort; cvToClient: Cohort; clientToPlaced: Cohort };
}

export interface DeadJob { jobId: number; jobTitle: string; owner: string; daysOpen: number; daysSinceCv: number | null }

export interface StageCohortKPIs {
  generatedAt: string;
  cohortWindowDays: number;
  team: StageCohortStat;
  byRecruiter: (StageCohortStat & { name: string })[];
  deadJobs: DeadJob[];  // open 7+ days, no CV sent in the last 7 days
}

export interface RecruiterKPIs {
  phoneInterviews: number;
  prevPhoneInterviews: number;
  internalInterviews: number;
  prevInternalInterviews: number;
  clientInterviews: number;
  prevClientInterviews: number;
  noShows: number;             // see RecruiterStat.noShows
  prevNoShows: number;
  placements: number;
  prevPlacements: number;
  conversionRate: number;      // placements ÷ client interviews × 100
  prevConversionRate: number;
  inFlight: number;            // Client-Candidate Contracts at Sent or Follow Up right now (not signed yet)
  fallThroughRate: number;     // terminations within probation ÷ contracts signed, same period × 100
  prevFallThroughRate: number;
  activePipeline: number;      // total candidates in any stage (snapshot)
  rolling: RollingRates;       // team rolling 4-month rates
  months: string[];            // labels for monthlyPlacements, e.g. "Oct", oldest-first
  monthlyInternalInterviews: (number | null)[];  // team, aligned with months (current month partial); null before data starts
  byRecruiter: RecruiterStat[];
}

// ─── Job aging ──────────────────────────────────────────────────────────────
export interface JobAgingStat {
  name: string;
  totalOpenJobs: number;
  fresh: number;   // open ≤ 21 days
  ageing: number;  // open 22–35 days
  stale: number;   // open 36+ days
}

// Jobs opened / closed over the last 28 days, any status. JobAdder has no close date, so
// "closed" = now inactive with updatedAt in the window.
export interface JobFlow { opened: number; closed: number }

export interface JobAgingKPIs {
  totalOpenJobs: number;
  fresh: number;
  ageing: number;
  stale: number;
  // Active jobs with no owner — optional until the n8n workflow change is live.
  unassigned?: Omit<JobAgingStat, 'name'>;
  byRecruiter: JobAgingStat[];
  // Optional until the n8n workflow change is live.
  growth28?: { byOwner: (JobFlow & { name: string })[]; unassigned: JobFlow };
}

/** Days from company created to its first CV submitted (AU, apps still at Submit CV, companies with an open job), from the n8n webhook. */
export interface FirstSubmitKPIs {
  averageDaysToFirstSubmit: number | null;
  medianDaysToFirstSubmit: number | null;
  companiesMeasured: number;
}

// ─── Marketing ────────────────────────────────────────────────────────────────
export interface LeadMetric {
  total: number;
  qualified: number;
  qualRate: number;       // %
  cpl: number;            // cost per qualified lead
  prevTotal: number;
  prevQualified: number;
  prevQualRate: number;
  prevCpl: number;
}

export interface ChannelRow {
  channel: string;
  leads: number;
  qualRate: number;       // %
  cpl: number | null;     // null = no spend attribution (organic)
}

export interface MarketingKPIs {
  candidates: LeadMetric;
  clients: LeadMetric;
  channels: ChannelRow[];
  spend: { thisWeek: number; prevWeek: number };
  weeklyBudget: number;
}

// ─── Retention ────────────────────────────────────────────────────────────────
/** One JobAdder placement note, as returned by the n8n Retention webhook. */
export interface RetentionNote {
  type: string;        // "Status change", "Dropoff Reason", "At Risk", "Fee Outcome", "Replacement", …
  text: string;
  createdAt: string;   // ISO
  createdBy: string;
}

/** One JobAdder placement (start date from 1 Jun 2026) with its notes. */
export interface RetentionPlacement {
  placementId: number;
  startDate: string | null;   // YYYY-MM-DD
  createdAt: string;          // ISO, = signed
  statusId: number | null;
  statusName: string;
  type: string;               // "Permanent" | "Contract"
  jobTitle: string;
  company: { id: number | null; name: string };
  candidate: string;
  createdBy: string;          // who created the record
  recruiter?: string;         // placement owner in JobAdder (credit rule); falls back to createdBy
  fee?: number | null;        // JobAdder placement fee, AUD
  notes: RetentionNote[];
}

export interface RetentionSettings {
  greenMax: number;      // fall-over rate % at or under this is green
  amberMax: number;      // at or under this is amber, else red
}

// ─── Clients (AU Client Scorecard) ────────────────────────────────────────────
/** One Airtable placement, any year. */
export interface ClientPlacement {
  client: string;
  candidate: string;
  status: string;                  // "Live" | "Pending" | "End" | "Completed"
  cancellationDate: string | null; // YYYY-MM-DD
}

/** One Australian Xero sales invoice, as returned by the n8n client-invoices webhook. */
export interface ClientInvoice {
  invoiceNumber: string;
  contact: string;
  contactId: string;
  date: string | null;            // YYYY-MM-DD
  dueDate: string | null;         // YYYY-MM-DD
  status: string;                 // "AUTHORISED" | "PAID"
  currency: string;
  total: number;
  amountPaid: number;
  amountCredited: number;
  amountDue: number;
  fullyPaidOnDate: string | null; // YYYY-MM-DD
}

// ─── Finance (Xero P&L) ───────────────────────────────────────────────────────
export interface XeroAgedReceivable {
  contact: string;
  outstanding: number;
  current: number;
  overdue30: number;   // 1–30 days
  overdue60: number;   // 31–60 days
  overdue90: number;   // 61+ days
}

export interface XeroRevenueData {
  asOf: string;
  periodStart: string;
  periodEnd: string;
  invoicesRaised: { count: number; amount: number };
  paymentsReceived: { count: number; amount: number };
  outstandingTotal: number;
  outstandingCount: number;
  agedReceivables: XeroAgedReceivable[];
}


export interface XeroCostRow {
  label: string;
  value: number;
}

export interface CashWeek {
  label: string;     // e.g. 'W1\nJun 9'
  weekLabel: string; // e.g. 'W1 Jun 9–13'
  net: number;
  balance: number;
  inflow?: number;
  outflow?: number;
  weekStart?: string; // ISO date, e.g. '2026-09-07'
  weekEnd?: string;   // ISO date, e.g. '2026-09-13'
}

export interface AusPlacement {
  candidate: string;
  client: string;
  status: string;
}

export interface ScheduledInvoice {
  amount: number;
  dueDate: string; // ISO date
  client: string;  // Airtable "Company Name"
}

export interface NZWorkerStats {
  dataAvailable: boolean;
  matchedWorkers: number;
  workerCount: number;
  avgBillRate: number;
  avgPayRate: number;
  avgHoursPerWorker: number;
  grossMarginPerHour: number;
  casualLoadingPerHour: number;
  accLevyPerHour: number;
  accLevyRate: number;
  netMarginPerHour: number;
  netProfitPerWorkerPerWeek: number;
  overheadPerWorkerPerWeek: number;
  trueNetPerWorkerPerWeek: number;
  totalWeeklyNetProfit: number | null;
  workers: Array<{
    name: string;
    billRate: number;
    payRate: number;
    hours: number;
    grossMarginPerHour: number;
    netMarginPerHour: number;
    netProfitThisWeek: number;
  }>;
}

export interface XeroFinanceData {
  asOf: string;
  fyStart: string;
  netProfit: number;
  nzRevenue: number;
  nzCogs: XeroCostRow[];
  nzTotalCogs: number;
  nzGrossProfit: number;
  ausRevenue: number;
  ausCosts: XeroCostRow[];
  ausTotalCogs: number;
  ausTotalCosts: number;
  ausGrossProfit: number;
  ausRecruiterBonuses?: number; // "Salaries - Commissions" from Xero, reclassified as AUS COGS
  advertising: number;
  ausAdvertising?: number;
  nzAdvertising?: number;
  subscriptions?: number;
  travelInternational: number;
  nzActiveWorkers?: number;
  nzTotalOpex?: number;
  nzNetProfit?: number;
  ausNetProfit?: number;
  bankAccounts?: { name: string; balance: number }[];
  plLastMonth?: { revenue: number; grossProfit: number; netProfit: number; opex?: number };
  varianceCommentary?: string | null;
  recommendation?: string | null;
  audNzdRate?: number;
  // Job Board Advertising (Xero Opex account), 100% AUS, trailing 30 days (field names still say 90d) — for the
  // CAC formulas, since advertising/ausAdvertising above are FY-to-date (wrong period).
  jobBoardAdvertising90d?: number;
  prevJobBoardAdvertising90d?: number;
  // Trailing-30-day internal Opex for the fully loaded CACs (same window as above).
  opex90d?: { officeSalaries: number; shareholderSalaries: number; staffOnCosts: number; overhead: number; recruiterPay?: number; recruitersMatched?: number };
  prevOpex90d?: { officeSalaries: number; shareholderSalaries: number; staffOnCosts: number; overhead: number; recruiterPay?: number };
  // AUD "Placement Fee" invoice lines since 1 Apr 2026 (what was charged, net of credits). Missing if n8n's branch failed.
  placementFeeLines?: FeeLine[];
  // Unpaid ACCREC invoices already raised in Xero, past their due date (NZD).
  // Distinct from the frontend's own Airtable-scheduled overdue total.
  overdueXeroInvoices?: number;
  // Unpaid Xero invoices to Australian clients (lines coded to Sales -
  // International / Sales - Relocation Fees), NZD at Xero's rate. Overdue =
  // due date before today (NZ).
  ausReceivables?: {
    owedTotal: number; owedCount: number; overdueTotal: number; overdueCount: number;
    // Australian invoices: every unpaid one, plus ones paid that were due in the
    // last ~8 weeks. Amounts ex GST, NZD at Xero's invoice rate.
    invoices?: { invoiceNumber: string; contact: string; dueDate: string; status: string; amountExGst: number; amountDueExGst: number }[];
  };
  // Trailing 12 months of AUS-only figures, oldest first, for the 12-month
  // trend chart and the top-row month comparisons. Each entry is that single
  // month's own total, not a running total. The last entry (isCurrentMonth) is
  // a partial month-to-date (1st to today, NZ).
  monthlyTrend?: { month: string; revenue: number; grossProfit?: number; opex?: number; netProfit: number; isCurrentMonth?: boolean }[];
  // Last month from the 1st to the same day number as today (capped at month end).
  lastMonthSamePoint?: { revenue: number; grossProfit: number; opex: number; netProfit: number; periodStart: string; periodEnd: string } | null;
  // Monthly average AUD→NZD rates keyed 'YYYY-MM', for converting AUD placement fees.
  audNzdMonthlyRates?: Record<string, number>;
  nzWorkerStats?: NZWorkerStats;
  cashFlow: CashWeek[];
  cashOutlook?: CashWeek[];
  revenue?: XeroRevenueData;
  cashKpis: {
    openingBalance: number;
    closingBalance: number;
    closingBalanceActual?: number;
    avgWeeklyOutflow: number;
    openingDate: string;
    closingDate: string;
  };
}

// ─── CAC ──────────────────────────────────────────────────────────────────────
export type LTGPFrame = '7d' | '30d' | '90d' | '12m' | 'all';

export interface CacKPIs {
  // CAC per Signed Client = (client Meta spend + sales time) ÷ ToBs signed.
  cacPerSignedClient: number;
  placementCac: number;
  hasPrevPeriod: boolean;
  prevCacPerSignedClient: number;
  prevPlacementCac: number;

  // CAC per Qualified Candidate = candidate Meta spend ÷ qualified candidates.
  // Qualified candidate = Airtable candidate who is an NZ Citizen and whose Category
  // (from the AI category matcher) matches a trade with an open JobAdder job.
  cacPerQualifiedCandidate: number;
  prevCacPerQualifiedCandidate: number;

  // Fully loaded CACs (Finance tab), trailing 30 days.
  // Client = (client Meta + Les's sales time at $28/hr × 40 hr × 60%) ÷ ToBs signed.
  // Candidate = (candidate Meta + job board ads + 60% of recruiters' pay) ÷ placements signed. Null without payroll data.
  // Placement = all of the above ÷ placements signed.
  clientCacLoaded: number | null;
  prevClientCacLoaded: number | null;
  candidateCacLoaded: number | null;
  prevCandidateCacLoaded: number | null;
  placementCacLoaded: number | null;
  prevPlacementCacLoaded: number | null;

  // Unit economics for one group: clients signed 1 Apr → cohortEnd (90 days ago). null without placed clients.
  // LTGP = average fees × AUS gross margin per paying client. Free replacements and unbilled
  // Completed / End placements (no Xero invoice line) are left out.
  // CAC per paying client = (client Meta spend + Les's sales time, 1 Apr → cohortEnd) ÷ paying clients.
  // prevLtgpToCac = the same with the group ending 30 days earlier.
  ltgp: number | null;
  grossMarginPct: number;
  placementRate: number;
  cohortAcquisitionCost: number;
  costPerPlacedClient: number | null;
  ltgpToCac: number | null;
  prevLtgpToCac: number | null;
  cohortEnd: string;
  cohortSize: number;
  placedClientCount: number;

  // Last-30-days vs prior-30-days % change for the CAC card deltas (null when
  // the prior period's CAC is 0).
  cacPerSignedClientDeltaPct: number | null;
  placementCacDeltaPct: number | null;
  cacPerQualifiedCandidateDeltaPct: number | null;
}

// ─── Marketing tab (month view) ───────────────────────────────────────────────
export interface MetaPaidTotals {
  totalSpend: number;
  impressions: number;
  client: { spend: number; linkClicks: number; leads: number };
  candidate: { spend: number; linkClicks: number; applications: number };
}

/** The three acquisition CACs over a trailing-90-day window. */
export interface AcquisitionCacs {
  cacPerSignedClient: number;
  cacPerBookedCall: number;
  cacPerQualifiedCandidate: number;
}

export interface HandoffTotals {
  callsBooked: number;
  qualifiedCandidates: number;
  totalCandidates: number;
  qualRate: number;           // qualified ÷ total candidate leads, as a %
  costPerBookedCall: number;  // client Meta spend in the window ÷ calls booked
  costPerQualifiedCandidate: number; // candidate Meta spend in the window ÷ qualified candidates
}

export interface MarketingMonth {
  paid: { cur: MetaPaidTotals; prev: MetaPaidTotals };
  cac: { cur: AcquisitionCacs; prev: AcquisitionCacs };
  handoff: { cur: HandoffTotals; prev: HandoffTotals };
  qualifiedByTrade: { trade: string; count: number }[]; // this window, most first
  spendSeries: { key: string; label: string; client: number; candidate: number }[];
  handoffSeries: {
    key: string; label: string;
    callsBooked: number; qualifiedCandidates: number;
    costPerBookedCall: number; costPerQualifiedCandidate: number;
  }[];
}

export interface OrganicChannel {
  connected: boolean;
  posts: number | null;
  prevPosts: number | null;
  views: number | null;       // null = not available (e.g. waiting on Page insights)
  prevViews: number | null;
  engagement: number | null;
  prevEngagement: number | null;
  followers: number | null;
  prevMonthFollowers: number | null; // month-end snapshot of the previous month
}

export interface OrganicPost {
  id: string;
  channel: 'Instagram' | 'Facebook' | 'Les Instagram';
  caption: string;
  date: string;               // ISO timestamp
  views: number | null;
  engagement: number;
  permalink?: string;
}

export interface OrganicMonth {
  instagram: OrganicChannel;
  facebook: OrganicChannel;
  les: OrganicChannel;
  topPosts: OrganicPost[];
  series: { key: string; views: number; followers: number | null }[];
  error?: string;
}

export interface MetaCampaignRow {
  campaign: string;
  group: 'client' | 'candidate';
  spend: number;
  prevSpend: number;            // same span last month
  results: number;              // leads (client) / applications (candidate)
  costPerResult: number | null;
  linkClicks: number;
  frequency: number;
}

export interface MetaAdSetDay {
  adsetId: string;
  adset: string;
  campaign: string;
  group: 'client' | 'candidate';
  date: string;                 // YYYY-MM-DD (ad account time)
  spend: number;
  results: number;              // leads (client) / applications (candidate)
}

export interface MetaAdRow {
  id: string;
  ad: string;
  campaign: string;
  group: 'client' | 'candidate';
  spend: number;
  results: number;
  costPerResult: number | null;
  frequency: number;            // average times each person saw the ad
}

export interface MarketingTargets {
  callsBooked: number | null;               // per month
  qualifiedCandidates: number | null;       // per month
  costPerBookedCall: number | null;
  costPerQualifiedCandidate: number | null;
}

export interface SpikeRule {
  spikePct: number;   // SPIKE at this % or more above the ad set's 14-day normal
  watchPct: number;   // WATCH at this % above; STRONG at this % below (with 3+ results)
  minSpend: number;   // ignore ad sets under this NZD spend in 3 days
}

export interface MarketingSettings {
  monthlyBudget: number | null;
  postsPerWeek: number;
  targets: MarketingTargets;
  spikeRule: SpikeRule;
}

// ─── Recruitment ──────────────────────────────────────────────────────────────
export interface RecruitmentSettings {
  maxActiveJobs: number;  // per recruiter
  rampWeeks: number;
  bufferWeeks: number;
  recruiters: { name: string; startDate: string | null }[];  // headcount for capacity; startDate YYYY-MM-DD
}

// ─── Overview ─────────────────────────────────────────────────────────────────
export interface OverviewSettings extends PlanSettings {
  constraintHeadline: string;    // e.g. "Candidate supply"
  constraintDetail: string;      // e.g. "Short on: electricians, carpenters"
  confirmedBy: string;
  confirmedAt: string | null;    // YYYY-MM-DD, set by the API when the constraint changes
  constraintOwner: string;       // e.g. "Sourcers"
  constraintFixedWhen: string;   // e.g. "40 internal interviews a week"
  runwayWeeksMin: number;        // 3-month cash status: Tight when runway drops below this
}

// ─── Sales tab (month view) ───────────────────────────────────────────────────
export interface SalesSettings {
  targetPerSalesperson: number;
  closeRateTarget: number;   // % of meetings had that sign
}

/** One window of the booked-call → signed-ToB funnel. Call outcomes are null until they're recorded in Airtable. */
export interface SalesFunnel {
  callsBooked: number;    // Client Paid Ads (paid source), by call date
  noShow: number | null;
  notFit: number | null;  // showed but no ToB sent (Status "Closed")
  waitlist: number | null;
  callsHeld: number | null;
  closedNoToB: number;    // calls whose outcome is Closed / No Show / Not a Fit / Waitlist
  paidTobs: number;       // calls marked "Moved to CRM"
  tobsSent: number;       // CRM, all sources
  signed: number;
}

export interface SalespersonRow {
  name: string;
  calls: number;
  noShow: number | null;
  notFit: number | null;
  sent: number;
  signed: number;
  open: number;
  stale: number;
  prev: { calls: number; noShow: number | null; notFit: number | null; sent: number; signed: number };
}

export interface OpenTob { company: string; stage: string; days: number; who: string }

export interface SalesMonth {
  cur: SalesFunnel;
  prev: SalesFunnel;
  salespeople: SalespersonRow[];
  open: {
    total: number;
    stages: { sent: number; waiting: number; fu1: number; fu23: number; over14: number };
    stale: number;
    list: OpenTob[];   // every open ToB, oldest first
  };
  timeToSign: { label: string; total: number; median: number; within7: number; max: number };
  waitlist: { count: number; rows: { trade: string; town: string; count: number }[] } | null;
  cac: { cur: number; prev: number } | null;   // CAC per Signed Client, trailing 90 days, from acquisitionCacs
  lostReasons: { reason: string; count: number }[];   // unsigned ToBs sent this month, biggest first; empty = not logged yet
  series: { key: string; label: string; signed: number; sent: number; signRate: number | null }[];
}

// ─── Shared ───────────────────────────────────────────────────────────────────
export type DepartmentStatus = 'on-track' | 'at-risk' | 'off-track' | 'no-data';
export type TimeFrame = 'day' | 'week' | 'month' | 'year';

export interface TrendPoint {
  label: string;
  value: number;
}
