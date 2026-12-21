import type {
  AirtableResponse,
  SalesKPIs,
  RecruiterKPIs,
  RecruiterStat,
  RollingRates,
  MarketingKPIs,
  LeadMetric,
  ChannelRow,
  TimeFrame,
  AusPlacement,
  ScheduledInvoice,
  CacKPIs,
  AcquisitionCacs,
  HandoffTotals,
  MarketingMonth,
  SalesMonth,
  SalesFunnel,
  ClientPlacement,
} from '../types';
import {
  fetchMetaSpend, fetchMetaSpendByFrame, fetchMetaSpendPrevPeriod, fetchMetaCprByGroup,
  fetchMetaPaidRange, fetchMetaSpendRange, fetchMetaSpendMonthly,
} from './metaAds.js';
import { toMs, trailingDays, last12Months, nzDate, type MonthWindow, type DayRange } from '../lib/nzTime.js';
import { env } from '../lib/env.js';
import { candidateQualifier } from '../lib/qualified.js';
import { tradeOf } from '../lib/demand.js';
import { isNonRecruiter, sourcedTally, sourcerActivity, tierFor, firstName } from '../lib/recruitment.js';
import { companyKey } from '../lib/companyKey.js';
import type { PlacementFee } from '../lib/placementPlan.js';
import { actualFeeAud, type FeeLine } from '../lib/placementFees.js';
import { RECRUITER_ACQUISITION_SHARE } from '../lib/finance.js';

const API_KEY = env.VITE_AIRTABLE_API_KEY as string;
const CLIENTS_BASE_ID = env.VITE_AIRTABLE_CLIENTS_BASE_ID as string;
const CANDIDATES_BASE_ID = env.VITE_AIRTABLE_CANDIDATES_BASE_ID as string;
const CLIENTS_TABLE_ID = 'tblF4uPjZ7eF4BFzP';
const CANDIDATES_TABLE_ID = 'tblHhlHjb7keWPUdE';
const CRM_TABLE_ID = 'tbl4XcHW2Gb7PF4fw';
const MAIN_CLIENT_TABLE_ID = 'tblHJjDpCeTgevOvI';
const SALES_TRANSCRIPT_TABLE_ID = 'tblUntytJJFaaWW6w'; // lives in CLIENTS_BASE_ID, confirmed against the live schema
const SALES_TIME_COST_PER_CALL = 0.25 * 72; // 15 min @ $72/hr
// Les's selling time at a salesperson's replacement cost, not the owner's own pay: $28/hr × 40 hr/wk × 60% on sales.
// Finance's CAC tiles and LTGP:CAC use the last 30 days (vs the prior 30). Other tabs' CAC stays on CAC_WINDOW_DAYS.
const FINANCE_CAC_DAYS = 30;
const SALES_COST_PER_WEEK = 28 * 40 * 0.6;
const SALES_COST_WINDOW = SALES_COST_PER_WEEK * (FINANCE_CAC_DAYS / 7);
/** Trailing internal Opex from Xero (n8n Finance webhook), NZD, 100% AUS. Named 90d, but n8n sends FINANCE_CAC_DAYS (30). */
// Only acquisition salaries count: SALES_COST_WINDOW on the client side, 60% of the named recruiters' pay
// (Xero Payroll pay slips, excl. commission) on the candidate side. Other staff, on-costs and overhead are left out.
export interface Opex90d {
  officeSalaries: number; shareholderSalaries: number; staffOnCosts: number; overhead: number;
  recruiterPay?: number;
}

// Approximate flat AUD→NZD rate, shared so it isn't duplicated per call site.
// The Calculation Rules doc specifies a monthly-average rate per transaction month;
// LTGP uses the webhook's audNzdMonthlyRates and falls back to this when a month is
// missing. Cash-flow invoice conversion still uses this flat approximation.
export const AUD_TO_NZD_APPROX = 1 / 0.90;

