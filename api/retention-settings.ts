// Vercel function: editable Retention settings (status thresholds on fall-over rate).
// GET  /api/retention-settings
// PUT  /api/retention-settings  RetentionSettings  — header x-admin-password
import { supabase } from './_lib/supabase.js';
import { DEFAULT_RETENTION_SETTINGS as DEFAULTS } from '../src/lib/retention.js';
import type { RetentionSettings } from '../src/types/index.js';

export async function GET(): Promise<Response> {
  const db = supabase();
  if (!db) return Response.json({ ...DEFAULTS, error: 'Supabase not configured' });
  const { data, error } = await db.from('retention_settings').select('*').eq('id', 1).maybeSingle();
  if (error) return Response.json({ ...DEFAULTS, error: error.message });
  return Response.json({
    greenMax: data ? Number(data.green_max) : DEFAULTS.greenMax,
    amberMax: data ? Number(data.amber_max) : DEFAULTS.amberMax,
  } satisfies RetentionSettings);
}

const isPct = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;

export async function PUT(request: Request): Promise<Response> {
  const adminPassword = process.env.AUTH_ADMIN_PASSWORD ?? process.env.VITE_AUTH_PASSWORD;
  if (!adminPassword || request.headers.get('x-admin-password') !== adminPassword) {
    return Response.json({ error: 'Wrong admin password' }, { status: 401 });
  }
  const db = supabase();
  if (!db) return Response.json({ error: 'Supabase not configured' }, { status: 502 });

  const b = await request.json().catch(() => null) as RetentionSettings | null;
  if (!b || !isPct(b.greenMax) || !isPct(b.amberMax) || b.greenMax > b.amberMax) {
    return Response.json({ error: 'Thresholds must be 0–100 with green ≤ amber' }, { status: 400 });
  }
  const settings: RetentionSettings = { greenMax: b.greenMax, amberMax: b.amberMax };
  const { error } = await db.from('retention_settings').upsert({
    id: 1, green_max: settings.greenMax, amber_max: settings.amberMax,
    updated_at: new Date().toISOString(),
  });
  if (error) return Response.json({ error: error.message }, { status: 502 });
  return Response.json(settings);
}
