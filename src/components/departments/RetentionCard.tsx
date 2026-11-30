// Retention tab (brief: Retention_Tab_Brief_Trung, 1 Dec 2026). JobAdder via the n8n Retention webhook;
// every number comes from summariseRetention so the Overview, Finance plan and MCP match.
import { useState, type CSSProperties, type ReactNode } from 'react';
import { StatusBadge } from '../shared/StatusBadge';
import { Skeleton } from '../shared/Skeleton';
import { DiagnosisTile } from '../shared/DiagnosisTile';
import { useAuthRole } from '../auth/AuthContext';
import { useRetentionPlacements, useRetentionSettings, useSaveRetentionSettings, usePlacementPlan } from '../../hooks/queries';
import { COLORS, CARD_STYLE } from '../../styles/tokens';
import { NZ, AM, RD, RAG_COLOR, shortDate, money0 } from '../shared/monthTheme';
import { diagnoseRetention } from '../../lib/diagnosis';
import { summariseRetention, preStartFeesLost, rateRag, DEFAULT_RETENTION_SETTINGS, OWNERS, NO_REASON, SMALL_SAMPLE, STICK_TARGETS, type RateRow, type ReasonOwner, type StickCell } from '../../lib/retention';
import type { DepartmentStatus, RetentionSettings } from '../../types';

const LABEL: CSSProperties = { fontSize: 11, fontWeight: 700, color: COLORS.textSecondary, textTransform: 'uppercase', letterSpacing: '0.08em' };
const NOTE: CSSProperties = { fontSize: 12, color: COLORS.textSecondary, lineHeight: 1.45 };
const TH: CSSProperties = { ...LABEL, fontSize: 10, textAlign: 'left', padding: '6px 6px', borderBottom: `1px solid ${COLORS.border}` };
const TD: CSSProperties = { padding: '7px 6px', fontSize: 13, color: COLORS.textPrimary, borderBottom: `1px solid ${COLORS.borderSubtle}` };
const OWNER_COLOR: Record<ReasonOwner, string> = { Recruiter: RD, Sales: AM, Rachel: NZ };
const CHIP: CSSProperties = { fontSize: 12, background: COLORS.border, borderRadius: 10, padding: '3px 10px', color: COLORS.textSecondary, whiteSpace: 'nowrap' };
const stickColor = (v: number, target: number) => (v >= target ? NZ : v >= target - 15 ? AM : RD);

function Card({ title, children, style }: { title?: string; children: ReactNode; style?: CSSProperties }) {
  return (
    <div style={{ ...CARD_STYLE, padding: 18, minWidth: 0, ...style }}>
      {title && <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.textPrimary, marginBottom: 12 }}>{title}</div>}
      {children}
    </div>
  );
}

function Tile({ label, value, color, note, tag, big }: { label: string; value: string; color?: string; note: ReactNode; tag?: string; big?: boolean }) {
  return (
    <Card>
      <div style={LABEL}>{label}</div>
      <div style={{ fontSize: big ? 40 : 26, fontWeight: 800, color: color ?? COLORS.textPrimary, margin: big ? '8px 0 4px' : '6px 0 2px', letterSpacing: '-1px' }}>{value}</div>
      <div style={NOTE}>{note}</div>
      {tag && <span style={{ display: 'inline-block', marginTop: 8, fontSize: 11, background: COLORS.border, borderRadius: 10, padding: '2px 9px', color: COLORS.textSecondary }}>{tag}</span>}
    </Card>
  );
}

function Row({ cols, children }: { cols: string; children: ReactNode }) {
  return <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 16 }}>{children}</div>;
}

