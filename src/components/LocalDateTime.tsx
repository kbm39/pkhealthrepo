'use client'

export function LocalTime({ iso }: { iso: string }) {
  return (
    <>
      {new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
    </>
  )
}

export function LocalDate({ iso }: { iso: string }) {
  return <>{new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</>
}

/** Returns YYYY-MM-DD for the given ISO timestamp in the browser's local timezone. */
export function localDateKey(iso: string): string {
  const d = new Date(iso)
  const year = d.getFullYear()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** Returns today's date as YYYY-MM-DD in the browser's local timezone. */
export function todayDateKey(): string {
  return localDateKey(new Date().toISOString())
}

/** Returns the current local time formatted for an <input type="datetime-local"> default value. */
export function nowDateTimeLocalValue(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`
}

/** Converts an ISO timestamp to a local <input type="datetime-local"> value. */
export function isoToDateTimeLocalValue(iso: string): string {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`
}

/**
 * Reads a `?date=YYYY-MM-DD` query param (set when the user taps "log for this day"
 * from a past day in the day view) and returns a datetime-local default on that
 * date, keeping the current clock time. Returns null when there is no valid param.
 * Call only in the browser (e.g. inside useEffect).
 */
export function dateParamDateTimeLocalValue(): string | null {
  if (typeof window === 'undefined') return null
  const date = new URLSearchParams(window.location.search).get('date')
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  return `${date}T${nowDateTimeLocalValue().slice(11)}`
}
