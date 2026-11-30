import { useState } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  fetchRecruiterKPIs,
  fetchAusPlacements,
  fetchScheduledInvoices,
  fetchCacKPIs,
  fetchMarketingMonth,
  fetchSalesMonth,
  fetchClientPlacements,
  fetchPlacementFees,
  AUD_TO_NZD_APPROX,
} from '../services/airtable';
import type { Opex90d } from '../services/airtable';
import type { FeeLine } from '../lib/placementFees';
import { fetchClientInvoices, hasClientInvoicesCredentials } from '../services/clientInvoices';
import { fetchXeroFinanceData, hasXeroCredentials } from '../services/xero';
import { fetchMetaSpendByFrame, fetchMetaCampaignBreakdown, fetchMetaAdBreakdown, fetchMetaAdSetDaily } from '../services/metaAds';
import { fetchVoiceCallKPIs } from '../services/voiceCalls';
import { fetchJobAdderStageKPIs, hasJobAdderStageCredentials } from '../services/jobadderStages';
import { fetchJobAging, hasOpenJobsCredentials } from '../services/jobadderJobs';
import { fetchStageCohorts, hasStageCohortCredentials } from '../services/stageCohorts';
import { fetchRetentionPlacements, hasRetentionCredentials } from '../services/jobadderRetention';
import { fetchLeaderboardPlacements, hasLeaderboardCredentials } from '../services/jobadderLeaderboard';
import { fetchFirstSubmitKPIs, hasFirstSubmitCredentials } from '../services/firstSubmit';
import { monthWindow, nzDate, addDays } from '../lib/nzTime';
import type { DemandSignals } from '../lib/demand';
import {
  DEFAULT_PLAN_SETTINGS, placementPlan, liveFallOver, grossProfitPerPlacement, avgMonthlyCosts, planYearToDate, type PlacementPlan,
} from '../lib/placementPlan';
import type { TimeFrame, LTGPFrame, OrganicMonth, MarketingSettings, SalesSettings, RecruitmentSettings, OverviewSettings, RetentionSettings } from '../types';

const hasAirtableKey    = Boolean(import.meta.env.VITE_AIRTABLE_API_KEY);
const hasClientsBase    = Boolean(import.meta.env.VITE_AIRTABLE_CLIENTS_BASE_ID);
const hasCandidatesBase = Boolean(import.meta.env.VITE_AIRTABLE_CANDIDATES_BASE_ID);

export const hasSalesCredentials      = hasAirtableKey && hasClientsBase;
export const hasMarketingCredentials  = hasAirtableKey && hasClientsBase && hasCandidatesBase && Boolean(import.meta.env.VITE_META_TOKEN);
export const hasRecruitCredentials    = hasAirtableKey && hasCandidatesBase && hasClientsBase;

export function useRecruiterKPIs(frame: TimeFrame = 'month') {
  return useQuery({
    queryKey: ['recruitment', frame],
    queryFn: () => fetchRecruiterKPIs(frame),
    enabled: hasRecruitCredentials,
    placeholderData: keepPreviousData,
  });
}

export function useVoiceCallKPIs(frame: TimeFrame = 'month') {
  return useQuery({
    queryKey: ['recruitment-voice-calls', frame],
    queryFn: () => fetchVoiceCallKPIs(frame),
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000, // endpoint data changes a few times an hour; proxy caches 5 min
    retry: 1,
  });
}

export function useJobAdderStageKPIs(frame: TimeFrame = 'month') {
  return useQuery({
    queryKey: ['recruitment-jobadder-stages', frame],
    queryFn: () => fetchJobAdderStageKPIs(frame),
    enabled: hasJobAdderStageCredentials,
    placeholderData: keepPreviousData,
  });
}

export function useStageCohorts(frame: TimeFrame = 'month') {
  return useQuery({
    queryKey: ['recruitment-stage-cohorts', frame],
    queryFn: () => fetchStageCohorts(frame),
    enabled: hasStageCohortCredentials,
    placeholderData: keepPreviousData,
    staleTime: 10 * 60_000, // the table behind it refreshes hourly
  });
}

export function useJobAging() {
  return useQuery({
    queryKey: ['job-aging'],
    queryFn: fetchJobAging,
    enabled: hasOpenJobsCredentials,
  });
}

export function useFirstSubmitKPIs() {
  return useQuery({
    queryKey: ['first-submit'],
    queryFn: fetchFirstSubmitKPIs,
    enabled: hasFirstSubmitCredentials,
    staleTime: 10 * 60_000, // webhook pages through every submit note in JobAdder (~20s)
  });
}

export function useLeaderboardPlacements() {
  return useQuery({
    queryKey: ['leaderboard-placements'],
    queryFn: fetchLeaderboardPlacements,
    enabled: hasLeaderboardCredentials,
    retry: 1,
  });
}