function RateTable({ head, rows, settings, recruiter }: { head: string; rows: RateRow[]; settings: RetentionSettings; recruiter?: boolean }) {
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
      <thead>
        <tr>
          <th style={TH}>{head}</th><th style={TH}>Signed</th>
          {recruiter ? <><th style={TH}>Pre</th><th style={TH}>Post</th></> : <th style={TH}>Fell</th>}
          <th style={TH}>Rate</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(r => (
          <tr key={r.name} style={r.signed < SMALL_SAMPLE ? { opacity: 0.45 } : undefined}>
            <td style={TD}>{r.name}</td><td style={TD}>{r.signed}</td>
            {recruiter ? <><td style={TD}>{r.pre}</td><td style={TD}>{r.post}</td></> : <td style={TD}>{r.fell}</td>}
            <td style={{ ...TD, color: r.signed < SMALL_SAMPLE ? COLORS.textSecondary : RAG_COLOR[rateRag(r.rate, settings)] }}>{Math.round(r.rate)}%</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
        <div style={LABEL}>{title}</div>
        {note && <div style={{ ...NOTE, textAlign: 'right' }}>{note}</div>}
      </div>
      {children}
    </div>
  );
}

function Stick({ c, target }: { c: StickCell; target: number }) {
  if (c.pct == null) return <span style={{ color: COLORS.textMuted }}>pending ({c.n})</span>;
  return <><span style={{ color: stickColor(c.pct, target) }}>{Math.round(c.pct)}%</span> <span style={{ color: COLORS.textMuted }}>({c.n})</span></>;
}

function RetentionSettingsPanel({ settings, onClose }: { settings: RetentionSettings; onClose: () => void }) {
  const save = useSaveRetentionSettings();
  const [green, setGreen] = useState(String(settings.greenMax));
  const [amber, setAmber] = useState(String(settings.amberMax));
  const [cutoff, setCutoff] = useState(settings.rachelCutoff);
  const [password, setPassword] = useState('');
  const input: CSSProperties = { background: COLORS.bgSubtle, border: `1px solid ${COLORS.border}`, borderRadius: 6, color: COLORS.textPrimary, padding: '8px 10px', fontSize: 13, width: '100%', boxSizing: 'border-box', colorScheme: 'dark' };
  const label: CSSProperties = { fontSize: 11, color: COLORS.textMuted };
  const button: CSSProperties = { fontSize: 12, padding: '6px 12px', borderRadius: 6, border: `1px solid ${COLORS.border}`, background: 'transparent', color: COLORS.textSecondary, cursor: 'pointer' };
  const submit = () => save.mutate(
    { settings: { greenMax: Number(green), amberMax: Number(amber), rachelCutoff: cutoff }, adminPassword: password },
    { onSuccess: onClose },
  );

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }} onClick={onClose}>
      <div style={{ background: COLORS.bgCard, border: `1px solid ${COLORS.border}`, borderRadius: 12, padding: '1.25rem', width: 400 }} onClick={e => e.stopPropagation()}>
        <div style={{ fontSize: 15, fontWeight: 600, color: COLORS.textPrimary, marginBottom: 6 }}>Retention settings</div>
        <div style={{ ...label, marginBottom: 12 }}>Status thresholds on the fall-over rate. Interim until Les sets targets.</div>
        <div style={{ display: 'flex', gap: 12 }}>
          <div style={{ flex: 1 }}>
            <label style={label}>Green up to (%)</label>
            <input style={{ ...input, margin: '4px 0 12px' }} type="number" min={0} max={100} step={0.5} value={green} onChange={e => setGreen(e.target.value)} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={label}>Amber up to (%)</label>
            <input style={{ ...input, margin: '4px 0 12px' }} type="number" min={0} max={100} step={0.5} value={amber} onChange={e => setAmber(e.target.value)} />
          </div>
        </div>
        <label style={label}>Before/after Rachel cut-off (cohort marker)</label>
        <input style={{ ...input, margin: '4px 0 12px' }} type="date" value={cutoff} onChange={e => setCutoff(e.target.value)} />
        <div><label style={label}>Admin password</label></div>
        <input style={{ ...input, margin: '4px 0 12px' }} type="password" value={password} onChange={e => setPassword(e.target.value)} />
        {save.error && <div style={{ fontSize: 11, color: COLORS.danger, marginBottom: 10 }}>{save.error.message}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={button}>Cancel</button>
          <button onClick={submit} disabled={save.isPending} style={{ ...button, border: 'none', background: COLORS.accent, color: COLORS.textPrimary }}>
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

function RetentionSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <Skeleton height={22} width={120} />
          <Skeleton height={13} width={320} />
        </div>
        <Skeleton height={28} width={80} radius={8} />
      </div>
      <Skeleton height={52} radius={10} />
      <div style={{ display: 'flex', gap: 16 }}>{[0, 1, 2].map(i => <Skeleton key={i} height={130} radius={12} style={{ flex: 1 }} />)}</div>
      <div style={{ display: 'flex', gap: 16 }}>{[0, 1, 2, 3].map(i => <Skeleton key={i} height={100} radius={12} style={{ flex: 1 }} />)}</div>
      <div style={{ display: 'flex', gap: 16 }}>{[0, 1].map(i => <Skeleton key={i} height={300} radius={12} style={{ flex: 1 }} />)}</div>
      <p style={{ ...NOTE, margin: 0 }}>Reading placements and notes from JobAdder, this takes about 30 seconds…</p>
    </div>
  );
}

