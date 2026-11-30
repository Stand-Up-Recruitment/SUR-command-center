import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLeaderboardPlacements, useOverviewSettings } from '../hooks/queries';
import { DEFAULT_PLAN_SETTINGS } from '../lib/placementPlan';
import { DEFAULT_RECRUITMENT_SETTINGS, firstName, tierFor } from '../lib/recruitment';
import { timeBoundaries } from '../services/airtable';
import { COLORS, CARD_STYLE } from '../styles/tokens';
import type { LeaderboardPlacement } from '../services/jobadderLeaderboard';

const REFRESH_MS = 15 * 60 * 1000;
const PLACERS = DEFAULT_RECRUITMENT_SETTINGS.recruiters.map(r => r.name).filter(n => tierFor(n)?.kind === 'placer');
const MEDALS = ['#f5c542', '#c9d1db', '#cd8a4a']; // gold, silver, bronze
const PLACER_TARGET = 40; // yearly placements per placer
const LEADERBOARD_START = Date.parse('2027-01-01T00:00:00+13:00'); // counting starts on 1 Jan 2027 NZ

// JobAdder placements placed from `start` to now, per placer (credit: placement owner). Fall-throughs count.
export function placedBy(placements: LeaderboardPlacement[], start: number) {
  const placed = placements.filter(p => Date.parse(p.placedAt) >= start);
  return PLACERS.map(name => ({ name, placed: placed.filter(p => firstName(p.owner) === firstName(name)).length }));
}

const CSS = `
@keyframes lb-in { from { opacity: 0; transform: translateY(0.6em); } to { opacity: 1; transform: none; } }
@keyframes lb-shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }
@keyframes lb-bob { 0%, 100% { transform: translateY(0) rotate(-8deg); } 50% { transform: translateY(-0.15em) rotate(8deg); } }
@keyframes lb-glow { 0%, 100% { text-shadow: 0 0 0.15em rgba(245,197,66,0.35); } 50% { text-shadow: 0 0 0.6em rgba(245,197,66,0.9); } }
.lb-row { animation: lb-in 0.6s ease-out both; }
.lb-first { background: linear-gradient(110deg, rgba(245,197,66,0.10) 30%, rgba(245,197,66,0.32) 50%, rgba(245,197,66,0.10) 70%) 0 0 / 200% 100%;
  animation: lb-in 0.6s ease-out both, lb-shimmer 4s linear 0.6s infinite; box-shadow: inset 0.12em 0 0 #f5c542; }
.lb-crown { display: inline-block; animation: lb-bob 2s ease-in-out infinite; }
.lb-first .lb-num { animation: lb-glow 2.5s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .lb-row, .lb-first, .lb-crown, .lb-first .lb-num { animation: none; } }
`;

/** Counts up from 0 to `to` (ease-out, 1.2 s); jumps straight there when the viewer prefers reduced motion. */
function CountUp({ to }: { to: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setN(to); return; }
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / 1200);
      setN(Math.round(to * (1 - (1 - p) ** 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <>{n}</>;
}

/** Public placer leaderboard (no login): this year's JobAdder placements from 2027, fall-throughs included. */
export function LeaderboardPage() {
  const queryClient = useQueryClient();
  // Left open on a TV: refetch placements every 15 min.
  useEffect(() => {
    const id = setInterval(() => queryClient.invalidateQueries({ queryKey: ['leaderboard-placements'] }), REFRESH_MS);
    return () => clearInterval(id);
  }, [queryClient]);
  const { data, isLoading, error } = useLeaderboardPlacements();
  const { data: settings } = useOverviewSettings();
  const annualTarget = settings?.planAnnualPlacements || DEFAULT_PLAN_SETTINGS.planAnnualPlacements; // 170 unless changed on the Overview ⚙

  const yearStart = Math.max(LEADERBOARD_START, timeBoundaries('year').start);
  const placers = placedBy(data ?? [], yearStart).sort((a, b) => b.placed - a.placed || a.name.localeCompare(b.name));
  const total = placers.reduce((s, r) => s + r.placed, 0);
  const year = new Intl.DateTimeFormat('en-NZ', { timeZone: 'Pacific/Auckland', year: 'numeric' }).format(yearStart);

  const row = { display: 'grid', gridTemplateColumns: '1.4em 1fr auto', alignItems: 'center', gap: '0.6em', padding: '0.35em 0.6em' };

  // Sized in em off one viewport-based font, so it fills a 60" TV and still fits a phone.
  return (
    <div style={{ minHeight: '100vh', background: COLORS.bgPage, color: COLORS.textPrimary, padding: '3vmin 16px', fontSize: 'clamp(18px, 6.2vmin, 170px)', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
      <style>{CSS}</style>
      <div style={{ maxWidth: '160vmin', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '0.4em' }}>
        <h1 style={{ margin: 0, fontSize: '1.15em', fontWeight: 800, letterSpacing: '-0.02em' }}>
          Placer Leaderboard <span style={{ color: COLORS.textMuted, fontWeight: 600 }}>{year}</span>
        </h1>

        <div style={{ ...CARD_STYLE, overflow: 'hidden' }}>
          {isLoading ? (
            <p style={{ padding: '0.6em', color: COLORS.textMuted, margin: 0, fontSize: '0.6em' }}>Loading…</p>
          ) : error || !data ? (
            <p style={{ padding: '0.6em', color: COLORS.textMuted, margin: 0, fontSize: '0.6em' }}>Leaderboard unavailable.</p>
          ) : (
            <>
              {placers.map((r, i) => { const medal = r.placed > 0 ? MEDALS[i] : undefined; return (
                <div key={r.name} className={i === 0 && medal ? 'lb-row lb-first' : 'lb-row'}
                  style={{ ...row, animationDelay: `${i * 0.15}s`, borderTop: i ? `1px solid ${COLORS.borderSubtle}` : 'none' }}>
                  <span style={{
                    width: '1.3em', height: '1.3em', borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: '0.75em', fontWeight: 800,
                    background: medal ?? 'transparent', color: medal ? '#111' : COLORS.textMuted,
                  }}>{i + 1}</span>
                  <span style={{ fontWeight: 700 }}>
                    {r.name.split(' ')[0]}
                    {i === 0 && medal && <span className="lb-crown" aria-hidden style={{ marginLeft: '0.3em' }}>👑</span>}
                  </span>
                  <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    <span className="lb-num" style={{ fontSize: '1.25em', fontWeight: 800, color: medal ?? COLORS.success }}><CountUp to={r.placed} /></span>
                    <span style={{ color: COLORS.textMuted, fontWeight: 500, fontSize: '0.7em' }}> / {PLACER_TARGET}</span>
                  </span>
                </div>
              ); })}
              <div style={{ ...row, borderTop: `1px solid ${COLORS.border}`, background: COLORS.bgSubtle }}>
                <span />
                <span style={{ fontSize: '0.7em', color: COLORS.textSecondary }}>Total {year}</span>
                <span style={{ fontWeight: 800, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                  <span style={{ color: COLORS.success }}><CountUp to={total} /></span><span style={{ color: COLORS.textMuted, fontWeight: 500 }}> / {annualTarget}</span>
                </span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