export function useRetentionPlacements() {
  return useQuery({
    queryKey: ['retention-placements'],
    queryFn: fetchRetentionPlacements,
    enabled: hasRetentionCredentials,
    staleTime: 10 * 60_000, // webhook reads every placement's detail and notes from JobAdder (~50s)
    retry: 1,               // each retry is a full run against JobAdder's rate limit; don't stack them
  });
}

// ─── Clients scorecard ────────────────────────────────────────────────────────
export function useClientPlacements() {
  return useQuery({
    queryKey: ['client-placements'],
    queryFn: fetchClientPlacements,
    enabled: hasSalesCredentials,
    staleTime: 10 * 60_000,
  });
}

export function useClientInvoices() {
  return useQuery({
    queryKey: ['client-invoices'],
    queryFn: fetchClientInvoices,
    enabled: hasClientInvoicesCredentials,
    staleTime: 10 * 60_000, // webhook pages through every AU invoice in Xero
  });
}

export function useXeroFinanceData() {
  return useQuery({
    queryKey: ['finance-xero'],
    queryFn: fetchXeroFinanceData,
    enabled: hasXeroCredentials,
  });
}

export function useAusPlacements() {
  return useQuery({
    queryKey: ['finance-aus-placements'],
    queryFn: fetchAusPlacements,
  });
}

export function useScheduledInvoices() {
  return useQuery({
    queryKey: ['finance-scheduled-invoices'],
    queryFn: fetchScheduledInvoices,
  });
}

export const hasMetaCredentials = Boolean(import.meta.env.VITE_META_TOKEN);

export function useMetaAusSpend(frame: LTGPFrame = '30d') {
  return useQuery({
    queryKey: ['meta-aus-spend', frame],
    queryFn: () => fetchMetaSpendByFrame(frame),
    enabled: hasMetaCredentials,
    placeholderData: keepPreviousData,
  });
}

export const hasCacCredentials = hasAirtableKey && hasClientsBase;

export function useCacKPIs(grossMarginPct?: number, jobBoardAdvertising90d?: number, prevJobBoardAdvertising90d?: number, audNzdMonthlyRates?: Record<string, number>, opex90d?: Opex90d, prevOpex90d?: Opex90d, placementFeeLines?: FeeLine[]) {
  return useQuery({
    queryKey: ['cac', grossMarginPct ?? 0, jobBoardAdvertising90d ?? 0, prevJobBoardAdvertising90d ?? 0, audNzdMonthlyRates ?? {}, opex90d ?? null, prevOpex90d ?? null, placementFeeLines ?? null],
    queryFn: () => fetchCacKPIs(grossMarginPct, jobBoardAdvertising90d, prevJobBoardAdvertising90d, audNzdMonthlyRates, opex90d, prevOpex90d, placementFeeLines),
    enabled: hasCacCredentials,
    placeholderData: keepPreviousData,
  });
}

// ─── Marketing tab (month view) ───────────────────────────────────────────────
export function useMarketingMonth(month: string) {
  return useQuery({
    queryKey: ['marketing-month', month],
    queryFn: () => fetchMarketingMonth(monthWindow(month)),
    enabled: hasMarketingCredentials,
    placeholderData: keepPreviousData,
  });
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({ error: `${url} returned ${res.status}` }));
  if (!res.ok) throw new Error(body.error ?? `${url} returned ${res.status}`);
  return body as T;
}

export function useOrganicMonth(month: string) {
  return useQuery({
    queryKey: ['marketing-organic', month],
    queryFn: () => getJson<OrganicMonth>(`/api/organic?month=${month}`),
    placeholderData: keepPreviousData,
    staleTime: 15 * 60_000,
    retry: 1,
  });
}

export function useMarketingSettings() {
  return useQuery({
    queryKey: ['marketing-settings'],
    queryFn: () => getJson<MarketingSettings & { error?: string }>('/api/marketing-settings'),
    retry: 1,
  });
}

export function useSaveMarketingSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ settings, adminPassword }: { settings: MarketingSettings; adminPassword: string }) =>
      getJson<MarketingSettings>('/api/marketing-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-admin-password': adminPassword },
        body: JSON.stringify(settings),
      }),
    onSuccess: data => qc.setQueryData(['marketing-settings'], data),
  });
}

// ─── Sales tab (month view) ───────────────────────────────────────────────────
export function useSalesMonth(month: string) {
  return useQuery({
    queryKey: ['sales-month', month],
    queryFn: () => fetchSalesMonth(monthWindow(month)),
    enabled: hasSalesCredentials,
    placeholderData: keepPreviousData,
  });
}

export function useSalesSettings() {
  return useQuery({
    queryKey: ['sales-settings'],
    queryFn: () => getJson<SalesSettings & { error?: string }>('/api/sales-settings'),
    retry: 1,
  });
}