export function RetentionCard() {
  const { data: placements, error } = useRetentionPlacements();
  const settingsQuery = useRetentionSettings();
  const { plan } = usePlacementPlan();
  const role = useAuthRole();
  const [showSettings, setShowSettings] = useState(false);

  if (error) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <h2 style={{ fontSize: 22, fontWeight: 900, color: COLORS.textPrimary, margin: 0 }}>Retention</h2>
        <StatusBadge status="no-data" />
        <p style={{ color: COLORS.warning, fontSize: 12, margin: 0 }}>⚠ Connection error — {error.message}</p>
      </div>
    );
  }
  if (!placements || settingsQuery.isLoading) return <RetentionSkeleton />;

  const settings = { ...DEFAULT_RETENTION_SETTINGS, ...settingsQuery.data };
  const s = summariseRetention(placements, settings);
  const diagnosis = diagnoseRetention(s, settings);
  const status: DepartmentStatus =
    diagnosis.tone === 'green' ? 'on-track' : diagnosis.tone === 'amber' ? 'at-risk' : diagnosis.tone === 'red' ? 'off-track' : 'no-data';
  const rateColor = (r: number) => RAG_COLOR[rateRag(r, settings)];
  const maxReason = Math.max(1, ...s.reasons.map(r => r.count));
  const maxBand = Math.max(1, ...s.weekBands.map(b => b.count));
  const unmapped = s.reasons.filter(r => !r.owner).reduce((n, r) => n + r.count, 0);
  const owed = s.replacementsOwed;
  const t = s.trueRate;
  const lost = preStartFeesLost(s, placements);
  const extraPerMonth = plan.fallOver.live ? plan.mustMake - plan.mustStick : null;
  const cut = shortDate(settings.rachelCutoff);

  const actions = [
    ...owed.map(o => ({
      n: '1', color: RD, owner: o.recruiter.split(' ')[0],
      title: `Replacement owed — ${o.client} (${o.role})`,
      detail: `Fell over ${o.fellWeek ? `wk ${o.fellWeek}` : 'pre-start'} · replacement due by ${shortDate(o.due)} · ${o.daysLeft >= 0 ? `${o.daysLeft} days left` : `${-o.daysLeft} days late`}`,
    })),
    { n: String(s.checkInsDue), color: AM, owner: 'Rachel', title: 'Danger zone check-ins due (weeks 3–12)',
      detail: s.checkInsOverdue ? `${s.checkInsOverdue} overdue more than 7 days → auto amber` : 'None more than 7 days overdue', show: s.checkInsDue > 0 },
    { n: String(s.startsSoon), color: COLORS.textPrimary, owner: 'Recruiter', title: 'Starts in the next 14 days',
      detail: 'Pre-start call, flight and accommodation confirmed', show: s.startsSoon > 0 },
    { n: String(s.unlabelled), color: AM, owner: 'Rachel', title: 'Fall-overs without a reason',
      detail: 'Reason is required on every drop-off. Backfill the historic ones once', show: s.unlabelled > 0 },
  ].filter(a => !('show' in a) || a.show);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <div>
          <h2 style={{ fontSize: 22, fontWeight: 900, color: COLORS.textPrimary, letterSpacing: '-0.5px', margin: 0 }}>Retention</h2>
          <p style={{ fontSize: 13, color: COLORS.textMuted, margin: '3px 0 0' }}>
            Updates daily · Guarantee 16 weeks · All counts by <b>start date</b> from 1 Jun 2026 · {s.signed} signed
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {role === 'admin' && (
            <button onClick={() => setShowSettings(true)} title="Retention settings" style={{ background: COLORS.bgCard, color: COLORS.textMuted, border: `1px solid ${COLORS.border}`, borderRadius: 8, padding: '7px 10px', fontSize: 14, cursor: 'pointer' }}>⚙</button>
          )}
          <StatusBadge status={status} />
        </div>
      </div>

      {/* 1 · Diagnosis */}
      <DiagnosisTile diagnosis={diagnosis} />

      {/* 2 · Today's actions */}
      <Section title="Today's actions" note="Who does what today · clears when done">
        <Card>
          {actions.length ? actions.map((a, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '10px 0', borderTop: i ? `1px solid ${COLORS.borderSubtle}` : undefined }}>
              <div style={{ width: 28, fontSize: 22, fontWeight: 800, color: a.color, textAlign: 'center' }}>{a.n}</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.textPrimary }}>{a.title}</div>
                <div style={NOTE}>{a.detail}</div>
              </div>
              <span style={CHIP}>Owner: {a.owner}</span>
            </div>
          )) : <div style={NOTE}>Nothing to do today.</div>}
        </Card>
      </Section>

      {/* 3 · Are we on track? */}
      <Section title="Are we on track?" note={`Target ${settings.greenMax}% and under · amber to ${settings.amberMax}%`}>
        <Row cols="1.3fr 1fr 1fr 1fr 1fr">
          <Tile big label="True fall-over rate" value={t ? `${t.rate}%` : '—'} color={t ? rateColor(t.rate) : undefined}
            note={t ? `${t.fell} of ${t.of} placements that finished 16 weeks fell over` : 'No placement has finished 16 weeks yet'} tag="Headline · drives status" />
          <Tile label="Early signal (90 days)" value={`${s.early.rate}%`}
            note={`${s.early.fell} of ${s.early.of} · not final, most still in guarantee`} tag="Watch, don't celebrate" />
          <Tile label="Pre-start pull-out" value={`${s.preRate}%`} color={rateColor(s.preRate)}
            note={`${s.pre} of ${s.signed} never reached site`} tag="Owner: Recruiters" />
          <Tile label="In-guarantee fall-over" value={`${s.inGuaranteeRate}%`} color={rateColor(s.inGuaranteeRate)}
            note={`${s.post} of ${s.startedCount} who started`} tag="Owner: Rachel + Sales" />
          <Tile label="Replacements owed" value={String(owed.length)} color={owed.length ? AM : undefined}
            note={owed.length ? `${owed.filter(o => o.daysLeft < 0).length} overdue` : 'None logged as Fee Outcome "Replacement owed"'} tag="Owner: Recruiter" />
        </Row>
      </Section>

      {/* 4 · Is Rachel's process working? */}
      <Section title="Is Rachel's process working?" note="Same age, apples to apples · % still working">
        <Card>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={TH} />{['At 4 weeks', 'At 8 weeks', 'At 16 weeks'].map(h => <th key={h} style={{ ...TH, textAlign: 'right' }}>{h}</th>)}</tr></thead>
            <tbody>
              {s.rachel.map(r => (
                <tr key={r.label}>
                  <td style={TD}>{r.label}</td>
                  {r.cells.map((c, j) => <td key={j} style={{ ...TD, textAlign: 'right' }}><Stick c={c} target={STICK_TARGETS[j]} /></td>)}
                </tr>
              ))}
              <tr><td style={{ ...TD, color: COLORS.textSecondary }}>Target</td>{STICK_TARGETS.map(v => <td key={v} style={{ ...TD, textAlign: 'right', color: COLORS.textSecondary }}>{v}%+</td>)}</tr>
            </tbody>
          </table>
          <div style={{ ...NOTE, marginTop: 10 }}>(n) = placements that have reached that week. A cell shows "pending" until at least 5 have reached it. Cut-off {cut}.</div>
        </Card>
      </Section>

      {/* 5 · Live guarantee tracker */}
      <Section title="Live guarantee tracker" note="Rachel's daily screen · everyone signed and not yet through 16 weeks">
        <Card>
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${s.pipeline.length}, 1fr)`, gap: 8, marginBottom: 14 }}>
            {s.pipeline.map(b => (
              <div key={b.label} style={{ background: b.danger ? 'rgba(216,90,48,.12)' : COLORS.bgSubtle, border: `1px solid ${b.danger ? RD : COLORS.border}`, borderRadius: 8, padding: '12px 6px', textAlign: 'center' }}>
                <div style={{ fontSize: 22, fontWeight: 800, color: b.danger ? RD : b.done ? NZ : COLORS.textPrimary }}>{b.count}</div>
                <div style={{ ...NOTE, fontSize: 11 }}>{b.label}</div>
              </div>
            ))}
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>{['Risk', 'Candidate', 'Client', 'Trade', 'Recruiter', 'Week', 'Last check-in', 'Next check-in'].map(h => <th key={h} style={{ ...TH, textAlign: h === 'Week' ? 'right' : 'left' }}>{h}</th>)}</tr></thead>
            <tbody>
              {s.tracker.map(r => {
                const muted = r.week == null;
                const cell: CSSProperties = { ...TD, ...(muted && { color: COLORS.textSecondary }) };
                return (
                  <tr key={r.placementId}>
                    <td style={cell}>{r.risk ? <><span style={{ color: RAG_COLOR[r.risk] }}>●</span> {r.risk[0].toUpperCase() + r.risk.slice(1)}</> : '—'}</td>
                    <td style={cell}>{r.candidate}</td><td style={cell}>{r.client}</td><td style={cell}>{r.trade}</td><td style={cell}>{r.recruiter.split(' ')[0]}</td>
                    <td style={{ ...cell, textAlign: 'right' }}>{r.week ?? `Starts ${shortDate(r.startDate)}`}</td>
                    <td style={cell}>{r.lastCheckIn ? `${shortDate(r.lastCheckIn.date)}${r.lastCheckIn.note ? ` · "${r.lastCheckIn.note}"` : ''}` : muted ? r.status : 'None logged'}</td>
                    <td style={{ ...cell, color: r.overdueDays > 0 ? RD : cell.color }}>
                      {r.nextCheckIn ? (r.overdueDays > 0 ? `Overdue ${r.overdueDays}d` : r.nextCheckIn === s.today ? 'Today' : shortDate(r.nextCheckIn)) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div style={{ ...NOTE, marginTop: 10 }}>
            Sorted red → amber → green, then by next check-in. Rachel sets the risk after each check-in (JobAdder note type "Check-in", line "Risk: Red/Amber/Green").
            The system forces amber if a check-in is more than 7 days overdue. {s.pipeline.at(-1)!.count} complete + {s.tracker.length} in the tracker + {s.fallOvers} fell over = {s.signed} signed.
          </div>
        </Card>
      </Section>

      {/* 6 · Replacements owed */}
      {owed.length > 0 && (
        <Section title="Replacements owed" note="Every in-guarantee fall-over owes the client a replacement until delivered">
          <Card>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>{['Client', 'Role', 'Original candidate', 'Fell over', 'Replacement due', 'Days left', 'Recruiter', 'Status'].map(h => <th key={h} style={TH}>{h}</th>)}</tr></thead>
              <tbody>
                {owed.map(o => (
                  <tr key={o.placementId}>
                    <td style={TD}>{o.client}</td><td style={TD}>{o.role}</td><td style={TD}>{o.candidate}</td>
                    <td style={TD}>{shortDate(o.fellOver)}{o.fellWeek ? ` (wk ${o.fellWeek})` : ''}</td><td style={TD}>{shortDate(o.due)}</td>
                    <td style={{ ...TD, color: o.daysLeft < 0 ? RD : AM }}>{o.daysLeft}</td><td style={TD}>{o.recruiter.split(' ')[0]}</td><td style={TD}>{o.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ ...NOTE, marginTop: 10 }}>Logged when Fee Outcome = "Replacement owed". It clears when the replacement starts on site; the replacement then tracks as its own placement.</div>
          </Card>
        </Section>
      )}

      {/* 7 · Where it's breaking */}
      <Section title="Where it's breaking" note="All placements from 1 Jun">
        <Row cols="1fr 1fr">
          <Card title="Stage — when they fall over">
            {s.fallOvers > 0 ? (
              <div style={{ display: 'flex', height: 34, borderRadius: 8, overflow: 'hidden', fontSize: 13, fontWeight: 700, color: COLORS.bgPage }}>
                {s.pre > 0 && <div style={{ width: `${(s.pre / s.fallOvers) * 100}%`, background: RD, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>Pre-start {s.pre}</div>}
                {s.post > 0 && <div style={{ width: `${(s.post / s.fallOvers) * 100}%`, background: '#ff8a65', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>Post-start {s.post}</div>}
              </div>
            ) : <div style={NOTE}>No fall-overs.</div>}
            <div style={{ ...NOTE, margin: '16px 0 10px' }}>Post-start fall-overs by week after start (to the date the problem was logged)</div>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 22, height: 150, padding: '0 10px', borderBottom: `1px solid ${COLORS.border}` }}>
              {s.weekBands.map(b => (
                <div key={b.label} style={{ flex: 1, display: 'flex', justifyContent: 'center' }}>
                  <div style={{ width: '60%', height: b.count ? (b.count / maxBand) * 130 : 4, background: b.count ? '#ff8a65' : COLORS.border, borderRadius: '6px 6px 0 0' }} />
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 22, padding: '6px 10px 0' }}>
              {s.weekBands.map(b => (
                <div key={b.label} style={{ flex: 1, textAlign: 'center', fontSize: 12, color: COLORS.textSecondary }}>{b.label}<br /><b style={{ color: COLORS.textPrimary }}>{b.count}</b></div>
              ))}
            </div>
          </Card>

          <Card title="Why — reason and owner">
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={TH}>Reason</th><th style={TH}>Stage</th><th style={TH}>Owner</th><th style={TH}>#</th><th style={{ ...TH, width: '30%' }} /></tr></thead>
              <tbody>
                {s.reasons.map(r => {
                  const gap = r.name === NO_REASON;
                  if (gap && !r.count) return null;
                  return (
                    <tr key={r.name}>
                      <td style={{ ...TD, ...(gap && { color: AM }) }}>{r.name}</td><td style={TD}>{r.stage}</td><td style={TD}>{r.owner ?? '—'}</td>
                      <td style={{ ...TD, ...(gap && { color: AM }) }}>{r.count || '–'}</td>
                      <td style={TD}>{r.count > 0 && <div style={{ height: 10, borderRadius: 5, width: `${(r.count / maxReason) * 100}%`, background: gap ? AM : r.owner ? OWNER_COLOR[r.owner] : COLORS.textMuted }} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div style={{ ...NOTE, marginTop: 10 }}>
              <b>By owner:</b> {OWNERS.map(o => `${o} ${s.byOwner[o]}`).join(' · ')} · {s.fallOvers} drop-offs in total
              {unmapped > 0 && <> · {unmapped} in JobAdder's own words, not mapped to a category or owner yet</>}
              {s.familyFlag && <span style={{ color: AM }}> | Family/personal {Math.round(s.familyShare * 100)}% — over 20% flag</span>}
            </div>
          </Card>
        </Row>
      </Section>

      {/* 8 · Who */}
      <Section title="Who" note={`Grey = fewer than ${SMALL_SAMPLE} placements, too small to judge`}>
        <Row cols="1fr 1fr 1fr">
          <Card title="By client"><RateTable head="Client" rows={s.byClient} settings={settings} /></Card>
          <Card title="By trade"><RateTable head="Trade" rows={s.byTrade} settings={settings} /><div style={{ ...NOTE, marginTop: 10 }}>Grouped from the JobAdder job title</div></Card>
          <Card title="By recruiter"><RateTable head="Recruiter" rows={s.byRecruiter} settings={settings} recruiter /><div style={{ ...NOTE, marginTop: 10 }}>Credited to the placement owner in JobAdder</div></Card>
        </Row>
      </Section>

      {/* 9 · Cohorts */}
      <Section title="Cohorts — % still working, by start month" note="Only counts people who've reached that week">
        <Card>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>{['Start month', 'Signed', 'Started', 'Pulled out pre-start', 'Not started yet'].map(h => <th key={h} style={TH}>{h}</th>)}{['4 wks', '8 wks', '16 wks'].map(h => <th key={h} style={{ ...TH, textAlign: 'center' }}>{h}</th>)}</tr></thead>
            <tbody>
              {s.cohorts.map((c, i) => {
                const marker = c.afterCutoff && !s.cohorts[i - 1]?.afterCutoff && i > 0;
                const cell: CSSProperties = { ...TD, ...(marker && { borderTop: `2px solid ${RD}` }), ...(c.booked && { color: COLORS.textSecondary }) };
                return (
                  <tr key={c.month}>
                    <td style={cell}>{c.label}</td><td style={cell}>{c.signed}</td><td style={cell}>{c.started}</td><td style={cell}>{c.pulledOut}</td><td style={cell}>{c.notStarted}</td>
                    {c.live.map((v, j) => (
                      <td key={j} style={{ ...cell, textAlign: 'center', color: c.booked || v == null ? COLORS.textMuted : stickColor(v, STICK_TARGETS[j]) }}>
                        {c.booked ? '—' : v == null ? 'pending' : `${Math.round(v)}%`}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div style={{ ...NOTE, marginTop: 10 }}>
            Red line = before/after Rachel ({cut}). Not-started placements are never counted as fallen over; a cell stays "pending" until someone in that cohort has reached that week.
            Colours against the 90 / 85 / 80% targets.
          </div>
        </Card>
      </Section>

      {/* 10 · Cost of fall-overs */}
      <Section title="Cost of fall-overs" note="Why this matters to the placement target">
        <Row cols="1fr 1fr 1fr">
          <Tile label="Fees lost (pre-start)" value={`A${money0(lost.total)}`} color={lost.total ? RD : undefined}
            note={`${lost.count} placements that never invoiced${lost.matched < lost.count ? ` · fee in JobAdder for ${lost.matched}` : ''} · JobAdder placement fee`} />
          <Tile label="Replacement workload" value={`${owed.length} open`} color={owed.length ? AM : undefined} note="Recruiter time spent re-filling, not new fees" />
          <Tile label="Placements lost vs target" value={extraPerMonth != null ? `${extraPerMonth.toFixed(1)} / month` : '—'} color={extraPerMonth ? RD : undefined}
            note={extraPerMonth != null ? `Extra signed placements needed to cover the ${t?.rate ?? 0}% true fall-over (${plan.mustMake} to make for ${plan.mustStick.toFixed(1)} to stick)` : 'Needs a placement past its 16 weeks'} />
        </Row>
      </Section>

      {showSettings && <RetentionSettingsPanel settings={settings} onClose={() => setShowSettings(false)} />}
    </div>
  );
}
