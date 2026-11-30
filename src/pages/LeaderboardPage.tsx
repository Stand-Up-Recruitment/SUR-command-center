import { useState } from 'react';
import { useRecruiterKPIs, useOverviewSettings } from '../hooks/queries';
import { DEFAULT_PLAN_SETTINGS } from '../lib/placementPlan';
import { tierFor } from '../lib/recruitment';
import { TimeFramePicker } from '../components/shared/TimeFramePicker';
import { COLORS, CARD_STYLE } from '../styles/tokens';
import type { TimeFrame } from '../types';

/** Public placer leaderboard (no login): placements, ties broken by client interviews. */
export function LeaderboardPage() {
  const [frame, setFrame] = useState<TimeFrame>('month');
  const { data, isLoading, error } = useRecruiterKPIs(frame);
  const { data: yearData } = useRecruiterKPIs('year'); // total always counts the year, whatever frame is picked
  const { data: settings } = useOverviewSettings();
  const annualTarget = settings?.planAnnualPlacements || DEFAULT_PLAN_SETTINGS.planAnnualPlacements; // 170 unless changed on the Overview ⚙

  const isPlacer = (r: { name: string }) => tierFor(r.name)?.kind === 'placer';
  const placers = (data?.byRecruiter ?? [])
    .filter(isPlacer)
    .sort((a, b) => b.placements - a.placements || b.clientInterviews - a.clientInterviews);

  const cell = { textAlign: 'right' as const, padding: '14px 16px', fontVariantNumeric: 'tabular-nums' };

  return (
    <div style={{ minHeight: '100vh', background: COLORS.bgPage, color: COLORS.textPrimary, padding: '32px 16px', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
      <div style={{ maxWidth: 720, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
        <header style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <h1 style={{ margin: 0, fontSize: 28, fontWeight: 700 }}>Placer Leaderboard</h1>
          <TimeFramePicker value={frame} onChange={setFrame} />
        </header>

        <div style={{ ...CARD_STYLE, overflow: 'hidden' }}>
          {isLoading ? (
            <p style={{ padding: 24, color: COLORS.textMuted, margin: 0 }}>Loading…</p>
          ) : error || !data ? (
            <p style={{ padding: 24, color: COLORS.textMuted, margin: 0 }}>Leaderboard unavailable.</p>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
              <thead>
                <tr style={{ fontSize: 11, color: COLORS.textMuted, textTransform: 'uppercase', letterSpacing: '0.07em', background: COLORS.bgSubtle }}>
                  <th style={{ ...cell, textAlign: 'left', width: 40 }}>#</th>
                  <th style={{ ...cell, textAlign: 'left' }}>Placer</th>
                  <th style={cell}>Placed</th>
                </tr>
              </thead>
              <tbody>
                {placers.map((r, i) => (
                  <tr key={r.name} style={{ borderTop: `1px solid ${COLORS.borderSubtle}` }}>
                    <td style={{ ...cell, textAlign: 'left', color: i === 0 ? COLORS.warning : COLORS.textMuted, fontWeight: 700 }}>{i + 1}</td>
                    <td style={{ ...cell, textAlign: 'left', fontWeight: 600 }}>{r.name.split(' ')[0]}</td>
                    <td style={{ ...cell, color: COLORS.accent, fontWeight: 700, fontSize: 18 }}>{r.placements}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: `1px solid ${COLORS.border}`, background: COLORS.bgSubtle }}>
                  <td style={{ ...cell, textAlign: 'left' }} colSpan={2}>Total this year</td>
                  <td style={{ ...cell, fontWeight: 700, fontSize: 18 }}>
                    {yearData ? yearData.byRecruiter.filter(isPlacer).reduce((s, r) => s + r.placements, 0) : '…'}
                    <span style={{ color: COLORS.textMuted, fontWeight: 500, fontSize: 15 }}> / {annualTarget}</span>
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
