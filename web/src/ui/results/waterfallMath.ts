/**
 * Pure reduced-time N-wave waterfall math (unit-tested in `waterfallMath.test.ts`):
 *  - Distance ordering along the supersonic flight track (or epicentral distance for point sources)
 *  - Reduced-time windowing (`±2.5 s` centered on each station's acoustic model arrival `tModel`)
 *    so genuine 0.25–0.35 s N-wave shock signatures are unmistakably legible at real physical scale
 *  - Honest sample-rate labeling derived directly from `BMSN` v1 trace headers
 */
import type { DecodedSnippetTrace, EventPick, PublishedEvent } from '@/data/types'
import { haversineKm } from '@/lib/geo'

/** Half-width of the reduced-time N-wave window in seconds (`[-2.5 s, +2.5 s]` around model arrival). */
export const REDUCED_HALF_WINDOW_S = 2.5

export interface ReducedWindow {
  /** Acoustic model predicted arrival time relative to event t0_s (s). */
  tModel: number
  /** Left edge of the plotted reduced-time window (s). */
  tStart: number
  /** Right edge of the plotted reduced-time window (s). */
  tEnd: number
  /** Observed pick arrival relative to model arrival (`pick.resid_s`, s). */
  offsetS: number
}

/** Acoustic model predicted arrival time (`t_rel_s - resid_s`), matching `resid = observed - predicted`. */
export function modelArrivalRelS(pick: Pick<EventPick, 't_rel_s' | 'resid_s'>): number {
  return pick.t_rel_s - pick.resid_s
}

/** Compute the reduced-time window centered on the acoustic model arrival `tModel` (0.0 s centerline). */
export function reducedTimeWindow(
  pick: Pick<EventPick, 't_rel_s' | 'resid_s'>,
  halfWindowS = REDUCED_HALF_WINDOW_S,
): ReducedWindow {
  const tModel = modelArrivalRelS(pick)
  return {
    tModel,
    tStart: tModel - halfWindowS,
    tEnd: tModel + halfWindowS,
    offsetS: pick.resid_s,
  }
}

/**
 * Along-track distance (km) from track start for supersonic events, or epicentral haversine
 * distance (km) from anchor for earthquakes and point blasts.
 */
export function pickDistanceKm(ev: PublishedEvent, pick: Pick<EventPick, 'lat' | 'lon'>): number {
  const isBoom = ev.verdict === 'sonic_boom' || ev.verdict === 'likely_boom'
  if (isBoom && ev.track_pts.length >= 2) {
    const p0 = ev.track_pts[0]
    const p1 = ev.track_pts[ev.track_pts.length - 1]
    const cosLat = Math.cos(((p0.lat + p1.lat) * 0.5 * Math.PI) / 180)
    const kmPerDegLat = 111.32
    const kmPerDegLon = 111.32 * Math.max(0.1, cosLat)
    const tx = (p1.lon - p0.lon) * kmPerDegLon
    const ty = (p1.lat - p0.lat) * kmPerDegLat
    const tLen = Math.hypot(tx, ty)
    if (tLen > 1e-3) {
      const px = (pick.lon - p0.lon) * kmPerDegLon
      const py = (pick.lat - p0.lat) * kmPerDegLat
      return (px * tx + py * ty) / tLen
    }
  }
  return haversineKm({ lat: ev.anchor_lat, lon: ev.anchor_lon }, { lat: pick.lat, lon: pick.lon })
}

/** Order matched pick rows monotonically along track / epicentral distance (arrival time tie-break). */
export function orderPicksByDistance<T extends { pick: EventPick }>(
  ev: PublishedEvent,
  items: readonly T[],
): Array<T & { distKm: number }> {
  return items
    .map((item) => ({ ...item, distKm: pickDistanceKm(ev, item.pick) }))
    .sort((a, b) => a.distKm - b.distKm || a.pick.t_rel_s - b.pick.t_rel_s)
}

function fmtHz(hz: number): string {
  return Math.abs(hz - Math.round(hz)) < 0.05 ? `${Math.round(hz)}` : hz.toFixed(1)
}

/** Summarize actual `sample_rate_hz` from `BMSN` v1 headers (never hardcoded). */
export function formatSampleRateLabel(traces: readonly Pick<DecodedSnippetTrace, 'sample_rate_hz'>[]): string {
  const rates = traces
    .map((t) => t.sample_rate_hz)
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b)
  if (rates.length === 0) return '—'
  const lo = rates[0]
  const hi = rates[rates.length - 1]
  if (Math.abs(hi - lo) < 0.05) return `${fmtHz(lo)} Hz`
  return `${fmtHz(lo)}–${fmtHz(hi)} Hz`
}