// ─── Multi-base fetch helpers ─────────────────────────────────────────────────
async function fetchAllFromBase<T>(
  baseId: string,
  tableId: string,
  params?: Record<string, string>,
  fields?: string[]
): Promise<T[]> {
  const all: T[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(`https://api.airtable.com/v0/${baseId}/${encodeURIComponent(tableId)}`);
    const p = { ...params, ...(offset ? { offset } : {}) };
    Object.entries(p).forEach(([k, v]) => url.searchParams.set(k, v));
    if (fields) {
      fields.forEach((f) => url.searchParams.append('fields[]', f));
    }
    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${API_KEY}` },
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: { message: res.statusText } }));
      throw new Error(error?.error?.message ?? `Airtable error ${res.status}`);
    }
    const data: AirtableResponse<T> = await res.json();
    all.push(...data.records.map((r) => r.fields));
    offset = data.offset;
  } while (offset);
  return all;
}

// Like fetchAllFromBase but returns { id, fields } so callers can join on record IDs.
async function fetchAllWithIdsFromBase<T>(
  baseId: string,
  tableId: string,
): Promise<{ id: string; fields: T }[]> {
  const all: { id: string; fields: T }[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(`https://api.airtable.com/v0/${baseId}/${encodeURIComponent(tableId)}`);
    if (offset) url.searchParams.set('offset', offset);
    const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${API_KEY}` } });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: { message: res.statusText } }));
      throw new Error(error?.error?.message ?? `Airtable error ${res.status}`);
    }
    const data: AirtableResponse<T> = await res.json();
    all.push(...data.records.map(r => ({ id: r.id, fields: r.fields })));
    offset = data.offset;
  } while (offset);
  return all;
}

// ─── Sales ────────────────────────────────────────────────────────────────────
export async function fetchSalesKPIs(frame: TimeFrame = 'month'): Promise<SalesKPIs> {
  if (!CLIENTS_BASE_ID) throw new Error('Sales credentials not configured');

  const b = timeBoundaries(frame);

  const [allClients, allCRM, allMainClient] = await Promise.all([
    fetchAllFromBase<{ Status?: string; 'Last Updated Date'?: string; Created?: string }>(
      CLIENTS_BASE_ID, CLIENTS_TABLE_ID, {}
    ),
    fetchAllFromBase<{ 'Sent Date'?: string; 'TOB Status'?: string }>(CLIENTS_BASE_ID, CRM_TABLE_ID, {}),
    fetchAllFromBase<{ 'Signed Date'?: string }>(CLIENTS_BASE_ID, MAIN_CLIENT_TABLE_ID, {}),
  ]);

  const bookedCalls     = allClients.filter(f => f.Status === 'Moved to CRM' && isInPeriod(f['Last Updated Date'], b.start, b.now)).length;
  const prevBookedCalls = allClients.filter(f => f.Status === 'Moved to CRM' && isInPeriod(f['Last Updated Date'], b.prevStart, b.prevEnd)).length;

  const crmThis  = allCRM.filter(f => isInPeriod(f['Sent Date'], b.start, b.now)).length;
  const crmPrev  = allCRM.filter(f => isInPeriod(f['Sent Date'], b.prevStart, b.prevEnd)).length;

  const closedThis = allMainClient.filter(f => isInPeriod(f['Signed Date'], b.start, b.now)).length;
  const closedPrev = allMainClient.filter(f => isInPeriod(f['Signed Date'], b.prevStart, b.prevEnd)).length;

  const leadsThis = allClients.filter(f => isInPeriod(f.Created, b.start, b.now)).length;
  const leadsPrev = allClients.filter(f => isInPeriod(f.Created, b.prevStart, b.prevEnd)).length;

  const d = new Date();
  const thisMonthStart = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const lastMonthStart = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
  const tobSignedThisMonth = allMainClient.filter(f => isInPeriod(f['Signed Date'], thisMonthStart, Date.now())).length;
  const tobSignedLastMonth = allMainClient.filter(f => isInPeriod(f['Signed Date'], lastMonthStart, thisMonthStart)).length;

  return {
    bookedCalls,
    prevBookedCalls,
    closedClients: closedThis,
    prevClosedClients: closedPrev,
    callsToCloseRate:     crmThis > 0 ? Math.round(closedThis / crmThis * 100) : 0,
    prevCallsToCloseRate: crmPrev > 0 ? Math.round(closedPrev / crmPrev * 100) : 0,
    leadToCloseRate:     leadsThis > 0 ? Math.round(closedThis / leadsThis * 100) : 0,
    prevLeadToCloseRate: leadsPrev > 0 ? Math.round(closedPrev / leadsPrev * 100) : 0,
    openPipeline: allCRM.length,
    newPipelineThisWeek: crmThis,
    newPipelinePrevWeek: crmPrev,
    leadsThisWeek: leadsThis,
    leadsPrevWeek: leadsPrev,
    hotPipeline: allCRM.filter(f => Boolean(f['TOB Status'])).length,
    tobSignedThisMonth,
    tobSignedLastMonth,
  };
}

// ─── Recruiter / Revenue ──────────────────────────────────────────────────────
const PIPELINE_TABLE_ID    = 'tblpHoIL0R3MTQOXF';
const PLACEMENTS_TABLE_ID  = 'tblvttoRo4DuZAIeW';
const INSTALMENTS_TABLE_ID = 'tblzsNY9hiQunnopk';
const CONTRACTS_TABLE_ID   = 'tblKE0el5xyuGGlpD'; // Client-Candidate Contracts
// A contract sent to the candidate but not signed yet. Once Signed it becomes a placement.
const isInFlight = (f: { Status?: string }) => f.Status === 'Sent' || f.Status === 'Follow Up';

// A placement is a "fall-through" when it was later terminated (Status='End' with a
// Cancellation Date) — same predicate the Retention card uses. Attributed to the period
// the contract was signed ('Created Date'), not the period it terminated, per spec.
const isFallThrough = (f: { Status?: string; 'Cancellation Date'?: string }) =>
  f.Status === 'End' && Boolean(f['Cancellation Date']);

type PipelineFields = { Status?: string; Created?: string; 'Activity Date'?: string; Name?: string; 'Candidates Email'?: string[]; 'Candidate Name'?: string[] };
type RecruiterPlacementFields = { 'Created Date'?: string; Recruiter?: string; Status?: string; 'Cancellation Date'?: string; 'Candidate Name'?: string };

// The pipeline table logs one record per stage per candidate, but a candidate is sometimes
// logged twice at the same stage. Count each candidate once per stage per period.
function uniqueStageRecords(records: PipelineFields[], perRecruiter: boolean) {
  const seen = new Set<string>();
  return records.filter(f => {
    const key = [f['Candidates Email']?.[0] ?? f.Created, f.Status, perRecruiter ? f.Name?.trim() : ''].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const monthKey = (d: string | Date) => {
  const x = new Date(d);
  return x.getFullYear() * 12 + x.getMonth();
};

// Int → client and client → contract over a window (the last 4 full calendar months).
function rollingRates(pipeline: PipelineFields[], placements: RecruiterPlacementFields[], from: number, to: number): RollingRates {
  const inWindow = uniqueStageRecords(pipeline.filter(f => isInPeriod(f.Created, from, to)), false);
  const internal = inWindow.filter(f => f.Status === 'Internal Interview').length;
  const client = inWindow.filter(f => f.Status === 'Client-Candidate Interview').length;
  const placed = placements.filter(f => f.Status !== 'End' && isInPeriod(f['Created Date'], from, to)).length;
  return {
    intToClient: internal > 0 ? client / internal : 0,
    clientToContract: client > 0 ? placed / client : 0,
    monthsOfData: new Set(inWindow.map(f => monthKey(f.Created!))).size,
  };
}

export async function fetchRecruiterKPIs(frame: TimeFrame = 'month'): Promise<RecruiterKPIs> {
  const b = timeBoundaries(frame);

  const [allPipeline, allPlacements, contracts] = await Promise.all([
    fetchAllFromBase<PipelineFields>(CANDIDATES_BASE_ID, PIPELINE_TABLE_ID, {}),
    fetchAllFromBase<RecruiterPlacementFields>(CLIENTS_BASE_ID, PLACEMENTS_TABLE_ID, {}),
    fetchAllFromBase<{ Status?: string }>(CLIENTS_BASE_ID, CONTRACTS_TABLE_ID, {}, ['Status']),
  ]);
  // Non-recruiters' rows are left out of the team totals and the per-recruiter list.
  const pipeline = allPipeline.filter(f => !isNonRecruiter(f.Name));
  const placements = allPlacements.filter(f => !isNonRecruiter(f.Recruiter));

  const pipelineThis = pipeline.filter(f => isInPeriod(f.Created, b.start, b.now));
  const pipelinePrev = pipeline.filter(f => isInPeriod(f.Created, b.prevStart, b.prevEnd));
  const teamThis = uniqueStageRecords(pipelineThis, false);
  const teamPrev = uniqueStageRecords(pipelinePrev, false);
  const countStage = (records: PipelineFields[], stage: string) => records.filter(f => f.Status === stage).length;

  const phoneThis    = countStage(teamThis, 'Phone Interview');
  const phonePrev    = countStage(teamPrev, 'Phone Interview');
  const internalThis = countStage(teamThis, 'Internal Interview');
  const internalPrev = countStage(teamPrev, 'Internal Interview');
  const clientThis   = countStage(teamThis, 'Client-Candidate Interview');
  const clientPrev   = countStage(teamPrev, 'Client-Candidate Interview');

  // "No Show-up" rows are logged when a recruiter moves a candidate from Internal Interview
  // to No Show-up in JobAdder. Counted per candidate: a no-show is dropped if the same
  // candidate later has an Internal Interview row (rebooked and attended).
  const lastAttended = new Map<string, number>();
  for (const f of pipeline) {
    const c = f['Candidates Email']?.[0];
    if (f.Status !== 'Internal Interview' || !c || !f.Created) continue;
    lastAttended.set(c, Math.max(lastAttended.get(c) ?? 0, Date.parse(f.Created)));
  }
  const isNoShow = (f: PipelineFields) => {
    if (f.Status !== 'No Show-up') return false;
    const c = f['Candidates Email']?.[0];
    return !c || !f.Created || (lastAttended.get(c) ?? 0) <= Date.parse(f.Created);
  };
  const noShowsThis = teamThis.filter(isNoShow).length;
  const noShowsPrev = teamPrev.filter(isNoShow).length;

  const placementsThis = placements.filter(f => f.Status !== 'End' && isInPeriod(f['Created Date'], b.start, b.now)).length;
  const placementsPrev = placements.filter(f => f.Status !== 'End' && isInPeriod(f['Created Date'], b.prevStart, b.prevEnd)).length;

  // Fall-through rate uses ALL contracts signed in the period (including ones that later
  // ended) as the denominator, unlike placementsThis/Prev above which excludes ended ones.
  const signedThis = placements.filter(f => isInPeriod(f['Created Date'], b.start, b.now));
  const signedPrev = placements.filter(f => isInPeriod(f['Created Date'], b.prevStart, b.prevEnd));
  const fallThroughsThis = signedThis.filter(isFallThrough).length;
  const fallThroughsPrev = signedPrev.filter(isFallThrough).length;
  const fallThroughRate     = signedThis.length > 0 ? Math.round(fallThroughsThis / signedThis.length * 100) : 0;
  const prevFallThroughRate = signedPrev.length > 0 ? Math.round(fallThroughsPrev / signedPrev.length * 100) : 0;

  // Rolling window (last 4 full months) and 12-month chart range — always monthly,
  // independent of the selected frame.
  const today = new Date();
  const thisMonthStart = new Date(today.getFullYear(), today.getMonth(), 1).getTime();
  const rollingStart = new Date(today.getFullYear(), today.getMonth() - 4, 1).getTime();
  const chartMonthKeys = Array.from({ length: 12 }, (_, i) => monthKey(today) - 11 + i);
  const months = chartMonthKeys.map(k =>
    new Date(Math.floor(k / 12), k % 12, 1).toLocaleDateString('en-NZ', { month: 'short' }));

  // Group by recruiter
  const recruiterMap = new Map<string, RecruiterStat>();
  const getOrCreate = (name: string) => {
    if (!recruiterMap.has(name)) {
      recruiterMap.set(name, {
        name, phoneInterviews: 0, prevPhoneInterviews: 0, internalInterviews: 0, prevInternalInterviews: 0,
        clientInterviews: 0, prevClientInterviews: 0, noShows: 0, prevNoShows: 0, placements: 0, prevPlacements: 0,
        fallThroughRate: 0, prevFallThroughRate: 0,
        rolling: { intToClient: 0, clientToContract: 0, monthsOfData: 0 },
        monthlyPlacements: [],
        placements3m: 0, sourcedSubmissions: 0, sourcedPlacements: 0,
      });
    }
    return recruiterMap.get(name)!;
  };
  const signedCountByRecruiter = new Map<string, number>();
  const fallThroughCountByRecruiter = new Map<string, number>();
  const prevSignedCountByRecruiter = new Map<string, number>();
  const prevFallThroughCountByRecruiter = new Map<string, number>();

  for (const f of uniqueStageRecords(pipelineThis, true)) {
    const name = f.Name?.trim();
    if (!name) continue;
    const stat = getOrCreate(name);
    if (f.Status === 'Phone Interview')                  stat.phoneInterviews++;
    else if (f.Status === 'Internal Interview')          stat.internalInterviews++;
    else if (f.Status === 'Client-Candidate Interview')  stat.clientInterviews++;
    else if (isNoShow(f))                                stat.noShows++;
  }

  for (const f of uniqueStageRecords(pipelinePrev, true)) {
    const name = f.Name?.trim();
    if (!name) continue;
    const stat = getOrCreate(name);
    if (f.Status === 'Phone Interview')                  stat.prevPhoneInterviews++;
    else if (f.Status === 'Internal Interview')          stat.prevInternalInterviews++;
    else if (f.Status === 'Client-Candidate Interview')  stat.prevClientInterviews++;
    else if (isNoShow(f))                                stat.prevNoShows++;
  }

  for (const f of placements.filter(f => f.Status !== 'End' && isInPeriod(f['Created Date'], b.start, b.now))) {
    const name = f.Recruiter?.trim();
    if (!name) continue;
    getOrCreate(name).placements++;
  }

  for (const f of placements.filter(f => f.Status !== 'End' && isInPeriod(f['Created Date'], b.prevStart, b.prevEnd))) {
    const name = f.Recruiter?.trim();
    if (!name) continue;
    getOrCreate(name).prevPlacements++;
  }

  for (const f of signedThis) {
    const name = f.Recruiter?.trim();
    if (!name) continue;
    getOrCreate(name); // ensure recruiter exists even if all their signings later ended
    signedCountByRecruiter.set(name, (signedCountByRecruiter.get(name) ?? 0) + 1);
    if (isFallThrough(f)) fallThroughCountByRecruiter.set(name, (fallThroughCountByRecruiter.get(name) ?? 0) + 1);
  }

  for (const f of signedPrev) {
    const name = f.Recruiter?.trim();
    if (!name) continue;
    getOrCreate(name);
    prevSignedCountByRecruiter.set(name, (prevSignedCountByRecruiter.get(name) ?? 0) + 1);
    if (isFallThrough(f)) prevFallThroughCountByRecruiter.set(name, (prevFallThroughCountByRecruiter.get(name) ?? 0) + 1);
  }

  // Sourcers show today/week/month even when the selected period has no rows for them.
  for (const f of pipeline) if (f.Name && tierFor(f.Name)?.kind === 'sourcer') getOrCreate(f.Name.trim());

  for (const [name, stat] of recruiterMap) {
    const signed = signedCountByRecruiter.get(name) ?? 0;
    const prevSigned = prevSignedCountByRecruiter.get(name) ?? 0;
    stat.fallThroughRate     = signed > 0 ? Math.round((fallThroughCountByRecruiter.get(name) ?? 0) / signed * 100) : 0;
    stat.prevFallThroughRate = prevSigned > 0 ? Math.round((prevFallThroughCountByRecruiter.get(name) ?? 0) / prevSigned * 100) : 0;

    const ownPipeline = pipeline.filter(f => f.Name?.trim() === name);
    const ownPlacements = placements.filter(f => f.Recruiter?.trim() === name);
    stat.rolling = rollingRates(ownPipeline, ownPlacements, rollingStart, thisMonthStart);

    // Months before the recruiter's first activity (any pipeline record or contract) are null.
    const activityKeys = [
      ...ownPipeline.filter(f => f.Created).map(f => monthKey(f.Created!)),
      ...ownPlacements.filter(f => f['Created Date']).map(f => monthKey(f['Created Date']!)),
    ];
    const firstKey = activityKeys.length > 0 ? Math.min(...activityKeys) : Infinity;
    stat.monthlyPlacements = chartMonthKeys.map(k => k < firstKey ? null
      : ownPlacements.filter(f => f.Status !== 'End' && f['Created Date'] && monthKey(f['Created Date']) === k).length);
  }

  // Career track: rolling 3 months for Placers (fall-overs still count), sourced tally for Sourcers.
  const threeMonthsAgo = new Date(today.getFullYear(), today.getMonth() - 3, today.getDate()).getTime();
  const sourced = sourcedTally(pipeline, allPlacements.map(f => f['Candidate Name'] ?? '').filter(Boolean));
  for (const [name, stat] of recruiterMap) {
    stat.placements3m = placements.filter(f =>
      f.Recruiter?.trim() === name && f['Created Date'] && Date.parse(f['Created Date']) >= threeMonthsAgo).length;
    const t = sourced.get(firstName(name));
    stat.sourcedSubmissions = t?.submissions ?? 0;
    stat.sourcedPlacements = t?.placements ?? 0;
    if (tierFor(name)?.kind === 'sourcer') {
      const act = (f: 'day' | 'week' | 'month') => { const p = timeBoundaries(f); return sourcerActivity(pipeline, name, p.start, p.now); };
      stat.sourcer = { day: act('day'), week: act('week'), month: act('month') };
    }
  }

  const byRecruiter = Array.from(recruiterMap.values()).sort((a, b) => a.name.localeCompare(b.name));
  // Team internal interviews per chart month, de-duplicated the same way as the period total.
  // Months before the first logged internal interview are null (no data), not 0.
  const internalRows = pipeline.filter(f => f.Status === 'Internal Interview' && f.Created);
  const firstInternal = internalRows.length ? Math.min(...internalRows.map(f => monthKey(f.Created!))) : Infinity;
  const monthlyInternalInterviews = chartMonthKeys.map(k => k < firstInternal ? null
    : countStage(uniqueStageRecords(pipeline.filter(f => f.Created && monthKey(f.Created) === k), false), 'Internal Interview'));

  return {
    phoneInterviews: phoneThis,
    prevPhoneInterviews: phonePrev,
    internalInterviews: internalThis,
    monthlyInternalInterviews,
    prevInternalInterviews: internalPrev,
    clientInterviews: clientThis,
    prevClientInterviews: clientPrev,
    noShows: noShowsThis,
    prevNoShows: noShowsPrev,
    placements: placementsThis,
    prevPlacements: placementsPrev,
    conversionRate:     clientThis > 0 ? Math.round(placementsThis / clientThis * 100) : 0,
    prevConversionRate: clientPrev > 0 ? Math.round(placementsPrev / clientPrev * 100) : 0,
    inFlight: contracts.filter(isInFlight).length,
    fallThroughRate,
    prevFallThroughRate,
    activePipeline: pipeline.length,
    rolling: rollingRates(pipeline, placements, rollingStart, thisMonthStart),
    months,
    byRecruiter,
  };
}

// ─── Marketing ────────────────────────────────────────────────────────────────
type ClientLeadFields = {
  Status?: string;
  Source?: string;
  Created?: string;
  'Last Updated Date'?: string;
};

type CandidateLeadFields = {
  'NZ Citizenship Status'?: string;
  'Trade / Occupation'?: string;
  Category?: string;
  UTMs?: string;
  Created?: string;
};

type MarketingConfigFields = {
  Name?: string;
  'Weekly Budget'?: number;
};

export function timeBoundaries(frame: TimeFrame) {
  const now = Date.now();
  const d = new Date();
  let start: number;
  let prevStart: number;
  let prevEnd: number;

  if (frame === 'day') {
    const todayMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    start    = todayMidnight;
    prevEnd  = todayMidnight;
    prevStart = todayMidnight - 86_400_000;
  } else if (frame === 'week') {
    const dow = d.getDay() === 0 ? 6 : d.getDay() - 1; // days since Monday
    const monMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() - dow).getTime();
    start    = monMidnight;
    prevEnd  = monMidnight;
    prevStart = monMidnight - 7 * 86_400_000;
  } else if (frame === 'month') {
    start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    prevEnd   = start;
    prevStart = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
  } else { // 'year'
    start = new Date(d.getFullYear(), 0, 1).getTime();
    const elapsed = now - start;
    prevEnd  = start;
    prevStart = start - elapsed;
  }

  return { start, prevStart, prevEnd, now };
}

function isInPeriod(date: string | undefined, from: number, to: number) {
  if (!date) return false;
  const t = new Date(date).getTime();
  return !isNaN(t) && t >= from && t < to;
}

function isClientQualified(f: ClientLeadFields) {
  return f.Status === 'Moved to CRM';
}

function buildLeadMetric(
  thisRecs: (ClientLeadFields | CandidateLeadFields)[],
  prevRecs: (ClientLeadFields | CandidateLeadFields)[],
  isQual: (f: ClientLeadFields | CandidateLeadFields) => boolean,
  spendThis: number,
  spendPrev: number
): LeadMetric {
  const total = thisRecs.length;
  const qualified = thisRecs.filter(isQual).length;
  const qualRate = total > 0 ? Math.round((qualified / total) * 100) : 0;
  const cpl = qualified > 0 ? Math.round(spendThis / qualified) : 0;

  const prevTotal = prevRecs.length;
  const prevQualified = prevRecs.filter(isQual).length;
  const prevQualRate = prevTotal > 0 ? Math.round((prevQualified / prevTotal) * 100) : 0;
  const prevCpl = prevQualified > 0 ? Math.round(spendPrev / prevQualified) : 0;

  return { total, qualified, qualRate, cpl, prevTotal, prevQualified, prevQualRate, prevCpl };
}

function buildChannels(
  thisClients: ClientLeadFields[],
  thisCandidates: CandidateLeadFields[],
  spend: number,
  isCandidateQualified: (f: CandidateLeadFields) => boolean,
): ChannelRow[] {
  const paidCandidates    = thisCandidates.filter(f => Boolean(f.UTMs?.trim()) && f.UTMs !== 'social');
  const socialCandidates  = thisCandidates.filter(f => f.UTMs === 'social');
  const organicCandidates = thisCandidates.filter(f => !f.UTMs?.trim());

  const paidClients    = thisClients.filter(f => f.Source === 'Paid Ads');
  const organicClients = thisClients.filter(f => f.Source !== 'Paid Ads');

  const paidTotal    = paidClients.length + paidCandidates.length;
  const paidQual     = paidClients.filter(isClientQualified).length + paidCandidates.filter(isCandidateQualified).length;
  const paidQualRate = paidTotal > 0 ? Math.round(paidQual / paidTotal * 100) : 0;
  const paidCpl      = paidQual > 0 ? Math.round(spend / paidQual) : 0;

  const socOrgTotal    = socialCandidates.length + organicClients.length + organicCandidates.length;
  const socOrgQual     = socialCandidates.filter(isCandidateQualified).length
                       + organicClients.filter(isClientQualified).length
                       + organicCandidates.filter(isCandidateQualified).length;
  const socOrgQualRate = socOrgTotal > 0 ? Math.round(socOrgQual / socOrgTotal * 100) : 0;

  return [
    { channel: 'Meta Paid',        leads: paidTotal,   qualRate: paidQualRate,   cpl: paidTotal > 0 ? paidCpl : null },
    { channel: 'Social / Organic', leads: socOrgTotal, qualRate: socOrgQualRate, cpl: null },
  ];
}

export async function fetchMarketingKPIs(frame: TimeFrame = 'month'): Promise<MarketingKPIs> {
  if (!CLIENTS_BASE_ID || !CANDIDATES_BASE_ID || !env.VITE_META_TOKEN) {
    throw new Error('Marketing credentials not configured');
  }

  const [
    allClients,
    allCandidates,
    spend,
    budgetRecords,
    cpr,
    openTrades,
  ] = await Promise.all([
    fetchAllFromBase<ClientLeadFields>(CLIENTS_BASE_ID, CLIENTS_TABLE_ID, {}),
    fetchAllFromBase<CandidateLeadFields>(CANDIDATES_BASE_ID, CANDIDATES_TABLE_ID, {}),
    fetchMetaSpend(),
    fetchAllFromBase<MarketingConfigFields>(CLIENTS_BASE_ID, 'Marketing Config', {
      maxRecords: '1',
    }).catch(() => [] as MarketingConfigFields[]),
    fetchMetaCprByGroup(),
    fetchOpenTrades(),
  ]);
  const isCandidateQualified = candidateQualifier(openTrades);

  const b = timeBoundaries(frame);

  // Candidates: bucket by Created date
  const thisCandidates = allCandidates.filter(f => isInPeriod(f.Created, b.start, b.now));
  const prevCandidates = allCandidates.filter(f => isInPeriod(f.Created, b.prevStart, b.prevEnd));

  // Client totals: new contacts created in period
  const thisClients = allClients.filter(f => isInPeriod(f.Created, b.start, b.now));
  const prevClients = allClients.filter(f => isInPeriod(f.Created, b.prevStart, b.prevEnd));

  // Client qualified: moved to CRM in period (by Last Updated Date, not Created)
  const qualClientsThis = allClients.filter(
    f => f.Status === 'Moved to CRM' && isInPeriod(f['Last Updated Date'], b.start, b.now)
  );
  const qualClientsPrev = allClients.filter(
    f => f.Status === 'Moved to CRM' && isInPeriod(f['Last Updated Date'], b.prevStart, b.prevEnd)
  );

  const clientQualRate = thisClients.length > 0
    ? Math.round((qualClientsThis.length / thisClients.length) * 100) : 0;
  const clientPrevQualRate = prevClients.length > 0
    ? Math.round((qualClientsPrev.length / prevClients.length) * 100) : 0;

  const clientMetric: LeadMetric = {
    total: thisClients.length,
    qualified: qualClientsThis.length,
    qualRate: clientQualRate,
    cpl: cpr.clientCpr,
    prevTotal: prevClients.length,
    prevQualified: qualClientsPrev.length,
    prevQualRate: clientPrevQualRate,
    prevCpl: cpr.prevClientCpr,
  };

  const weeklyBudget = budgetRecords[0]?.['Weekly Budget'] ?? 0;

  const candidateMetric = buildLeadMetric(thisCandidates, prevCandidates, f => isCandidateQualified(f as CandidateLeadFields), spend.thisWeek, spend.prevWeek);
  candidateMetric.cpl = cpr.candidateCpr;
  candidateMetric.prevCpl = cpr.prevCandidateCpr;

  return {
    candidates: candidateMetric,
    clients: clientMetric,
    channels: buildChannels(thisClients, thisCandidates, spend.thisWeek, isCandidateQualified),
    spend,
    weeklyBudget,
  };
}

// ─── AUS Placements (Finance dashboard) ──────────────────────────────────────
export async function fetchAusPlacements(): Promise<AusPlacement[]> {
  if (!CLIENTS_BASE_ID) throw new Error('Airtable credentials not configured');

  // NZ FY starts April 1 — if month < 3 (Jan–Mar) we're still in the previous FY year
  const now = new Date();
  const fyYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;

  const records = await fetchAllFromBase<{
    'Candidate Name'?: string;
    'Company Name'?: string[];
    'Placement Year'?: number;
    [key: string]: unknown;
  }>(CLIENTS_BASE_ID, PLACEMENTS_TABLE_ID, {
    filterByFormula: `{Placement Year} = ${fyYear}`,
  });

  return records.map(f => {
    // Status field name is exactly "Status", but the raw record key can carry a leading
    // BOM character — strip it before comparing so this matches the "Status" column only,
    // not any of the table's other *Status fields (Relocation Status, Testimonial Status, etc).
    const statusKey = Object.keys(f).find(k => k.replace(/^\uFEFF/, '') === 'Status') ?? '';
    const rawStatus = (f[statusKey] as string | undefined) ?? '';
    const companyName = f['Company Name'];
    return {
      candidate: (f['Candidate Name'] as string | undefined) ?? '',
      client: Array.isArray(companyName) ? companyName[0] ?? '' : (companyName as string | undefined) ?? '',
      status: rawStatus,
    };
  });
}

/** Every placement, any year, for the Clients scorecard. */
export async function fetchClientPlacements(): Promise<ClientPlacement[]> {
  if (!CLIENTS_BASE_ID) throw new Error('Airtable credentials not configured');
  const records = await fetchAllFromBase<{
    'Candidate Name'?: string;
    'Company Name'?: string[];
    'Cancellation Date'?: string;
    [key: string]: unknown;
  }>(CLIENTS_BASE_ID, PLACEMENTS_TABLE_ID, {});

  return records.map(f => {
    // Same BOM-safe "Status" lookup as fetchAusPlacements.
    const statusKey = Object.keys(f).find(k => k.replace(/^\uFEFF/, '') === 'Status') ?? '';
    return {
      client: (f['Company Name']?.[0] ?? '').trim(),
      candidate: f['Candidate Name'] ?? '',
      status: (f[statusKey] as string | undefined) ?? '',
      cancellationDate: f['Cancellation Date'] ?? null,
    };
  }).filter(p => p.client);
}

/** Every placement's start date, status and fee (AUD), for the plan's gross profit per placement. */
export async function fetchPlacementFees(): Promise<PlacementFee[]> {
  if (!CLIENTS_BASE_ID) throw new Error('Airtable credentials not configured');
  const records = await fetchAllFromBase<{ 'Candidate Start Date'?: string; 'Cancellation Date'?: string; 'Total Amount'?: number; [key: string]: unknown }>(
    CLIENTS_BASE_ID, PLACEMENTS_TABLE_ID, {},
  );
  return records.filter(f => f['Candidate Start Date']).map(f => {
    // Same BOM-safe "Status" lookup as fetchAusPlacements.
    const statusKey = Object.keys(f).find(k => k.replace(/^\uFEFF/, '') === 'Status') ?? '';
    return {
      startDate: f['Candidate Start Date']!,
      status: (f[statusKey] as string | undefined) ?? '',
      cancelled: Boolean(f['Cancellation Date']),
      feeAud: f['Total Amount'] ?? 0,
      candidate: (f['Candidate Name'] as string | undefined) ?? '',
      company: (f['Company Name'] as string[] | undefined)?.[0] ?? '',
    };
  });
}

export async function fetchScheduledInvoices(): Promise<ScheduledInvoice[]> {
  if (!CLIENTS_BASE_ID) throw new Error('Airtable credentials not configured');

  const records = await fetchAllFromBase<{
    Status?: string;
    InvoiceID?: string;
    'Invoice Amount'?: number;
    'Due Date'?: string;
    'Company Name'?: string[];
  }>(CLIENTS_BASE_ID, INSTALMENTS_TABLE_ID, {
    filterByFormula: `AND({Status} = 'Scheduled', {InvoiceID} = '')`,
  });

  return records
    .filter(f => f['Due Date'])
    .map(f => ({ amount: f['Invoice Amount'] ?? 0, dueDate: f['Due Date']!, client: f['Company Name']?.[0] ?? '' }));
}

// ─── CAC ──────────────────────────────────────────────────────────────────────
const CAC_WINDOW_DAYS = 90;

type MainClientFields = {
  'Signed Date'?: string;
  'Company Name'?: string;
};

type PlacementCacFields = {
  'Created Date'?: string;
  'Candidate Start Date'?: string;
  'Cancellation Date'?: string;
  Status?: string;
  'Total Amount'?: number;
  'Candidate-Client Contract Sign Status'?: boolean;
  'Company ID'?: string[]; // linked Main Client record ID(s)
  'Candidate Name'?: string;
  'Company Name'?: string[]; // lookup
  Replacement?: string; // name of the placement this one replaces
};

// Calculation Rules 4.3: placements created in the window with a signed
// candidate-client contract (Pending counts), excluding $0 fees and ones
// cancelled before the candidate started.
function isPlacementCountedForCac(p: PlacementCacFields, from: number, to: number) {
  if (!isInPeriod(p['Created Date'], from, to)) return false;
  if (p['Candidate-Client Contract Sign Status'] !== true) return false;
  if (!p['Total Amount']) return false;
  if (p['Cancellation Date'] && p['Candidate Start Date']) {
    const cancelled = new Date(p['Cancellation Date']).getTime();
    const started = new Date(p['Candidate Start Date']).getTime();
    if (cancelled < started) return false;
  }
  return true;
}

function isPlacementCountedForLtgp(p: PlacementCacFields) {
  if (p.Status === 'Pending') return false;
  if (!['Live', 'Completed', 'End'].includes(p.Status ?? '')) return false;
  if (!p['Total Amount']) return false;
  if (p['Cancellation Date'] && p['Candidate Start Date']) {
    const cancelled = new Date(p['Cancellation Date']).getTime();
    const started = new Date(p['Candidate Start Date']).getTime();
    if (cancelled < started) return false;
  }
  return true;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

type CallBookingFields = {
  Created?: string;
  'Meeting Link'?: string;
  'Call Booked'?: string;
  'Booked At'?: string;
};

// Calls booked = Client Paid Ads rows with a booked meeting, counted by the date the
// booking was made (Booked At, from Calendly), whatever happened after (no-shows still
// count). Rows without a Booked At fall back to the date the lead was created.
function countCallsBooked(rows: CallBookingFields[], from: number, to: number) {
  return rows.filter(r =>
    Boolean(r['Meeting Link']?.trim() || r['Call Booked']?.trim()) && isInPeriod(r['Booked At'] ?? r.Created, from, to)
  ).length;
}

function countCandidates(d: AcquisitionData, from: number, to: number) {
  const inWindow = d.candidates.filter(c => isInPeriod(c.Created, from, to));
  return { total: inWindow.length, qualified: inWindow.filter(d.isQualified).length };
}

type AcquisitionData = {
  mainClients: MainClientFields[];      // "Stand Up Recruitment" test record already excluded
  salesTranscripts: { Created?: string }[];
  candidates: CandidateLeadFields[];
  callBookings: CallBookingFields[];
  isQualified: (f: CandidateLeadFields) => boolean;
};

// Trades with an open JobAdder job (from the demand feed); null if the feed is down.
async function fetchOpenTrades(): Promise<string[] | null> {
  try {
    const res = await fetch('/api/marketing-demand');
    const body = res.ok ? await res.json() : null;
    return Array.isArray(body?.openTrades) ? body.openTrades : null;
  } catch {
    return null;
  }
}

// The one place every acquisition CAC is defined. Each tab reads its CAC from here.
function acquisitionCacs(
  d: AcquisitionData,
  from: number,
  to: number,
  meta: { clientSpend: number; candidateSpend: number },
): AcquisitionCacs & { clientAcquisitionCost: number; clientsWon: number } {
  const clientsWon = d.mainClients.filter(c => isInPeriod(c['Signed Date'], from, to)).length;
  const salesCalls = d.salesTranscripts.filter(t => isInPeriod(t.Created, from, to)).length;
  const callsBooked = countCallsBooked(d.callBookings, from, to);
  const { qualified } = countCandidates(d, from, to);
  const clientAcquisitionCost = meta.clientSpend + salesCalls * SALES_TIME_COST_PER_CALL;
  return {
    clientAcquisitionCost,
    clientsWon,
    cacPerSignedClient: clientsWon > 0 ? clientAcquisitionCost / clientsWon : 0,
    cacPerBookedCall: callsBooked > 0 ? meta.clientSpend / callsBooked : 0,
    cacPerQualifiedCandidate: qualified > 0 ? meta.candidateSpend / qualified : 0,
  };
}

async function fetchAcquisitionData(): Promise<AcquisitionData> {
  const [mainClients, salesTranscripts, candidates, callBookings, openTrades] = await Promise.all([
    fetchAllFromBase<MainClientFields>(CLIENTS_BASE_ID, MAIN_CLIENT_TABLE_ID, {}, ['Signed Date', 'Company Name']),
    fetchAllFromBase<{ Created?: string }>(CLIENTS_BASE_ID, SALES_TRANSCRIPT_TABLE_ID, {}, ['Created'])
      .catch(() => [] as { Created?: string }[]),
    fetchAllFromBase<CandidateLeadFields>(CANDIDATES_BASE_ID, CANDIDATES_TABLE_ID, {}, ['NZ Citizenship Status', 'Category', 'Created']),
    fetchAllFromBase<CallBookingFields>(CLIENTS_BASE_ID, CLIENTS_TABLE_ID, {}, ['Created', 'Meeting Link', 'Call Booked', 'Booked At']),
    fetchOpenTrades(),
  ]);
  return {
    mainClients: mainClients.filter(c => c['Company Name'] !== 'Stand Up Recruitment'),
    salesTranscripts, candidates, callBookings,
    isQualified: candidateQualifier(openTrades),
  };
}

export async function fetchCacKPIs(
  grossMarginPct: number = 0,
  jobBoardAdvertising90d: number = 0,
  prevJobBoardAdvertising90d: number = 0,
  audNzdMonthlyRates: Record<string, number> = {},
  opex90d?: Opex90d,
  prevOpex90d?: Opex90d,
  placementFeeLines: FeeLine[] = [],
): Promise<CacKPIs> {
  if (!CLIENTS_BASE_ID || !CANDIDATES_BASE_ID) throw new Error('CAC credentials not configured');

  const [allMainClientsRaw, allPlacements, acquisition, metaResult, prevMetaResult] = await Promise.all([
    fetchAllWithIdsFromBase<MainClientFields>(CLIENTS_BASE_ID, MAIN_CLIENT_TABLE_ID),
    fetchAllFromBase<PlacementCacFields>(CLIENTS_BASE_ID, PLACEMENTS_TABLE_ID),
    fetchAcquisitionData(),
    fetchMetaSpendByFrame('30d').catch(() => ({ candidateSpend: 0, clientSpend: 0 })),
    fetchMetaSpendPrevPeriod('30d').catch(() => null),
  ]);

  // Exclude the "Stand Up Recruitment" test record from every client-based count.
  const allMainClients = allMainClientsRaw.filter(c => c.fields['Company Name'] !== 'Stand Up Recruitment');

  const now = Date.now();
  const start = now - FINANCE_CAC_DAYS * 86_400_000;
  const prevEnd = start;
  const prevStart = prevEnd - FINANCE_CAC_DAYS * 86_400_000;

  const cur = acquisitionCacs(acquisition, start, now, metaResult);
  const cacPerSignedClient = cur.cacPerSignedClient;
  const cacPerQualifiedCandidate = cur.cacPerQualifiedCandidate;

  // Job Board Advertising (Xero Opex account, 100% AUS, trailing 30 days) comes from
  // the n8n Finance webhook's jobBoardAdvertising90d field — its own advertising/
  // ausAdvertising fields are FY-to-date and cover the wrong period for this window.
  const placementsInWindow = allPlacements.filter(p => isPlacementCountedForCac(p, start, now)).length;
  const placementCac = placementsInWindow > 0
    ? (cur.clientAcquisitionCost + metaResult.candidateSpend + jobBoardAdvertising90d) / placementsInWindow
    : 0;
  // Fully loaded CACs (Marketing tab): Meta + job boards + Les's sales time + the recruiters' pay.
  const loaded = (
    c: { clientSpend: number; candidateSpend: number }, clientsWon: number, placements: number, jba: number, o?: Opex90d,
  ) => {
    const clientCost = c.clientSpend + SALES_COST_WINDOW;
    const client = clientsWon > 0 ? clientCost / clientsWon : 0;
    // No payroll data → no candidate/placement CAC, rather than a guess.
    if (o?.recruiterPay == null) return { client, candidate: null, placement: null };
    const candidateCost = c.candidateSpend + jba + o.recruiterPay * RECRUITER_ACQUISITION_SHARE;
    return {
      client,
      candidate: placements > 0 ? candidateCost / placements : 0,
      placement: placements > 0 ? (clientCost + candidateCost) / placements : 0,
    };
  };
  const curLoaded = loaded(metaResult, cur.clientsWon, placementsInWindow, jobBoardAdvertising90d, opex90d);
  let prevLoaded: { client: number | null; candidate: number | null; placement: number | null } = { client: null, candidate: null, placement: null };

  const hasPrevPeriod = prevMetaResult !== null;
  let prevCacPerSignedClient = 0;
  let prevPlacementCac = 0;
  let prevCacPerQualifiedCandidate = 0;
  if (prevMetaResult) {
    const prev = acquisitionCacs(acquisition, prevStart, prevEnd, prevMetaResult);
    prevCacPerSignedClient = prev.cacPerSignedClient;
    prevCacPerQualifiedCandidate = prev.cacPerQualifiedCandidate;

    const prevPlacementsInWindow = allPlacements.filter(
      p => isPlacementCountedForCac(p, prevStart, prevEnd)
    ).length;
    prevPlacementCac = prevPlacementsInWindow > 0
      ? (prev.clientAcquisitionCost + prevMetaResult.candidateSpend + prevJobBoardAdvertising90d) / prevPlacementsInWindow
      : 0;
    prevLoaded = loaded(prevMetaResult, prev.clientsWon, prevPlacementsInWindow, prevJobBoardAdvertising90d, prevOpex90d);
  }

  // ── CAC card deltas: last 30 days vs the prior 30 days, as a % change ──────
  const pctChange = (cur: number, prev: number) => (prev > 0 ? ((cur - prev) / prev) * 100 : null);
  const cacPerSignedClientDeltaPct = hasPrevPeriod ? pctChange(cacPerSignedClient, prevCacPerSignedClient) : null;
  const placementCacDeltaPct = hasPrevPeriod ? pctChange(placementCac, prevPlacementCac) : null;
  const cacPerQualifiedCandidateDeltaPct = hasPrevPeriod ? pctChange(cacPerQualifiedCandidate, prevCacPerQualifiedCandidate) : null;

  // ── LTGP / LTGP:CAC ──────────────────────────────────────────────────────────
  // One group of clients for both sides: signed 1 Apr → cohortEnd. Cohort clients are joined to
  // their placements via Placements' "Company ID" linked-record field.
  const cohortStart = new Date('2026-04-01').getTime();
  const placementsByClientId = new Map<string, { p: PlacementCacFields; feeNZD: number }[]>();
  for (const p of allPlacements) {
    if (!isPlacementCountedForLtgp(p)) continue;
    // What Xero actually charged, else the agreed fee. No Xero line means a free replacement
    // or a finished placement never billed: not a paid placement.
    const fee = actualFeeAud({ candidate: p['Candidate Name'] ?? '', company: p['Company Name']?.[0] ?? '', status: p.Status ?? '', agreedFee: p['Total Amount'] ?? 0 }, placementFeeLines);
    if (fee == null && (p.Replacement?.trim() || ['Completed', 'End'].includes(p.Status ?? ''))) continue;
    // Calculation Rules 3.2 step 4: monthly average AUD→NZD rate for the month the candidate started.
    const rate = audNzdMonthlyRates[(p['Candidate Start Date'] ?? '').slice(0, 7)] ?? AUD_TO_NZD_APPROX;
    const feeNZD = (fee ?? p['Total Amount'] ?? 0) * rate;
    for (const clientId of p['Company ID'] ?? []) {
      if (!placementsByClientId.has(clientId)) placementsByClientId.set(clientId, []);
      placementsByClientId.get(clientId)!.push({ p, feeNZD });
    }
  }

  // LTGP = average fees × AUS gross margin per paying client (every AUS Cost of Sales account comes off in the margin).
  // CAC per paying client = what it cost to win this same group (client Meta + Les's sales time) ÷ its paying clients.
  const unitEconomics = (end: number, metaClientSpend: number) => {
    const cohort = allMainClients.filter(c => isInPeriod(c.fields['Signed Date'], cohortStart, end));
    const paying = cohort.map(c => placementsByClientId.get(c.id)).filter(l => l?.length) as { feeNZD: number }[][];
    const ltgp = paying.length
      ? paying.reduce((s, l) => s + l.reduce((a, x) => a + x.feeNZD, 0), 0) * (grossMarginPct / 100) / paying.length
      : null;
    const acquisitionCost = metaClientSpend + SALES_COST_PER_WEEK * ((end - cohortStart) / (7 * 86_400_000));
    const costPerPlacedClient = paying.length ? acquisitionCost / paying.length : null;
    return { cohort, paying, ltgp, acquisitionCost, costPerPlacedClient, ltgpToCac: ltgp != null && costPerPlacedClient ? ltgp / costPerPlacedClient : null };
  };
  const cohortEnd = now - CAC_WINDOW_DAYS * 86_400_000;
  const prevCohortEnd = cohortEnd - FINANCE_CAC_DAYS * 86_400_000;
  const since = nzDate(cohortStart);
  const [cohortMeta, prevCohortMeta] = await Promise.all([
    fetchMetaSpendRange({ since, until: nzDate(cohortEnd) }).catch(() => null),
    fetchMetaSpendRange({ since, until: nzDate(prevCohortEnd) }).catch(() => null),
  ]);
  // No Meta data → no ratio, rather than a CAC without its ad spend.
  const ue = unitEconomics(cohortEnd, cohortMeta?.clientSpend ?? 0);
  const prevUe = prevCohortMeta ? unitEconomics(prevCohortEnd, prevCohortMeta.clientSpend) : null;
  const ltgp = ue.ltgp;
  const cohortSize = ue.cohort.length;
  const placedClientCount = ue.paying.length;
  const placementRate = cohortSize > 0 ? placedClientCount / cohortSize : 0;
  const costPerPlacedClient = cohortMeta ? ue.costPerPlacedClient : null;
  const ltgpToCac = cohortMeta ? ue.ltgpToCac : null;

  return {
    cacPerSignedClient,
    placementCac,
    hasPrevPeriod,
    prevCacPerSignedClient,
    prevPlacementCac,
    cacPerQualifiedCandidate,
    prevCacPerQualifiedCandidate,
    clientCacLoaded: curLoaded.client,
    prevClientCacLoaded: prevLoaded.client,
    candidateCacLoaded: curLoaded.candidate,
    prevCandidateCacLoaded: prevLoaded.candidate,
    placementCacLoaded: curLoaded.placement,
    prevPlacementCacLoaded: prevLoaded.placement,
    ltgp,
    grossMarginPct,
    placementRate,
    cohortAcquisitionCost: ue.acquisitionCost,
    costPerPlacedClient,
    ltgpToCac,
    prevLtgpToCac: prevUe?.ltgpToCac ?? null,
    cohortEnd: nzDate(cohortEnd),
    cohortSize,
    placedClientCount,
    cacPerSignedClientDeltaPct,
    placementCacDeltaPct,
    cacPerQualifiedCandidateDeltaPct,
  };
}

// ─── Marketing tab (month view) ───────────────────────────────────────────────
function handoffTotals(
  d: AcquisitionData,
  range: { since: string; until: string },
  spend: { client: number; candidate: number },
): HandoffTotals {
  const { from, to } = toMs(range);
  const callsBooked = countCallsBooked(d.callBookings, from, to);
  const { total, qualified } = countCandidates(d, from, to);
  return {
    callsBooked,
    qualifiedCandidates: qualified,
    totalCandidates: total,
    qualRate: total > 0 ? (qualified / total) * 100 : 0,
    costPerBookedCall: callsBooked > 0 ? spend.client / callsBooked : 0,
    costPerQualifiedCandidate: qualified > 0 ? spend.candidate / qualified : 0,
  };
}

/**
 * Everything the Marketing tab needs for one month: paid (Meta-reported), handoff
 * (our own systems), and the trailing-90 CACs as of the window's last day vs the
 * same day last month, all via acquisitionCacs, never recalculated here.
 */
export async function fetchMarketingMonth(w: MonthWindow): Promise<MarketingMonth> {
  if (!CLIENTS_BASE_ID || !CANDIDATES_BASE_ID) throw new Error('Marketing credentials not configured');
  const cacCur = trailingDays(w.cur.until, CAC_WINDOW_DAYS);
  const cacPrev = trailingDays(w.prev.until, CAC_WINDOW_DAYS);
  const months = last12Months(w.month, w.cur.until);

  const [data, paidCur, paidPrev, spend90Cur, spend90Prev, monthly] = await Promise.all([
    fetchAcquisitionData(),
    fetchMetaPaidRange(w.cur),
    fetchMetaPaidRange(w.prev),
    fetchMetaSpendRange(cacCur),
    fetchMetaSpendRange(cacPrev),
    fetchMetaSpendMonthly({ since: months[0].since, until: w.cur.until }),
  ]);

  const cac = (range: { since: string; until: string }, spend: { clientSpend: number; candidateSpend: number }) => {
    const { from, to } = toMs(range);
    const { cacPerSignedClient, cacPerBookedCall, cacPerQualifiedCandidate } = acquisitionCacs(data, from, to, spend);
    return { cacPerSignedClient, cacPerBookedCall, cacPerQualifiedCandidate };
  };

  const qualifiedByTrade = new Map<string, number>();
  const { from, to } = toMs(w.cur);
  for (const c of data.candidates) {
    if (!isInPeriod(c.Created, from, to) || !data.isQualified(c)) continue;
    const trade = tradeOf(c.Category) ?? c.Category!.trim();
    qualifiedByTrade.set(trade, (qualifiedByTrade.get(trade) ?? 0) + 1);
  }

  return {
    paid: { cur: paidCur, prev: paidPrev },
    qualifiedByTrade: [...qualifiedByTrade].map(([trade, count]) => ({ trade, count })).sort((a, b) => b.count - a.count),
    cac: { cur: cac(cacCur, spend90Cur), prev: cac(cacPrev, spend90Prev) },
    handoff: {
      cur: handoffTotals(data, w.cur, { client: paidCur.client.spend, candidate: paidCur.candidate.spend }),
      prev: handoffTotals(data, w.prev, { client: paidPrev.client.spend, candidate: paidPrev.candidate.spend }),
    },
    spendSeries: months.map(m => ({
      key: m.key, label: m.label,
      client: monthly[m.key]?.client ?? 0,
      candidate: monthly[m.key]?.candidate ?? 0,
    })),
    handoffSeries: months.map(m => {
      const spend = { client: monthly[m.key]?.client ?? 0, candidate: monthly[m.key]?.candidate ?? 0 };
      const h = handoffTotals(data, m, spend);
      return {
        key: m.key, label: m.label,
        callsBooked: h.callsBooked, qualifiedCandidates: h.qualifiedCandidates,
        costPerBookedCall: h.costPerBookedCall, costPerQualifiedCandidate: h.costPerQualifiedCandidate,
      };
    }),
  };
}

// ─── Sales tab (month view) ───────────────────────────────────────────────────
type SalesCallFields = {
  Status?: string; 'Call Booked'?: string; 'Company Name'?: string;
  Trade?: string; Location?: string; Source?: string; Salesperson?: unknown;
};
type SalesTobFields = {
  'Company Name'?: string; 'TOB Status'?: string; 'Sent Date'?: string; 'Signed Date'?: string; Salesperson?: unknown;
  'Lost Reason'?: string;
};

const NO_TOB_OUTCOMES = ['Closed', 'No Show', 'Not a Fit', 'Waitlist'];
const SIGNED_TOB = ['Moved To Main Client', 'Signed'];
const STALE_DAYS = 14;
const DEFAULT_SALESPERSON = 'Les';

// Requests not-yet-created fields (Salesperson, Lost Reason), dropping any Airtable doesn't know.
async function fetchWithOptional<T>(tableId: string, fields: string[], optional: string[] = ['Salesperson']): Promise<T[]> {
  try {
    return await fetchAllFromBase<T>(CLIENTS_BASE_ID, tableId, {}, [...fields, ...optional]);
  } catch (e) {
    const msg = (e as Error).message;
    if (!optional.length || !/unknown field/i.test(msg)) throw e;
    const left = optional.filter(f => !msg.includes(f));
    return fetchWithOptional<T>(tableId, fields, left.length < optional.length ? left : []);
  }
}

/** NZ calendar day of a call: ISO datetimes, or older D/M/YYYY text (day first). */
function callDay(v?: string): string | null {
  if (!v) return null;
  const dmy = v.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : nzDate(t);
}

const inDays = (day: string | null | undefined, r: DayRange) => Boolean(day) && day! >= r.since && day! <= r.until;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

// Duplicate CRM companies ("Formtech Construction" twice) count once.

const salespersonOf = (v: unknown): string => {
  const name = typeof v === 'object' && v !== null ? (v as { name?: string }).name : v;
  return typeof name === 'string' && name.trim() ? name.trim() : DEFAULT_SALESPERSON;
};

function uniqueByCompany<T extends { 'Company Name'?: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r, i) => {
    const k = companyKey(r['Company Name'], `#${i}`);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Everything the Sales tab needs for one month: booked call → signed ToB, in NZ days.
 * Calls come from Client Paid Ads (paid source, by call date); ToBs from the CRM (all
 * sources). Open ToBs are a snapshot as of today whatever month is selected.
 */
export async function fetchSalesMonth(w: MonthWindow): Promise<SalesMonth> {
  if (!CLIENTS_BASE_ID) throw new Error('Sales credentials not configured');
  const cacCur = trailingDays(w.cur.until, CAC_WINDOW_DAYS);
  const cacPrev = trailingDays(w.prev.until, CAC_WINDOW_DAYS);

  const [callRows, tobRows, cac] = await Promise.all([
    fetchWithOptional<SalesCallFields>(CLIENTS_TABLE_ID, ['Status', 'Call Booked', 'Company Name', 'Trade', 'Location', 'Source']),
    fetchWithOptional<SalesTobFields>(CRM_TABLE_ID, ['Company Name', 'TOB Status', 'Sent Date', 'Signed Date'], ['Salesperson', 'Lost Reason']),
    // CAC per Signed Client is read from the shared acquisitionCacs, never recalculated here.
    (CANDIDATES_BASE_ID
      ? Promise.all([fetchAcquisitionData(), fetchMetaSpendRange(cacCur), fetchMetaSpendRange(cacPrev)]).then(([data, sCur, sPrev]) => {
          const at = (r: DayRange, s: { clientSpend: number; candidateSpend: number }) => {
            const { from, to } = toMs(r);
            return acquisitionCacs(data, from, to, s).cacPerSignedClient;
          };
          return { cur: at(cacCur, sCur), prev: at(cacPrev, sPrev) };
        })
      : Promise.resolve(null)
    ).catch(() => null),
  ]);

  // Client Paid Ads also holds a few referral / DM leads; only paid-ad calls count (blank = paid).
  const calls = callRows
    .filter(r => !r.Source || r.Source === 'Paid Ads')
    .map(r => ({ ...r, day: callDay(r['Call Booked']), who: salespersonOf(r.Salesperson) }))
    .filter(r => r.day);
  const tobs = tobRows.map(r => ({
    ...r,
    sentDay: r['Sent Date'] ? nzDate(r['Sent Date']) : null,
    who: salespersonOf(r.Salesperson),
  }));

  // An outcome only counts as "recorded" once it shows up in this or last month's calls.
  const recentCalls = calls.filter(c => inDays(c.day, { since: w.prev.since, until: w.cur.until }));
  const tracked = (status: string) => recentCalls.some(c => c.Status === status);

  const funnel = (r: DayRange, who?: string): SalesFunnel => {
    const inCalls = calls.filter(c => inDays(c.day, r) && (!who || c.who === who));
    const count = (status: string) => inCalls.filter(c => c.Status === status).length;
    const outcome = (status: string) => (tracked(status) ? count(status) : null);
    const noShow = outcome('No Show');
    const mine = who ? tobs.filter(t => t.who === who) : tobs;
    return {
      callsBooked: inCalls.length,
      noShow,
      notFit: outcome('Closed'),   // Les: not a fit = showed but no ToB sent
      waitlist: outcome('Waitlist'),
      callsHeld: noShow == null ? null : inCalls.length - noShow,
      closedNoToB: inCalls.filter(c => NO_TOB_OUTCOMES.includes(c.Status ?? '')).length,
      paidTobs: count('Moved to CRM'),
      tobsSent: uniqueByCompany(mine.filter(t => inDays(t.sentDay, r))).length,
      signed: uniqueByCompany(mine.filter(t => SIGNED_TOB.includes(t['TOB Status'] ?? '') && inDays(t['Signed Date'], r))).length,
    };
  };

  // ── Open ToBs right now (one per company, the latest one sent) ──
  const today = nzDate(Date.now());
  const latestOpen = new Map<string, (typeof tobs)[number]>();
  tobs.forEach((t, i) => {
    const status = t['TOB Status'];
    if (!status || status === 'Closed' || SIGNED_TOB.includes(status) || !t.sentDay) return;
    const k = companyKey(t['Company Name'], `#${i}`);
    const prev = latestOpen.get(k);
    if (!prev || t.sentDay > prev.sentDay!) latestOpen.set(k, t);
  });
  const open = [...latestOpen.values()].map(t => ({ ...t, days: daysBetween(t.sentDay!, today) }));
  // "Waiting" clients have told us when they'll be back, so they're never stale.
  const isStale = (t: (typeof open)[number]) => t['TOB Status'] !== 'Waiting' && t.days > STALE_DAYS;
  const stage = (s: string) => open.filter(t => t['TOB Status'] === s && !isStale(t)).length;

  // ── By salesperson ──
  const names = new Set([DEFAULT_SALESPERSON]);
  calls.filter(c => inDays(c.day, w.cur)).forEach(c => names.add(c.who));
  tobs.filter(t => inDays(t.sentDay, w.cur)).forEach(t => names.add(t.who));
  open.forEach(t => names.add(t.who));
  const salespeople = [...names].map(name => {
    const f = funnel(w.cur, name), p = funnel(w.prev, name);
    const mine = open.filter(t => t.who === name);
    return {
      name, calls: f.callsBooked, noShow: f.noShow, notFit: f.notFit, sent: f.tobsSent, signed: f.signed, open: mine.length, stale: mine.filter(isStale).length,
      prev: { calls: p.callsBooked, noShow: p.noShow, notFit: p.notFit, sent: p.tobsSent, signed: p.signed },
    };
  });

  // ── Time to sign, for signings last month and this month ──
  const signWindow = { since: w.prev.since, until: w.cur.until };
  const signDays = uniqueByCompany(tobs.filter(t => SIGNED_TOB.includes(t['TOB Status'] ?? '') && inDays(t['Signed Date'], signWindow) && t.sentDay))
    .map(t => Math.max(0, daysBetween(t.sentDay!, t['Signed Date']!)));

  // ── Why they didn't sign: unsigned ToBs sent this month with a Lost Reason, biggest first ──
  const reasons = new Map<string, number>();
  uniqueByCompany(tobs.filter(t => t['Lost Reason'] && !SIGNED_TOB.includes(t['TOB Status'] ?? '') && inDays(t.sentDay, w.cur)))
    .forEach(t => reasons.set(t['Lost Reason']!, (reasons.get(t['Lost Reason']!) ?? 0) + 1));

  // ── Waitlist: clients currently waiting for candidates, by trade and town ──
  const waiting = callRows.filter(r => r.Status === 'Waitlist');
  const byTradeTown = new Map<string, { trade: string; town: string; count: number }>();
  waiting.forEach(r => {
    const trade = r.Trade?.trim() || 'Unknown trade';
    const town = r.Location?.trim() || 'Unknown town';
    const k = `${trade.toLowerCase()}|${town.toLowerCase()}`;
    const row = byTradeTown.get(k) ?? { trade, town, count: 0 };
    row.count++;
    byTradeTown.set(k, row);
  });

  return {
    cur: funnel(w.cur),
    prev: funnel(w.prev),
    salespeople,
    open: {
      total: open.length,
      // Over 14 days is its own bucket, so each ToB is counted once.
      stages: {
        sent: stage('Sent') + stage('Sending') + stage('Response'),
        waiting: stage('Waiting'),
        fu1: stage('Follow Up #1'),
        fu23: stage('Follow Up #2') + stage('Follow Up #3') + stage('Follow Up #4'),
        over14: open.filter(isStale).length,
      },
      stale: open.filter(isStale).length,
      list: [...open].sort((a, b) => b.days - a.days)
        .map(t => ({ company: t['Company Name']?.trim() || '(no name)', stage: t['TOB Status']!, days: t.days, who: t.who })),
    },
    timeToSign: {
      label: `${w.prevShortLabel}–${w.shortLabel}`,
      total: signDays.length,
      median: median(signDays),
      within7: signDays.filter(d => d <= 7).length,
      max: signDays.length ? Math.max(...signDays) : 0,
    },
    waitlist: waiting.length
      ? { count: waiting.length, rows: [...byTradeTown.values()].sort((a, b) => b.count - a.count) }
      : null,
    cac,
    lostReasons: [...reasons].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    series: last12Months(w.month, w.cur.until).map(m => {
      const f = funnel(m);
      return { key: m.key, label: m.label, signed: f.signed, sent: f.tobsSent, signRate: f.tobsSent > 0 ? (f.signed / f.tobsSent) * 100 : null };
    }),
  };
}
