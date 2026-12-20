import type { NextRequest } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

// Compact, read-only JSON summary behind an existing share link, for the
// owner's Home Screen widget. Same rules as /share/[token]: the token must
// exist, not be revoked, not be expired, and only the link's sections are
// returned. Returns daily totals only, never individual food entries.

const DAYS = 28
const MAIN_MEALS = ['breakfast', 'lunch', 'dinner'] as const

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

function validZone(tz: string | null): string {
  if (!tz) return 'UTC'
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz })
    return tz
  } catch {
    return 'UTC'
  }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const tz = validZone(request.nextUrl.searchParams.get('tz'))
  const dayOf = (d: Date | string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(d))

  const admin = createAdminClient()
  const { data: link } = await admin.from('share_links').select('*').eq('token', token).maybeSingle()
  if (!link) return json({ error: 'not_found' }, 404)
  if (link.revoked_at) return json({ error: 'revoked' }, 410)
  if (link.expires_at && new Date(link.expires_at) < new Date()) return json({ error: 'expired' }, 410)

  const sections: string[] = link.sections ?? []
  const userId: string = link.user_id
  const now = new Date()
  const today = dayOf(now)
  // One extra day on each side so time zones never cut off the first or last day.
  const cutoff = new Date(now.getTime() - (DAYS + 1) * 86400000)
  const cutoffIso = cutoff.toISOString()
  const cutoffDate = cutoffIso.slice(0, 10)

  const out: Record<string, unknown> = { today, timeZone: tz, generatedAt: now.toISOString(), sections }

  if (sections.includes('meals')) {
    const { data: rows } = await admin
      .from('meal_logs')
      .select('logged_at, meal_type, calories, protein_g')
      .eq('user_id', userId)
      .gte('logged_at', cutoffIso)
      .order('logged_at', { ascending: true })
      .limit(3000)

    const byDay = new Map<string, { calories: number; protein_g: number; types: Set<string> }>()
    for (const r of rows ?? []) {
      const day = dayOf(r.logged_at)
      const d = byDay.get(day) ?? { calories: 0, protein_g: 0, types: new Set<string>() }
      d.calories += Number(r.calories ?? 0)
      d.protein_g += Number(r.protein_g ?? 0)
      if (r.meal_type) d.types.add(r.meal_type)
      byDay.set(day, d)
    }
    const t = byDay.get(today)
    out.mealsToday = {
      breakfast: !!t?.types.has('breakfast'),
      lunch: !!t?.types.has('lunch'),
      dinner: !!t?.types.has('dinner'),
      snack: !!t?.types.has('snack'),
      calories: Math.round(t?.calories ?? 0),
      protein_g: Math.round(t?.protein_g ?? 0),
    }
    out.mealDays = Array.from(byDay.entries())
      .filter(([day]) => day <= today)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-DAYS)
      .map(([day, d]) => ({
        day,
        calories: Math.round(d.calories),
        mainMeals: MAIN_MEALS.filter((m) => d.types.has(m)).length,
      }))
  }

  if (sections.includes('body_metrics')) {
    const weights = () =>
      admin.from('body_metrics').select('recorded_at, weight_lbs').eq('user_id', userId).not('weight_lbs', 'is', null)
    const [{ data: newest }, { data: rows }, { data: goal }] = await Promise.all([
      // The latest weigh-in, however old, so an older weight still shows.
      weights().order('recorded_at', { ascending: false }).limit(1),
      // A window by date, not a row count, so several weigh-ins a day still
      // reach back past the 30-day baseline.
      weights()
        .gte('recorded_at', new Date(now.getTime() - 45 * 86400000).toISOString())
        .order('recorded_at', { ascending: false })
        .limit(1000),
      admin
        .from('weight_goals')
        .select('goal_weight_lbs, target_date')
        .eq('user_id', userId)
        .eq('is_active', true)
        .maybeSingle(),
    ])
    const latest = newest?.[0]
    const monthAgo = now.getTime() - 30 * 86400000
    const base = rows?.find((r) => new Date(r.recorded_at).getTime() <= monthAgo)
    out.weight = latest
      ? {
          lbs: Number(latest.weight_lbs),
          day: dayOf(latest.recorded_at),
          change30: base ? Math.round((Number(latest.weight_lbs) - Number(base.weight_lbs)) * 10) / 10 : null,
          goalLbs: goal ? Number(goal.goal_weight_lbs) : null,
          history: (rows ?? []).slice(0, 30).reverse().map((r) => ({ day: dayOf(r.recorded_at), lbs: Number(r.weight_lbs) })),
        }
      : null
  }

  if (sections.includes('sleep')) {
    const { data: s } = await admin
      .from('sleep_logs')
      .select('sleep_date, total_sleep_minutes, sleep_score')
      .eq('user_id', userId)
      .order('sleep_date', { ascending: false })
      .limit(1)
      .maybeSingle()
    out.sleep = s ? { day: s.sleep_date, minutes: s.total_sleep_minutes, score: s.sleep_score } : null
  }

  if (sections.includes('activity')) {
    const { data: a } = await admin
      .from('activity_logs')
      .select('activity_date, steps, activity_time_minutes')
      .eq('user_id', userId)
      .is('activity_type', null)
      .gte('activity_date', cutoffDate)
      .order('activity_date', { ascending: false })
      .limit(1)
      .maybeSingle()
    out.activity = a ? { day: a.activity_date, steps: a.steps, activeMinutes: a.activity_time_minutes } : null
  }

  return json(out)
}
