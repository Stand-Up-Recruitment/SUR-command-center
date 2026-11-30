import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRetentionPlacements, useOverviewSettings } from '../hooks/queries';
import { DEFAULT_PLAN_SETTINGS } from '../lib/placementPlan';
import { DEFAULT_RECRUITMENT_SETTINGS, firstName, tierFor } from '../lib/recruitment';
import { timeBoundaries } from '../services/airtable';
import { TimeFramePicker } from '../components/shared/TimeFramePicker';
import { COLORS, CARD_STYLE } from '../styles/tokens';
import type { RetentionPlacement, TimeFrame } from '../types';

const REFRESH_MS = 15 * 60 * 1000;
const PLACERS = DEFAULT_RECRUITMENT_SETTINGS.recruiters.map(r => r.name).filter(n => tierFor(n)?.kind === 'placer');

// JobAdder placements signed (createdAt) from `start` to now, per placer (credit: createdBy). Fall-throughs count.
// shortcut: the Retention webhook only returns placements starting from 1 Jun 2026, so the yearly total starts there.
// Earlier 2026 placements were back-entered by HR on 6–7 Oct 2026 (createdBy/createdAt aren't the placer or signed date).
export function placedBy(placements: RetentionPlacement[], start: number) {
  const signed = placements.filter(p => Date.parse(p.createdAt) >= start);
  return PLACERS.map(name => ({ name, placed: signed.filter(p => firstName(p.createdBy) === firstName(name)).length }));
}

/** Public placer leaderboard (no login): JobAdder placements signed, fall-throughs included. */
export function LeaderboardPage() {
  const [frame, setFrame] = useState<TimeFrame>('month');
  const queryClient = useQueryClient();
  // Left open on a TV: refetch placements every 15 min.
  useEffect(() => {
    const id = setInterval(() => queryClient.invalidateQueries({ queryKey: ['retention-placements'] }), REFRESH_MS);
    return () => clearInterval(id);
  }, [queryClient]);
  const { data, isLoading, error } = useRetentionPlacements();
  const { data: settings } = useOverviewSettings();
  const annualTarget = settings?.planAnnualPlacements || DEFAULT_PLAN_SETTINGS.planAnnualPlacements; // 170 unless changed on the Overview ⚙

  const placers = placedBy(data ?? [], timeBoundaries(frame).start).sort((a, b) => b.placed - a.placed || a.name.localeCompare(b.name));
  const yearTotal = placedBy(data ?? [], timeBoundaries('year').start).reduce((s, r) => s + r.placed, 0); // always the year, whatever frame is picked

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
                    <td style={{ ...cell, color: COLORS.accent, fontWeight: 700, fontSize: '1.2em' }}>{r.placed}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: `1px solid ${COLORS.border}`, background: COLORS.bgSubtle }}>
                  <td style={{ ...cell, textAlign: 'left', fontSize: '0.7em', color: COLORS.textSecondary }} colSpan={2}>Total this year</td>
                  <td style={{ ...cell, fontWeight: 700 }}>
                    {yearTotal}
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
