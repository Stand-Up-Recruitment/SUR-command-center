// Retention tab maths (brief: Retention_Tab_Brief_Trung, 1 Dec 2026). Pure functions over the
// JobAdder placements returned by the n8n Retention webhook, shared by the Retention tab, Overview and MCP.
// One definition everywhere: placements grouped by START date (the guarantee clock), from 1 Oct 2026.
import { nzDate } from './nzTime.js';
import type { RetentionPlacement, RetentionSettings } from '../types';

export const GUARANTEE_DAYS = 112;            // 16 weeks, counted from the start date
export const WINDOW_START = '2026-10-01';
const DROP_OFF_STATUS_ID = 5177;              // "Placement drop off"
const FAMILY_FLAG_SHARE = 0.2;                // family/personal above this = used as a hiding spot
const EARLY_DAYS = 120;                       // about the 16-week guarantee (112 days)
const DANGER_WEEKS = [3, 12] as const;
const FORCE_AMBER_DAYS = 7;                   // check-in this many days overdue → amber
export const STICK_WEEKS = [4, 8, 16] as const;
export const STICK_TARGETS = [90, 85, 80] as const;
export const SMALL_SAMPLE = 3;                // fewer placements than this = grey, too small to judge
// shortcut: 35 days read off the mockup (fell 14 Nov → due 19 Dec); set from the ToB once Les confirms.
export const REPLACEMENT_DAYS = 35;
// shortcut: cadence is the brief's example (weekly weeks 1–4, then fortnightly); confirm with Rachel.
const checkInEvery = (week: number) => (week <= 4 ? 7 : 14);

export const DEFAULT_RETENTION_SETTINGS: RetentionSettings = { greenMax: 20, amberMax: 30 };

// ─── Rachel's labels (see docs/retention/labelling-guide.md) ──────────────────
export type ReasonOwner = 'Recruiter' | 'Sales' | 'Rachel';
export const REASONS: { name: string; stage: 'Pre' | 'Post' | 'Either'; owner: ReasonOwner; match: RegExp }[] = [
  { name: 'Cold feet / buy-in', stage: 'Pre', owner: 'Recruiter', match: /cold feet|buy-in/i },
  { name: 'Client pulled role', stage: 'Pre', owner: 'Sales', match: /client pulled/i },
  { name: 'Skills', stage: 'Post', owner: 'Recruiter', match: /skill/i },
  { name: 'Attitude', stage: 'Post', owner: 'Recruiter', match: /attitude/i },
  { name: 'Settling in', stage: 'Post', owner: 'Rachel', match: /settling/i },
  { name: 'Client quality', stage: 'Post', owner: 'Sales', match: /client quality/i },
  { name: 'Family / personal', stage: 'Either', owner: 'Rachel', match: /family|personal/i },
];
export const NO_REASON = 'No reason logged';
export const OWNERS: ReasonOwner[] = ['Recruiter', 'Sales', 'Rachel'];

/** "Key: value" line from a note, e.g. field(text, 'Reason'). */
function field(text: string, key: string): string | null {
  const m = text.match(new RegExp(`^[ \\t]*${key}[ \\t]*:[ \\t]*(.+)$`, 'im')); // same line only: an empty value must not take the next label
  return m ? m[1].trim() : null;
}

const LABEL_LINE = /^\s*(Reason|Stage|Signalled by|Signal date|Outcome|Amount lost|Replaces|Risk)\s*:/i;

/** Note text without its "Key: value" label lines. */
function freeText(text: string): string {
  return text.split('\n').filter(l => !LABEL_LINE.test(l)).join(' ').replace(/\s+/g, ' ').trim();
}

// ─── Dates (YYYY-MM-DD, NZ calendar days) ─────────────────────────────────────
const dayNum = (ymd: string) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / 86_400_000;
export const daysBetween = (from: string, to: string) => dayNum(to) - dayNum(from);
export const addDaysYmd = (ymd: string, n: number) => new Date((dayNum(ymd) + n) * 86_400_000).toISOString().slice(0, 10);
/** Week of employment: days 0–6 after the start date are week 1. */
const weekOf = (start: string, day: string) => Math.floor(daysBetween(start, day) / 7) + 1;

