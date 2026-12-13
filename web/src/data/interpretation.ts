/** Display policy for both archived and current packets. Never rewrite a signed interpretation. */
import { haversineKm } from '../lib/geoCore.ts'
import type { CatalogEventSummary } from './types'
import type { EventRow } from './week'

export const isCandidate = (e: Pick<CatalogEventSummary, 'verdict'>) =>
  e.verdict === 'sonic_boom' || e.verdict === 'likely_boom'

// A small buffer (1% of the search radius) also catches near-wall offsets with
// unrealistically narrow covariance. A wider reported 95% interval takes precedence.
export function atFitLimit(e: Pick<EventRow, 'mach' | 'alt_km' | 'offset_km' | 'offset_sigma_km'>) {
  const margin = Math.max(3, 1.96 * (e.offset_sigma_km ?? 0))
  return e.mach <= 1.06 || e.mach >= 2.65 || e.alt_km <= 5 || e.alt_km >= 18 || Math.abs(e.offset_km) + margin >= 300
}

export function uncertainty(value: number | null | undefined, decimals: number) {
  if (value == null || !Number.isFinite(value) || value <= 0) return undefined
  // Packet precision is one thousandth. Do not display a rounded zero as certainty.
  for (let digits = decimals; digits <= 3; digits++) {
    const s = value.toFixed(digits)
    if (Number(s) > 0) return '± ' + s
  }
  return undefined
}

export function machLabel(e: Pick<EventRow, 'mach' | 'mach_sigma'>) {
  return e.mach.toFixed(e.mach_sigma != null && e.mach_sigma > 0 && e.mach_sigma < .005 ? 3 : 2)
}

export function screen(e: EventRow, region: string): string | undefined {
  if (!e.model) return
  const direct = e.picks.filter(p => p[3] === 'direct')
  const noPressure = !direct.some(p => p[2] === 'pressure')
  if (atFitLimit(e)) return 'The fit lies at or near a solver limit. Its uncertainty is unreliable.' +
    (noPressure ? ' No direct pressure measurement supports it.' : '')
  if (noPressure) return 'No direct pressure measurement supports this track. Seismic signals alone can resemble a moving source.'
  if (region !== 'na') return
  if (e.mach < 1.075 || e.mach > 2.6) return 'The speed falls outside the accepted interior of the model.'
  const avDominated = direct.filter(p => p[1].startsWith('AV.')).length > direct.length / 2
  const pressure = direct.filter(p => p[2] === 'pressure' && !(avDominated && p[1].startsWith('AV.')))
  // A colocated array does not establish propagation across distinct sites.
  const separated = pressure.some(a => pressure.some(b => a[1] !== b[1] &&
    haversineKm({ lat: a[4], lon: a[5] }, { lat: b[4], lon: b[5] }) >= 2.5))
  if (!separated) return avDominated
    ? 'Most direct observations come from the Alaska Volcano Observatory. Too few independent pressure sites outside that network support the track.'
    : 'Fewer than two separated pressure sites support a direct wave. Seismic signals alone can resemble a moving source.'
  // Use the existing stronger evidence threshold for this experimental survey.
  if (e.llr < 25 || direct.length < 5) return 'The fit falls short of the North America evidence threshold.'
}

interface Fit {
  row: EventRow
  header: CatalogEventSummary
  onsets: Map<string, { phase: string; ms: number }[]>
  time: number
}

// Anchor times can shift between fits. Match absolute observed arrivals at
// distinct sites, never relative delays or multiple channels at one sensor.
function observedOnsets(row: EventRow, epoch: number): Fit['onsets'] {
  const onsets: Fit['onsets'] = new Map()
  for (const [,site,,phase,,,seconds] of row.picks) {
    const times = onsets.get(site) ?? []
    times.push({ phase, ms: epoch + seconds * 1000 })
    onsets.set(site, times)
  }
  return onsets
}

const maxSeparationMs = 35_000

// Every pair must agree geometrically. A near-coincident third solution can
// join an existing group with timing support from one of its other members.
function agreement(a: Fit, b: Fit) {
  const dt = Math.abs(a.time - b.time)
  if (dt > maxSeparationMs) return 'apart'
  const angle = Math.abs(a.row.heading_deg - b.row.heading_deg) % 360
  if (Math.min(angle, 360 - angle) > 20) return 'apart'
  const anchor = ({ row }: Fit) => ({ lat: row.anchor[0], lon: row.anchor[1] })
  const distance = haversineKm(anchor(a), anchor(b))
  if (distance > 25) return 'apart'
  let common = 0, aligned = 0, direct = false
  for (const [site, times] of a.onsets) {
    const other = b.onsets.get(site)
    if (!other) continue
    common++
    let matched = false
    for (const t of times) {
      if (!other.some(u => u.phase === t.phase && Math.abs(t.ms - u.ms) <= 3000)) continue
      matched = true
      if (t.phase === 'direct') direct = true
    }
    if (matched) aligned++
    if (aligned >= 2 && direct) return 'onsets'
  }
  if (common < 2 || distance > 10 || dt > 7000) return 'apart'
  return dt <= 5000 ? 'tight' : 'adjacent'
}

function joins(fit: Fit, group: Fit[]) {
  if (fit.time - group[0].time > maxSeparationMs) return false
  const links = group.map(other => agreement(fit, other))
  return !links.includes('apart') && (!links.includes('adjacent') || links.includes('onsets'))
}

/** Display grouping only. No transitive chaining, no edits to the immutable rows. */
export function groupFits(rows: EventRow[], headers: CatalogEventSummary[]) {
  const fits: Fit[] = []
  for (const [i, row] of rows.entries()) if (row.model) {
    const time = Date.parse(row.t_utc)
    fits.push({ row, header: headers[i], onsets: observedOnsets(row,time), time })
  }
  fits.sort((a, b) => a.time - b.time || a.row.id.localeCompare(b.row.id))
  const groups: Fit[][] = []
  for (const fit of fits) {
    const group = groups.findLast(g => joins(fit, g))
    if (group) group.push(fit)
    else groups.push([fit])
  }
  for (const group of groups) {
    if (group.length < 2) continue
    group.sort((a, b) => Number(isCandidate(b.header)) - Number(isCandidate(a.header)) ||
      Number(b.header.verdict === 'sonic_boom') - Number(a.header.verdict === 'sonic_boom') ||
      b.row.llr - a.row.llr || b.onsets.size - a.onsets.size || a.row.id.localeCompare(b.row.id))
    const ids = group.map(fit => fit.row.id)
    for (const { header } of group) {
      header.relatedFits = ids
      if (header.id !== ids[0]) header.groupedUnder = ids[0]
    }
  }
}
