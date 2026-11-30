import { env } from '../lib/env.js';

const WEBHOOK_URL = env.VITE_N8N_LEADERBOARD_WEBHOOK_URL as string | undefined;

export const hasLeaderboardCredentials = Boolean(WEBHOOK_URL);

/** One JobAdder placement this NZ year, from the n8n "Leaderboard – JobAdder Placements This Year" webhook. */
export interface LeaderboardPlacement {
  placementId: number;
  placedAt: string;   // ISO; earlier of created and start date (older placements were back-entered in Oct 2026)
  statusName: string;
  owner: string;      // placement owner = the placer
}

// The webhook reads each placement from JobAdder (rate-limited, ~2 a second), so it can take a minute or two.
export async function fetchLeaderboardPlacements(): Promise<LeaderboardPlacement[]> {
  if (!WEBHOOK_URL) throw new Error('VITE_N8N_LEADERBOARD_WEBHOOK_URL not configured');
  const res = await fetch(WEBHOOK_URL, { signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`Leaderboard webhook HTTP ${res.status}`);
  const body = await res.json() as { placements?: LeaderboardPlacement[] };
  return body.placements ?? [];
}