// ─── Per-placement facts ──────────────────────────────────────────────────────
export type Risk = 'red' | 'amber' | 'green';

export interface PlacementFacts {
  p: RetentionPlacement;
  owner: string;               // recruiter who owns the placement (falls back to the record's creator)
  started: boolean;            // start date on or before today
  dropped: boolean;
  stage: 'pre' | 'post' | null; // for drop-offs only
  dropDate: string | null;     // date the drop-off status was set
  problemDate: string | null;  // first At Risk / Dropoff Reason / drop-off status
  reason: string | null;       // one of REASONS, else the note's own reason text; null if none logged
  reasonFull: string | null;   // the Dropoff Reason note as written: its Reason line plus any free text
  atRisk: { date: string; by: string; issue: string } | null;
  checkIn: { date: string; risk: Risk | null; note: string } | null; // latest check-in note (Week N / Day N / Pre Departure / Check-in)
  feeOutcome: { outcome: string; amountLost: number } | null;
  replaces: number | null;     // this placement replaces that placementId
  guaranteeEnd: string | null;
}

const isStatusTo = (text: string, status: string) => new RegExp(`\\bto ${status}\\b`, 'i').test(text);
// Check-ins are logged as "Pre Departure", "Day 1", "Week 1"…"Week 16" (or "Check-in") notes; the n8n webhook keeps the same types.
const CHECK_IN_TYPE = /^(check-in|pre departure|day \d+|week \d+)$/i;
const notesOf = (p: RetentionPlacement, type: string) =>
  p.notes.filter(n => n.type.trim().toLowerCase() === type.toLowerCase()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

export function placementFacts(p: RetentionPlacement, today: string): PlacementFacts {
  const statusNotes = notesOf(p, 'Status change');
  const dropNote = statusNotes.find(n => isStatusTo(n.text, 'Placement drop off'));
  const dropped = p.statusId === DROP_OFF_STATUS_ID;
  const dropDate = dropped ? (dropNote ? nzDate(dropNote.createdAt) : today) : null;

  // Labels may be added to the original Dropoff Reason note or in a later one (backfill): the
  // latest labelled note wins; the earliest note dates when the problem was logged.
  const reasonNotes = notesOf(p, 'Dropoff Reason');
  const firstReasonNote = reasonNotes[0] ?? null;
  const reasonText = reasonNotes.map(n => field(n.text, 'Reason')).filter(Boolean).at(-1) ?? null;
  const reason = reasonText ? REASONS.find(r => r.match.test(reasonText))?.name ?? reasonText.replace(/\.$/, '') : null;
  const lastReasonNote = reasonNotes.at(-1);
  const reasonFull = [reasonText, lastReasonNote && freeText(lastReasonNote.text)].filter(Boolean).join(' — ') || null;

  // Pre-start = never reached Contract Live or a Week N status before the drop-off. "Stage: Pre-start"
  // on the Dropoff Reason note corrects Contract Live that the old calendar automation set.
  let stage: PlacementFacts['stage'] = null;
  if (dropped) {
    const reachedLive = statusNotes.some(n => isStatusTo(n.text, '(Contract Live|Week \\d+)') && (!dropNote || n.createdAt <= dropNote.createdAt));
    const forcedPre = reasonNotes.some(n => /pre/i.test(field(n.text, 'Stage') ?? ''));
    stage = reachedLive && !forcedPre ? 'post' : 'pre';
  }

  const riskNote = notesOf(p, 'At Risk')[0] ?? null;
  const atRisk = riskNote ? {
    date: field(riskNote.text, 'Signal date')?.slice(0, 10) ?? nzDate(riskNote.createdAt),
    by: field(riskNote.text, 'Signalled by') ?? '—',
    issue: freeText(riskNote.text) || '—',
  } : null;

  const checkInNote = p.notes.filter(n => CHECK_IN_TYPE.test(n.type.trim())).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
  const riskLabel = checkInNote ? field(checkInNote.text, 'Risk')?.toLowerCase() : null;
  const checkIn = checkInNote ? {
    date: nzDate(checkInNote.createdAt),
    risk: (['red', 'amber', 'green'] as const).find(r => r === riskLabel) ?? null,
    note: freeText(checkInNote.text),
  } : null;

  const signals = [atRisk?.date, firstReasonNote && nzDate(firstReasonNote.createdAt), dropDate].filter((d): d is string => Boolean(d)).sort();
  const feeNote = notesOf(p, 'Fee Outcome').at(-1);
  const replacesNote = notesOf(p, 'Replacement')[0];
  const replaces = replacesNote ? Number(field(replacesNote.text, 'Replaces')?.match(/\d+/)?.[0]) || null : null;

  return {
    p,
    owner: p.recruiter || p.createdBy || 'Unknown',
    started: Boolean(p.startDate && p.startDate <= today),
    dropped, stage, dropDate,
    problemDate: signals[0] ?? null,
    reason, reasonFull, atRisk, checkIn,
    feeOutcome: feeNote ? {
      outcome: field(feeNote.text, 'Outcome') ?? '',
      amountLost: Number((field(feeNote.text, 'Amount lost') ?? '0').replace(/[^\d.]/g, '')) || 0,
    } : null,
    replaces,
    guaranteeEnd: p.startDate ? addDaysYmd(p.startDate, GUARANTEE_DAYS) : null,
  };
}

/** Still working N weeks after start: started, reached week N, and not dropped by then. */
const reached = (f: PlacementFacts, weeks: number, today: string) =>
  f.started && f.stage !== 'pre' && addDaysYmd(f.p.startDate!, weeks * 7) <= today;
const stillWorking = (f: PlacementFacts, weeks: number) =>
  !f.dropped || daysBetween(f.p.startDate!, f.dropDate!) > weeks * 7;

/** Fall-over rate: placements on status "Placement drop off" ÷ every placement from 1 Oct (incl. booked starts), pre- or post-start. */
export function trueFallOver(fs: PlacementFacts[]): { rate: number; fell: number; of: number } | null {
  if (!fs.length) return null;
  const fell = fs.filter(f => f.dropped).length;
  return { rate: pct(fell, fs.length), fell, of: fs.length };
}

// ─── Tab summary ──────────────────────────────────────────────────────────────
export interface RateRow { name: string; signed: number; fell: number; pre: number; post: number; rate: number }
export interface StickCell { pct: number | null; n: number }
export interface Cohort {
  month: string; label: string; booked: boolean; signed: number;
  started: number; pulledOut: number; notStarted: number;
  live: (number | null)[];      // % still working at 4/8/16 weeks, null = nobody reached it yet
}
export interface TrackerRow {
  placementId: number; risk: Risk | null; candidate: string; client: string; trade: string; recruiter: string;
  week: number | null; startDate: string; status: string;
  lastCheckIn: { date: string; note: string } | null; nextCheckIn: string | null; overdueDays: number;
}
export interface OwedRow {
  placementId: number; client: string; role: string; candidate: string; recruiter: string;
  fellOver: string; fellWeek: number | null; due: string; daysLeft: number; status: string;
}

export interface DropOffRow {
  placementId: number; candidate: string; client: string; role: string; recruiter: string;
  stage: 'pre' | 'post' | null; week: number | null; date: string | null; reason: string | null; // reason as written in JobAdder
}

export interface RetentionSummary {
  today: string;
  signed: number;                // every placement with a start date from 1 Oct, incl. future starts
  fallOvers: number;
  pre: number;
  post: number;
  startedCount: number;          // started and not a pre-start drop
  notStarted: number;
  trueRate: { rate: number; fell: number; of: number } | null; // headline, drives status
  early: { rate: number; fell: number; of: number };           // start in the last 120 days, not final
  preRate: number;               // pre ÷ signed
  inGuaranteeRate: number;       // post ÷ started
  replacementsOwed: OwedRow[];
  pipeline: { label: string; count: number; danger?: boolean; done?: boolean }[];
  tracker: TrackerRow[];         // everyone signed, not dropped, guarantee not complete
  checkInsDue: number;           // danger zone (weeks 3–12), next check-in today or earlier
  checkInsOverdue: number;       // of those, more than 7 days overdue (forced amber)
  startsSoon: number;            // starting in the next 14 days
  weekBands: { label: string; count: number }[];
  reasons: { name: string; stage: string; owner: ReasonOwner | null; count: number }[]; // categories, unmapped JobAdder reasons (owner null), "No reason logged"
  dropOffs: DropOffRow[];        // every drop-off with its full reason, newest first
  unlabelled: number;
  byOwner: Record<ReasonOwner, number>;
  familyShare: number;           // 0..1 of all drop-offs
  familyFlag: boolean;
  byClient: RateRow[];
  byTrade: RateRow[];
  byRecruiter: RateRow[];
  cohorts: Cohort[];
}

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const TRADES: [RegExp, string][] = [
  [/roof/i, 'Roofing'],
  [/carpent|formwork/i, 'Carpentry'],
  [/electric/i, 'Electrical'],
  [/plumb/i, 'Plumbing'],
  [/paint/i, 'Painting'],
  [/fabricat|boilermak|fitter|welder/i, 'Metal / fabrication'],
];
export const tradeOf = (jobTitle: string) => TRADES.find(([re]) => re.test(jobTitle))?.[1] ?? 'Other trades';

/** Rows grouped by key; groups under `minSigned`, and any group already named other(0), roll into one `other` row. */
function rateRows(fs: PlacementFacts[], key: (f: PlacementFacts) => string, minSigned: number, other: (n: number) => string): RateRow[] {
  const map = new Map<string, PlacementFacts[]>();
  for (const f of fs) map.set(key(f), [...(map.get(key(f)) ?? []), f]);
  const row = (name: string, g: PlacementFacts[]): RateRow => {
    const fell = g.filter(f => f.dropped);
    return { name, signed: g.length, fell: fell.length, pre: fell.filter(f => f.stage === 'pre').length, post: fell.filter(f => f.stage === 'post').length, rate: pct(fell.length, g.length) };
  };
  const big = [...map].filter(([n, g]) => g.length >= minSigned && n !== other(0)).map(([n, g]) => row(n, g)).sort((a, b) => b.signed - a.signed || a.name.localeCompare(b.name));
  const small = [...map].filter(([n, g]) => g.length < minSigned || n === other(0));
  if (small.length) big.push(row(other(small.length), small.flatMap(([, g]) => g)));
  return big;
}

function stickCells(g: PlacementFacts[], today: string, min: number): StickCell[] {
  return STICK_WEEKS.map(w => {
    const r = g.filter(f => reached(f, w, today));
    return { n: r.length, pct: r.length >= min ? pct(r.filter(f => stillWorking(f, w)).length, r.length) : null };
  });
}

export function summariseRetention(placements: RetentionPlacement[], today = nzDate(Date.now())): RetentionSummary {
  const all = placements.filter(p => p.startDate && p.startDate >= WINDOW_START).map(p => placementFacts(p, today));
  const drops = all.filter(f => f.dropped);
  const pre = drops.filter(f => f.stage === 'pre');
  const post = drops.filter(f => f.stage === 'post');
  const started = all.filter(f => f.started && f.stage !== 'pre');
  const notStarted = all.filter(f => !f.started && !f.dropped);

  const earlyFrom = addDaysYmd(today, -EARLY_DAYS);
  const recent = all.filter(f => f.p.startDate! > earlyFrom && f.p.startDate! <= today);

  // Replacements: "Replacement owed" fee outcome; clears when a placement whose Replacement note names it has started.
  const replacedBy = new Map(all.filter(f => f.replaces).map(f => [f.replaces!, f]));
  const replacementsOwed: OwedRow[] = drops
    .filter(f => /replacement owed/i.test(f.feeOutcome?.outcome ?? '') && !replacedBy.get(f.p.placementId)?.started)
    .map(f => {
      const due = addDaysYmd(f.dropDate!, REPLACEMENT_DAYS);
      const repl = replacedBy.get(f.p.placementId);
      return {
        placementId: f.p.placementId, client: f.p.company.name, role: f.p.jobTitle, candidate: f.p.candidate, recruiter: f.owner,
        fellOver: f.dropDate!, fellWeek: f.started ? weekOf(f.p.startDate!, f.dropDate!) : null,
        due, daysLeft: daysBetween(today, due),
        status: repl ? `Replacement starts ${repl.p.startDate}` : 'Open',
      };
    })
    .sort((a, b) => a.due.localeCompare(b.due));

  // Live guarantee tracker: signed, not dropped, guarantee still running.
  const active = all.filter(f => !f.dropped && f.guaranteeEnd! > today);
  const tracker: TrackerRow[] = active.map(f => {
    const week = f.started ? weekOf(f.p.startDate!, today) : null;
    const last = f.checkIn;
    const nextCheckIn = week == null ? null
      : last && last.date >= f.p.startDate! ? addDaysYmd(last.date, checkInEvery(weekOf(f.p.startDate!, last.date))) : addDaysYmd(f.p.startDate!, checkInEvery(1));
    const overdueDays = nextCheckIn ? Math.max(0, daysBetween(nextCheckIn, today)) : 0;
    const set: Risk = last?.risk ?? (f.atRisk ? 'red' : 'green');
    const risk: Risk | null = week == null ? null : overdueDays > FORCE_AMBER_DAYS && set === 'green' ? 'amber' : set;
    return {
      placementId: f.p.placementId, risk, candidate: f.p.candidate, client: f.p.company.name, trade: tradeOf(f.p.jobTitle),
      recruiter: f.owner, week, startDate: f.p.startDate!, status: f.p.statusName,
      lastCheckIn: last ? { date: last.date, note: last.note } : null, nextCheckIn, overdueDays,
    };
  });
  const riskOrder = (r: Risk | null) => (r === 'red' ? 0 : r === 'amber' ? 1 : r === 'green' ? 2 : 3);
  tracker.sort((a, b) => riskOrder(a.risk) - riskOrder(b.risk) || (a.nextCheckIn ?? a.startDate).localeCompare(b.nextCheckIn ?? b.startDate));

  const inDanger = (t: TrackerRow) => t.week != null && t.week >= DANGER_WEEKS[0] && t.week <= DANGER_WEEKS[1];
  const due = tracker.filter(t => inDanger(t) && t.nextCheckIn! <= today);
  const notStartedStatus = (s: string) => (/landed/i.test(s) ? 'Landed' : /flight/i.test(s) ? 'Flight confirmed' : 'Signed, not started');
  const count = (pred: (t: TrackerRow) => boolean) => tracker.filter(pred).length;
  const pipeline = [
    { label: 'Signed, not started', count: count(t => t.week == null && notStartedStatus(t.status) === 'Signed, not started') },
    { label: 'Flight confirmed', count: count(t => t.week == null && notStartedStatus(t.status) === 'Flight confirmed') },
    { label: 'Landed', count: count(t => t.week == null && notStartedStatus(t.status) === 'Landed') },
    { label: 'Weeks 1–2', count: count(t => t.week != null && t.week < DANGER_WEEKS[0]) },
    { label: 'Weeks 3–12 · danger zone', count: count(inDanger), danger: true },
    { label: 'Weeks 13–16', count: count(t => t.week != null && t.week > DANGER_WEEKS[1]) },
    { label: 'Complete', count: all.filter(f => !f.dropped && f.guaranteeEnd! <= today).length, done: true },
  ];

  // Post-start timing: week of employment when the problem was first logged.
  const bands = [{ label: '0–2 wks', max: 2 }, { label: '3–6 wks', max: 6 }, { label: '7–12 wks', max: 12 }, { label: '13–16 wks', max: Infinity }];
  const weekBands = bands.map(b => ({ label: b.label, count: 0 }));
  for (const f of post) {
    const week = Math.ceil(daysBetween(f.p.startDate!, f.problemDate ?? f.dropDate ?? today) / 7);
    weekBands[bands.findIndex(b => week <= b.max)].count++;
  }

  const unlabelled = drops.filter(f => !f.reason).length;
  const reasons = [
    ...REASONS.map(r => ({ name: r.name, stage: r.stage, owner: r.owner as ReasonOwner | null, count: drops.filter(f => f.reason === r.name).length })),
    // Reasons logged in JobAdder's own words that no category matches yet: listed as written, no owner.
    ...[...new Set(drops.map(f => f.reason).filter((r): r is string => Boolean(r) && !REASONS.some(c => c.name === r)))]
      .map(name => ({ name, stage: '', owner: null, count: drops.filter(f => f.reason === name).length }))
      .sort((a, b) => b.count - a.count),
    { name: NO_REASON, stage: '', owner: 'Rachel' as const, count: unlabelled },
  ];
  const dropOffs: DropOffRow[] = drops.map(f => ({
    placementId: f.p.placementId, candidate: f.p.candidate, client: f.p.company.name, role: f.p.jobTitle, recruiter: f.owner,
    stage: f.stage, week: f.stage === 'post' ? Math.max(1, weekOf(f.p.startDate!, f.problemDate ?? f.dropDate ?? today)) : null,
    date: f.dropDate, reason: f.reasonFull,
  })).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  const byOwner = Object.fromEntries(OWNERS.map(o => [o, reasons.filter(r => r.owner === o && r.name !== NO_REASON).reduce((n, r) => n + r.count, 0)])) as Record<ReasonOwner, number>;
  const family = drops.filter(f => f.reason === 'Family / personal').length;
  const familyShare = drops.length ? family / drops.length : 0;

  // Cohorts by start month. Not-started placements are never counted as fallen over.
  const cohortMap = new Map<string, PlacementFacts[]>();
  for (const f of all) { const m = f.p.startDate!.slice(0, 7); cohortMap.set(m, [...(cohortMap.get(m) ?? []), f]); }
  const cohorts = [...cohortMap].sort(([a], [b]) => a.localeCompare(b)).map(([month, g]): Cohort => {
    const booked = month > today.slice(0, 7);
    return {
      month,
      label: `${MONTHS[+month.slice(5) - 1]}${booked ? ' (booked)' : ''}`,
      booked,
      signed: g.length,
      started: g.filter(f => f.started && f.stage !== 'pre').length,
      pulledOut: g.filter(f => f.stage === 'pre').length,
      notStarted: g.filter(f => !f.started && !f.dropped).length,
      live: stickCells(g, today, 1).map(c => c.pct),
    };
  });


  return {
    today,
    signed: all.length,
    fallOvers: drops.length,
    pre: pre.length,
    post: post.length,
    startedCount: started.length,
    notStarted: notStarted.length,
    trueRate: trueFallOver(all),
    early: { rate: pct(recent.filter(f => f.dropped).length, recent.length), fell: recent.filter(f => f.dropped).length, of: recent.length },
    preRate: pct(pre.length, all.length),
    inGuaranteeRate: pct(post.length, started.length),
    replacementsOwed,
    pipeline,
    tracker,
    checkInsDue: due.length,
    checkInsOverdue: due.filter(t => t.overdueDays > FORCE_AMBER_DAYS).length,
    startsSoon: all.filter(f => !f.dropped && f.p.startDate! > today && f.p.startDate! <= addDaysYmd(today, 14)).length,
    weekBands,
    reasons,
    dropOffs,
    unlabelled,
    byOwner,
    familyShare,
    familyFlag: familyShare > FAMILY_FLAG_SHARE,
    byClient: rateRows(all, f => f.p.company.name || 'Unknown', 2, n => (n ? `All other clients (${n})` : 'All other clients')),
    byTrade: rateRows(all, f => tradeOf(f.p.jobTitle), SMALL_SAMPLE, () => 'Other trades')
      .sort((a, b) => Number(a.name === 'Other trades') - Number(b.name === 'Other trades')),
    byRecruiter: rateRows(all, f => f.owner.split(' ')[0], 1, () => 'Other'),
    cohorts,
  };
}

/** JobAdder placement fees (AUD) of pre-start pull-outs: never invoiced. */
export function preStartFeesLost(s: RetentionSummary, placements: RetentionPlacement[]) {
  const pulled = placements.filter(p => p.startDate && p.startDate >= WINDOW_START).map(p => placementFacts(p, s.today)).filter(f => f.stage === 'pre');
  const fees = pulled.map(f => f.p.fee).filter((v): v is number => v != null);
  return { total: fees.reduce((a, b) => a + b, 0), matched: fees.length, count: pulled.length };
}

/** RAG for a fall-over style rate against the admin-set thresholds. */
export const rateRag = (rate: number, s: RetentionSettings) => (rate <= s.greenMax ? 'green' : rate <= s.amberMax ? 'amber' : 'red');