export function useSaveSalesSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ settings, adminPassword }: { settings: SalesSettings; adminPassword: string }) =>
      getJson<SalesSettings>('/api/sales-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-admin-password': adminPassword },
        body: JSON.stringify(settings),
      }),
    onSuccess: data => qc.setQueryData(['sales-settings'], data),
  });
}

export function useRecruitmentSettings() {
  return useQuery({
    queryKey: ['recruitment-settings'],
    queryFn: () => getJson<RecruitmentSettings & { error?: string }>('/api/recruitment-settings'),
    retry: 1,
  });
}

export function useSaveRecruitmentSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ settings, adminPassword }: { settings: RecruitmentSettings; adminPassword: string }) =>
      getJson<RecruitmentSettings>('/api/recruitment-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-admin-password': adminPassword },
        body: JSON.stringify(settings),
      }),
    onSuccess: data => qc.setQueryData(['recruitment-settings'], data),
  });
}

export function useRetentionSettings() {
  return useQuery({
    queryKey: ['retention-settings'],
    queryFn: () => getJson<RetentionSettings & { error?: string }>('/api/retention-settings'),
    retry: 1,
  });
}

export function useSaveRetentionSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ settings, adminPassword }: { settings: RetentionSettings; adminPassword: string }) =>
      getJson<RetentionSettings>('/api/retention-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-admin-password': adminPassword },
        body: JSON.stringify(settings),
      }),
    onSuccess: data => qc.setQueryData(['retention-settings'], data),
  });
}

// ─── Overview ─────────────────────────────────────────────────────────────────
export function useOverviewSettings() {
  return useQuery({
    queryKey: ['overview-settings'],
    queryFn: () => getJson<OverviewSettings & { error?: string }>('/api/overview-settings'),
    retry: 1,
  });
}

export function useSaveOverviewSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ settings, adminPassword }: { settings: Omit<OverviewSettings, 'confirmedAt'>; adminPassword: string }) =>
      getJson<OverviewSettings>('/api/overview-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-admin-password': adminPassword },
        body: JSON.stringify(settings),
      }),
    onSuccess: data => qc.setQueryData(['overview-settings'], data),
  });
}

export function usePlacementFees() {
  return useQuery({
    queryKey: ['placement-fees'],
    queryFn: fetchPlacementFees,
    enabled: hasSalesCredentials,
    staleTime: 10 * 60_000,
  });
}

/** The annual placement plan every tab reads. Until the live fall-over rate loads (Retention webhook, ~25s) it uses the planned rate. */
export function usePlacementPlan(): { plan: PlacementPlan; ytd: ReturnType<typeof planYearToDate> | null } {
  const { data: settings } = useOverviewSettings();
  const ret = useRetentionPlacements();
  const fees = usePlacementFees();
  const fin = useXeroFinanceData();
  const s = { ...DEFAULT_PLAN_SETTINGS, ...(settings?.planAnnualPlacements ? settings : {}) };
  const [today] = useState(() => nzDate(Date.now())); // page load date
  const plan = placementPlan(s, {
    fallOver: ret.data ? liveFallOver(ret.data, today) : null,
    gp: fees.data ? grossProfitPerPlacement(fees.data, fin.data?.audNzdMonthlyRates, today, AUD_TO_NZD_APPROX, fin.data?.placementFeeLines) : null,
    costs: fin.data ? avgMonthlyCosts(fin.data.monthlyTrend) : null,
  });
  return { plan, ytd: ret.data ? planYearToDate(ret.data, s, today) : null };
}

/** Campaign table + per-ad rows for the Paid lane drill-down; only fetched once opened. */
export function useMetaBreakdown(month: string, enabled: boolean) {
  return useQuery({
    queryKey: ['marketing-breakdown', month],
    queryFn: async () => {
      const w = monthWindow(month);
      const [campaigns, ads] = await Promise.all([fetchMetaCampaignBreakdown(w.cur, w.prev), fetchMetaAdBreakdown(w.cur)]);
      return { campaigns, ads };
    },
    enabled: enabled && hasMetaCredentials,
    staleTime: 10 * 60_000,
  });
}

/** Daily spend and results per ad set for the last 17 days (3-day check + 14-day normal). */
export function useMetaAdSets() {
  return useQuery({
    queryKey: ['meta-adsets'],
    queryFn: async () => {
      const today = nzDate(Date.now());
      return { today, rows: await fetchMetaAdSetDaily({ since: addDays(today, -16), until: today }) };
    },
    enabled: hasMetaCredentials,
    staleTime: 10 * 60_000,
  });
}

/** Demand signals (JobAdder open jobs + Ready To Go folder, trades from Airtable), via the server function. */
export function useMarketingDemand() {
  return useQuery({
    queryKey: ['marketing-demand'],
    queryFn: () => getJson<DemandSignals>('/api/marketing-demand'),
    staleTime: 15 * 60_000,
    retry: 1,
  });
}
