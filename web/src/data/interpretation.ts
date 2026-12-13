/** Display policy for both archived and current packets. Never rewrite a signed interpretation. */
import { haversineKm } from '../lib/geoCore.ts'
import type { CatalogEventSummary } from './types'
import type { EventRow } from './week'

export const isCandidate = (e: Pick<CatalogEventSummary, 'verdict'>) =>
  e.verdict === 'sonic_boom' || e.verdict === 'likely_boom'

// Bounds of the continuous inversion, distinct from the last starting grid point (Mach 2.50).
export function atFitLimit(e: Pick<EventRow, 'mach' | 'alt_km' | 'offset_km'>) {
  return e.mach <= 1.06 || e.mach >= 2.65 || e.alt_km <= 5 || e.alt_km >= 18 || Math.abs(e.offset_km) >= 300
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
  if (atFitLimit(e)) return 'The fit reached a solver limit. Its uncertainty cannot be read as a symmetric interval.'
  if (region !== 'na') return
  if (e.mach < 1.075 || e.mach > 2.6) return 'The speed falls outside the accepted interior of the model.'
  const direct = e.picks.filter(p => p[3] === 'direct')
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
  sites: Set<string>
  time: number
}

function nearby(a: Fit, b: Fit) {
  if (Math.abs(a.time - b.time) > 5000) return false
  const angle = Math.abs(a.row.heading_deg - b.row.heading_deg) % 360
  if (Math.min(angle, 360 - angle) > 20) return false
  const anchor = ({ row }: Fit) => ({ lat: row.anchor[0], lon: row.anchor[1] })
  if (haversineKm(anchor(a), anchor(b)) > 10) return false
  let common = 0
  for (const site of a.sites) if (b.sites.has(site) && ++common >= 2) return true
  return false
}

/** Group close alternatives solely for presentation. Every pair must agree to avoid chaining passes. */
export function groupFits(rows: EventRow[], headers: CatalogEventSummary[]) {
  const fits: Fit[] = []
  for (const [i, row] of rows.entries()) if (row.model) {
    fits.push({ row, header: headers[i], sites: new Set(row.picks.map(p => p[1])), time: Date.parse(row.t_utc) })
  }
  fits.sort((a, b) => a.time - b.time || a.row.id.localeCompare(b.row.id))
  const groups: Fit[][] = []
  for (const fit of fits) {
    const group = groups.findLast(g => fit.time - g[0].time <= 5000 && g.every(other => nearby(fit, other)))
    if (group) group.push(fit)
    else groups.push([fit])
  }
  for (const group of groups) {
    if (group.length < 2) continue
    group.sort((a, b) => Number(isCandidate(b.header)) - Number(isCandidate(a.header)) ||
      Number(b.header.verdict === 'sonic_boom') - Number(a.header.verdict === 'sonic_boom') ||
      b.row.llr - a.row.llr || b.sites.size - a.sites.size || a.row.id.localeCompare(b.row.id))
    const ids = group.map(fit => fit.row.id)
    for (const { header } of group) {
      header.relatedFits = ids
      if (header.id !== ids[0]) header.groupedUnder = ids[0]
    }
  }
}
