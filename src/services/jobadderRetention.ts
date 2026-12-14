import type { RetentionPlacement } from '../types';
import { env } from '../lib/env.js';

const WEBHOOK_URL = env.VITE_N8N_RETENTION_WEBHOOK_URL as string | undefined;

export const hasRetentionCredentials = Boolean(WEBHOOK_URL);

// The webhook returns rows n8n cached from JobAdder (refreshed every 5 min, 6am–9pm NZ), so it is quick.
export async function fetchRetentionPlacements(): Promise<RetentionPlacement[]> {
  if (!WEBHOOK_URL) throw new Error('VITE_N8N_RETENTION_WEBHOOK_URL not configured');
  const res = await fetch(WEBHOOK_URL, { signal: AbortSignal.timeout(90_000) });
  if (!res.ok) throw new Error(`Retention webhook HTTP ${res.status}`);
  const body = await res.json() as { placements?: RetentionPlacement[] };
  return body.placements ?? [];
}
