import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRecruiterKPIs, useOverviewSettings } from '../hooks/queries';
import { DEFAULT_PLAN_SETTINGS } from '../lib/placementPlan';
import { tierFor } from '../lib/recruitment';
import { TimeFramePicker } from '../components/shared/TimeFramePicker';
import { COLORS, CARD_STYLE } from '../styles/tokens';
import type { RecruiterStat, TimeFrame } from '../types';

const REFRESH_MS = 15 * 60 * 1000;

/** Public placer leaderboard (no login): contracts signed (fall-throughs included), ties broken by client interviews. */
export function LeaderboardPage() {
  const [frame, setFrame] = useState<TimeFrame>('month');
  const queryClient = useQueryClient();
  // Left open on a TV: refetch placements every 15 min (the app-wide staleTime is 24 h).
  useEffect(() => {
    const id = setInterval(() => queryClient.invalidateQueries({ queryKey: ['recruitment'] }), REFRESH_MS);
    return () => clearInterval(id);
  }, [queryClient]);
  const { data, isLoading, error } = useRecruiterKPIs(frame);
  const { data: yearData } = useRecruiterKPIs('year'); // total always counts the year, whatever frame is picked
  const { data: settings } = useOverviewSettings();
  const annualTarget = settings?.planAnnualPlacements || DEFAULT_PLAN_SETTINGS.planAnnualPlacements; // 170 unless changed on the Overview ⚙

  const isPlacer = (r: { name: string }) => tierFor(r.name)?.kind === 'placer';
  const placed = (r: RecruiterStat) => r.signed ?? 0; // contracts signed, fall-throughs included
  const placers = (data?.byRecruiter ?? [])
    .filter(isPlacer)
    .sort((a, b) => placed(b) - placed(a) || b.clientInterviews - a.clientInterviews);

  const cell = { textAlign: 'right' as const, padding: '0.45em 0.7em', fontVariantNumeric: 'tabular-nums' };

  // Sized in em off one viewport-based font, so it fills a 60" TV and still fits a phone.
  return (
    <div style={{ minHeight: '100vh', background: COLORS.bgPage, color: COLORS.textPrimary, padding: '3vmin 16px', fontSize: 'clamp(15px, 4.5vmin, 120px)', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
      <div style={{ maxWidth: '150vmin', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '0.6em' }}>
        <header style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <h1 style={{ margin: 0, fontSize: '1.4em', fontWeight: 700 }}>Placer Leaderboard</h1>
          <TimeFramePicker value={frame} onChange={setFrame} />
        </header>

        <div style={{ ...CARD_STYLE, overflow: 'hidden' }}>
          {isLoading ? (
            <p style={{ padding: '0.6em', color: COLORS.textMuted, margin: 0 }}>Loading…</p>
          ) : error || !data ? (
            <p style={{ padding: '0.6em', color: COLORS.textMuted, margin: 0 }}>Leaderboard unavailable.</p>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ fontSize: '0.4em', color: COLORS.textMuted, textTransform: 'uppercase', letterSpacing: '0.07em', background: COLORS.bgSubtle }}>
                  <th style={{ ...cell, textAlign: 'left', width: '1.5em' }}>#</th>
                  <th style={{ ...cell, textAlign: 'left' }}>Placer</th>
                  <th style={cell}>Placed</th>
                </tr>
              </thead>
              <tbody>
                {placers.map((r, i) => (
                  <tr key={r.name} style={{ borderTop: `1px solid ${COLORS.borderSubtle}` }}>
                    <td style={{ ...cell, textAlign: 'left', color: i === 0 ? COLORS.warning : COLORS.textMuted, fontWeight: 700 }}>{i + 1}</td>
                    <td style={{ ...cell, textAlign: 'left', fontWeight: 600 }}>{r.name.split(' ')[0]}</td>
                    <td style={{ ...cell, color: COLORS.accent, fontWeight: 700, fontSize: '1.2em' }}>{placed(r)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: `1px solid ${COLORS.border}`, background: COLORS.bgSubtle }}>
                  <td style={{ ...cell, textAlign: 'left', fontSize: '0.7em', color: COLORS.textSecondary }} colSpan={2}>Total this year</td>
                  <td style={{ ...cell, fontWeight: 700 }}>
                    {yearData ? yearData.byRecruiter.filter(isPlacer).reduce((s, r) => s + placed(r), 0) : '…'}
                    <span style={{ color: COLORS.textMuted, fontWeight: 500 }}> / {annualTarget}</span>
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
