// Self-check for the Retention brief (1 Dec 2026) rules. Run: npx jiti scripts/check-retention.ts [placements.json]
// With a webhook dump as the argument it also prints the Part 4 reconciliation on live data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summariseRetention, NO_REASON } from '../src/lib/retention.ts';
import type { RetentionPlacement } from '../src/types/index.ts';

const today = '2026-12-01';
let id = 0;
const pl = (startDate: string, opts: { drop?: string; live?: string; status?: string; fee?: string; notes?: RetentionPlacement['notes'] } = {}): RetentionPlacement => ({
  placementId: ++id, startDate, createdAt: '2026-05-01T00:00:00Z',
  statusId: opts.drop ? 5177 : 1, statusName: opts.status ?? (opts.drop ? 'Placement drop off' : 'Week 4'),
  type: 'Permanent', jobTitle: 'Carpenter', company: { id: 1, name: 'Tropical Homes' }, candidate: `C${id}`, createdBy: 'Ian De La Cruz',
  notes: [
    ...(opts.live ? [{ type: 'Status change', text: 'Status changed to Contract Live', createdAt: `${opts.live}T01:00:00Z`, createdBy: '' }] : []),
    ...(opts.drop ? [{ type: 'Status change', text: 'Status changed to Placement drop off', createdAt: `${opts.drop}T01:00:00Z`, createdBy: '' }] : []),
    ...(opts.fee ? [{ type: 'Fee Outcome', text: `Outcome: ${opts.fee}`, createdAt: `${opts.drop}T02:00:00Z`, createdBy: '' }] : []),
    ...(opts.notes ?? []),
  ],
});

const data = [
  pl('2026-09-30', { drop: '2026-10-20' }),                           // day before the window: dropped
  pl('2026-11-20', { notes: [{ type: 'Week 1', text: 'Good both sides.', createdAt: '2026-11-27T01:00:00Z', createdBy: '' }] }), // November: started, under 4 weeks
  pl('2026-11-25', { live: '2026-11-25', drop: '2026-11-28' }),       // November, fell over (only 3 days in)
  pl('2026-10-01', { live: '2026-10-01', drop: '2026-11-10', fee: 'Replacement owed' }),
  pl('2027-01-12', { status: 'Flight Confirmed' }),                  // booked
  // Reason in JobAdder's own words (webhook output form), and an empty Reason above a Stage line.
  pl('2026-10-05', { drop: '2026-09-28', notes: [{ type: 'Dropoff Reason', text: 'Reason: Better offer.\nStage: Pre-departure', createdAt: '2026-09-28T00:00:00Z', createdBy: '' }] }),
  pl('2026-10-06', { drop: '2026-09-29', notes: [{ type: 'Dropoff Reason', text: 'Reason: \nStage: Before flight', createdAt: '2026-09-29T00:00:00Z', createdBy: '' }] }),
];
const s = summariseRetention(data, today);

assert.equal(s.signed, 6);                                           // 30 Sep dropped
assert.deepEqual(s.trueRate, { rate: 66.7, fell: 4, of: 6 });       // every drop-off ÷ every placement from 1 Oct, incl. booked
assert.equal(s.pre, 2);
assert.deepEqual(s.early, { rate: 80, fell: 4, of: 5 });               // started in the last 120 days, not the booked one
// November: nobody reached 4 weeks → pending, not 0%.
const nov = s.cohorts.find(c => c.month === '2026-11')!;
assert.deepEqual(nov.live, [null, null, null]);
assert.equal(s.cohorts.at(-1)!.label, 'Jan (booked)');
assert.equal(s.cohorts.at(-1)!.notStarted, 1);
// Every cohort reconciles: started + pulled out + not started = signed; totals = signed.
for (const c of s.cohorts) assert.equal(c.started + c.pulledOut + c.notStarted, c.signed);
assert.equal(s.cohorts.reduce((n, c) => n + c.signed, 0), s.signed);
// Replacement owed: due 35 days after the drop.
assert.equal(s.replacementsOwed.length, 1);
assert.equal(s.replacementsOwed[0].due, '2026-12-15');
assert.equal(s.replacementsOwed[0].fellWeek, 6);
// Reasons + "No reason logged" = drop-offs; recruiters = signed; pipeline + drops = signed.
assert.equal(s.reasons.reduce((n, r) => n + r.count, 0), s.fallOvers);
assert.deepEqual(s.reasons.find(r => r.name === 'Better offer'), { name: 'Better offer', stage: '', owner: null, count: 1 });
assert.equal(s.reasons.find(r => r.name === NO_REASON)!.count, s.fallOvers - 1); // empty "Reason:" still counts as none
assert.equal(s.byRecruiter.reduce((n, r) => n + r.signed, 0), s.signed);
assert.equal(s.pipeline.reduce((n, b) => n + b.count, 0) + s.fallOvers, s.signed);
// Check-in: Nov 20 starter in week 2 with no check-in logged is due (start date) but outside the danger zone.
assert.equal(s.checkInsDue, 0);
assert.equal(s.tracker.find(t => t.startDate === '2026-11-20')!.risk, 'green');
// A "Week N" note is a check-in: week 2 of employment, so the next one is 7 days later.
assert.deepEqual(s.tracker.find(t => t.startDate === '2026-11-20')!.lastCheckIn, { date: '2026-11-27', note: 'Good both sides.' });
assert.equal(s.tracker.find(t => t.startDate === '2026-11-20')!.nextCheckIn, '2026-12-04');
console.log('retention checks passed');

const file = process.argv[2];
if (file) {
  const live = summariseRetention((JSON.parse(readFileSync(file, 'utf8')) as { placements: RetentionPlacement[] }).placements);
  console.log({
    signed: live.signed, trueRate: live.trueRate, early: live.early, pre: `${live.pre} (${live.preRate}%)`, post: `${live.post} of ${live.startedCount} (${live.inGuaranteeRate}%)`,
    owed: live.replacementsOwed.length, checkInsDue: live.checkInsDue, startsSoon: live.startsSoon, unlabelled: live.unlabelled,
    cohortTotal: live.cohorts.reduce((n, c) => n + c.signed, 0), pipelinePlusDrops: live.pipeline.reduce((n, b) => n + b.count, 0) + live.fallOvers,
    recruiterTotal: live.byRecruiter.reduce((n, r) => n + r.signed, 0), reasonTotal: live.reasons.reduce((n, r) => n + r.count, 0),
  });
  console.table(live.cohorts.map(c => ({ m: c.label, signed: c.signed, started: c.started, out: c.pulledOut, notStarted: c.notStarted, w4: c.live[0], w8: c.live[1], w16: c.live[2] })));
  console.table(live.pipeline);
}
