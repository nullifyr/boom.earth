/**
 * Dual-time (UTC + place-local IANA time zone) and coordinate formatting helpers.
 */

const DEFAULT_TZ = 'America/Phoenix'

const pad2 = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0')

export function fmtUtcDate(ms: number): string {
  const d = new Date(ms)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

export function fmtUtcTime(ms: number): string {
  const d = new Date(ms)
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`
}

export function fmtUtcStamp(isoOrMs: string | number): string {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs)
  if (!Number.isFinite(ms)) return '—'
  return `${fmtUtcDate(ms)} ${fmtUtcTime(ms)} UTC`
}

/** Short time-zone abbreviation (e.g. "MST", "PST", "MDT", "UTC") at instant `isoOrMs`. */
export function zoneAbbr(isoOrMs: string | number, tz = DEFAULT_TZ): string {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs)
  if (!Number.isFinite(ms)) return 'UTC'
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'short',
    }).formatToParts(new Date(ms))
    return parts.find((p) => p.type === 'timeZoneName')?.value ?? 'UTC'
  } catch {
    return 'UTC'
  }
}

export function fmtLocalClock(isoOrMs: string | number, tz = DEFAULT_TZ, withSeconds = true, withMillis = false): string {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs)
  if (!Number.isFinite(ms)) return '—'
  if (tz === 'UTC') return new Date(ms).toISOString().slice(11, withMillis ? 23 : withSeconds ? 19 : 16) + ' UTC'
  try {
    const f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      minute: '2-digit',
      second: withSeconds || withMillis ? '2-digit' : undefined,
      fractionalSecondDigits: withMillis ? 3 : undefined,
      hour12: true,
    })
    return `${f.format(new Date(ms))} ${zoneAbbr(ms, tz)}`
  } catch {
    return `${fmtUtcTime(ms)} UTC`
  }
}

export function fmtLocalDayShort(isoOrMs: string | number, tz = DEFAULT_TZ): string {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs)
  if (!Number.isFinite(ms)) return '—'
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(new Date(ms))
  } catch {
    return fmtUtcDate(ms)
  }
}

export function fmtLocalWeekday(isoOrMs: string | number, tz = DEFAULT_TZ): string {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs)
  if (!Number.isFinite(ms)) return ''
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(new Date(ms))
  } catch {
    return ''
  }
}

/** Local midnight boundaries inside `[t0, t1]` for any IANA time zone (DST-aware). */
export function localMidnightsInRange(t0: number, t1: number, tz = DEFAULT_TZ): Array<{ ms: number; label: string }> {
  const out: Array<{ ms: number; label: string }> = []
  const fmtKey = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const fmtLbl = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    day: '2-digit',
    month: 'short',
  })

  // Step hour-by-hour to catch exact DST-correct local date transitions with zero timezone math hacks
  const hourMs = 3_600_000
  const startH = Math.floor(t0 / hourMs) * hourMs
  let prevKey = fmtKey.format(new Date(startH))
  for (let ms = startH + hourMs; ms <= t1; ms += hourMs) {
    const key = fmtKey.format(new Date(ms))
    if (key !== prevKey) {
      prevKey = key
      if (ms >= t0 && ms <= t1) {
        out.push({ ms, label: fmtLbl.format(new Date(ms)) })
      }
    }
  }
  return out
}

// Legacy aliases retained for ergonomics (accepting optional `tz`)
export const fmtMstClock = (isoOrMs: string | number, withSeconds = true, tz = DEFAULT_TZ) =>
  fmtLocalClock(isoOrMs, tz, withSeconds)
export const fmtMstDayShort = (isoOrMs: string | number, tz = DEFAULT_TZ) => fmtLocalDayShort(isoOrMs, tz)
export const fmtMstWeekday = (isoOrMs: string | number, tz = DEFAULT_TZ) => fmtLocalWeekday(isoOrMs, tz)

export function fmtLat(lat: number, decimals = 4): string {
  return `${Math.abs(lat).toFixed(decimals)}°${lat >= 0 ? 'N' : 'S'}`
}

export function fmtLon(lon: number, decimals = 4): string {
  return `${Math.abs(lon).toFixed(decimals)}°${lon >= 0 ? 'E' : 'W'}`
}

export function fmtSun(p: { lat: number; lon: number }): string {
  const lat = `${Math.abs(p.lat).toFixed(1)}°${p.lat >= 0 ? 'N' : 'S'}`
  const lon = `${Math.abs(p.lon).toFixed(1).padStart(5, '0')}°${p.lon >= 0 ? 'E' : 'W'}`
  return `SUN ${lat} ${lon}`
}

export function fmtRelativeAge(isoOrMs: string | number, nowMs = Date.now()): string {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs)
  if (!Number.isFinite(ms)) return '—'
  const diffS = Math.round((nowMs - ms) / 1000)
  if (diffS < 0) return 'upcoming'
  if (diffS < 60) return `${diffS} s ago`
  const diffM = Math.round(diffS / 60)
  if (diffM < 60) return `${diffM} m ago`
  const diffH = Math.round(diffM / 60)
  if (diffH < 48) return `${diffH} h ago`
  const diffD = Math.round(diffH / 24)
  return `${diffD} d ago`
}

export function fmtSignedSec(s: number, digits = 2): string {
  if (!Number.isFinite(s)) return '—'
  const sign = s >= 0 ? '+' : '−'
  return `${sign}${Math.abs(s).toFixed(digits)}`
}
