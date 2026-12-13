import { describe, expect, it } from 'vitest'
import type { AppState } from '@/state/store'
import type { CatalogEventSummary, PublishedEvent } from '@/data/types'
import { facingCosine, buildSensorPoints, eventOverviewState, SENSOR_STATE } from './sensors'
import { PLACE_FRAG, PLACE_VERT, SENSORS_FRAG, SENSORS_VERT } from '../shaders/sensors'

const catalogEvent = (verdict: CatalogEventSummary['verdict'], id: string): CatalogEventSummary => ({
  id,
  region: 'na',
  day: '2026-01-01',
  event_id: 1,
  classification: verdict === 'earthquake' ? 'seismic' : 'point_acoustic',
  verdict,
  t_utc: '2026-01-01T00:00:00Z',
  t0_mst: '2025-12-31T17:00:00-07:00',
  anchor_lat: 32,
  anchor_lon: -111,
  heading_deg: 0,
  mach: 1,
  alt_km: 10,
  offset_km: 0,
  n_picks: 1,
  n_direct: 1,
  n_pres: 1,
  llr: 0,
  carpet_bbox: [31, -112, 33, -110],
  bundle_rel_path: id,
})

const state = (catalog: CatalogEventSummary[] = []): AppState => ({
  stationsByRegion: {
    tucson: {
      schema_version: 1,
      region: 'tucson',
      stations: [
        { site: 'PRES', net: 'XX', sta: 'PRES', kind: 'pressure', lat: 32, lon: -111, elev_m: 700 },
        { site: 'SEIS', net: 'XX', sta: 'SEIS', kind: 'seismic', lat: 33, lon: -112, elev_m: 700 },
      ],
    },
  },
  catalog: { events: catalog } as AppState['catalog'],
  snapshot: null,
} as unknown as AppState)

const event = (verdict: PublishedEvent['verdict'] = 'sonic_boom'): PublishedEvent => ({
  id: `event-${verdict}`,
  event_id: 1,
  classification: verdict === 'sonic_boom' ? 'supersonic' : 'seismic',
  verdict,
  t0_s: 0,
  t_utc: '2026-01-01T00:00:00Z',
  t0_mst: '2025-12-31T17:00:00-07:00',
  anchor_lat: 32,
  anchor_lon: -111,
  heading_deg: 0,
  mach: 1,
  offset_km: 0,
  alt_km: 10,
  v_gnd_kms: 0.4,
  n_picks: 2,
  n_direct: 1,
  n_tropo: 0,
  n_strato: 0,
  n_pres: 1,
  llr: 0,
  delta_bic_best: 0,
  chi2: 0,
  loo_max_resid_s: null,
  atm_source: 'test',
  track_pts: [],
  carpet_grid: { s_km: [], y_km: [], half_width_km: 0, secondary_half_width_km: 0, lat: [], lon: [], t_arrive_rel_s: [] },
  uncertainty_fan: { left_68: [], right_68: [], left_95: [], right_95: [] },
  picks: [
    {
      nslc: 'XX.PRES..BHZ', site: 'PRES', kind: 'pressure', lat: 32, lon: -111,
      t_onset_s: 2, t_rel_s: 2, t_onset_utc: '2026-01-01T00:00:02Z', resid_s: 0.1,
      peak_phys: 2, unit: 'Pa', snr: 4, phase: 'direct', dur80_s: 1, c_nu: null,
    },
    {
      nslc: 'XX.SEIS..BHZ', site: 'SEIS', kind: 'seismic', lat: 33, lon: -112,
      t_onset_s: 3, t_rel_s: 3, t_onset_utc: '2026-01-01T00:00:03Z', resid_s: -0.2,
      peak_phys: 1, unit: 'counts', snr: 3, phase: 'ducted', dur80_s: 1, c_nu: null,
    },
  ],
  quiet_stations: [{ site: 'QUIET', lat: 34, lon: -113, cross_track_km: 8 }],
})

describe('raw sensor field model', () => {
  it('merges ambient, quiet, pressure, and ducted station states', () => {
    const points = buildSensorPoints(state(), event())
    expect(points.find((p) => p.site === 'PRES')?.stateCode).toBe(SENSOR_STATE.direct)
    expect(points.find((p) => p.site === 'PRES')?.pick?.kind).toBe('pressure')
    expect(points.find((p) => p.site === 'SEIS')?.stateCode).toBe(SENSOR_STATE.ducted)
    expect(points.find((p) => p.site === 'QUIET')?.stateCode).toBe(SENSOR_STATE.quiet)
  })

  it('uses bone unresolved picks while retaining their measured station data', () => {
    const points = buildSensorPoints(state(), event('unresolved'))
    expect(points.find((p) => p.site === 'PRES')?.stateCode).toBe(SENSOR_STATE.unresolved)
    expect(points.find((p) => p.site === 'PRES')?.pick?.peak_phys).toBe(2)
  })

  it('builds catalog markers and excludes grouped alternatives', () => {
    const grouped = { ...catalogEvent('not_a_boom', 'grouped'), groupedUnder: 'parent' }
    const points = buildSensorPoints(state([catalogEvent('sonic_boom', 'boom'), grouped]), null)
    expect(points.find((p) => p.key === 'ev:boom')?.stateCode).toBe(SENSOR_STATE.sonicBoom)
    expect(points.some((p) => p.key === 'ev:grouped')).toBe(false)
  })

  it('keeps overview verdict mapping stable', () => {
    expect(eventOverviewState({ verdict: 'sonic_boom' })).toBe(SENSOR_STATE.sonicBoom)
    expect(eventOverviewState({ verdict: 'likely_boom' })).toBe(SENSOR_STATE.likelyBoom)
    expect(eventOverviewState({ verdict: 'earthquake' })).toBe(SENSOR_STATE.earthquake)
    expect(eventOverviewState({ verdict: 'unresolved' })).toBe(SENSOR_STATE.pointAcoustic)
  })
})

describe('raw marker shaders', () => {
  it('contains pressure-aware double impact rings and the bone unresolved branch', () => {
    expect(SENSORS_VERT).toContain('aPressure')
    expect(SENSORS_FRAG).toContain('ring2')
    expect(SENSORS_FRAG).toContain('vPressure > 0.5')
    expect(SENSORS_VERT).toContain('aState >= 8.5')
  })

  it('has a standalone WebGL2 place reticle program', () => {
    expect(PLACE_VERT).toContain('#version 300 es')
    expect(PLACE_FRAG).toContain('uRing')
    expect(PLACE_FRAG).not.toContain('three')
  })
})

it('uses the viewing angle at both station and place markers regardless of camera altitude', () => {
  for (const altitude of [36, 251, 394, 476, 2962]) {
    const d = altitude / 6371
    expect(facingCosine([1,0,0], [1 + .6*d, .8*d, 0], [1,0,0])).toBeCloseTo(.6)
    expect(facingCosine([1,0,0], [1 - d, 0, 0], [1,0,0])).toBeLessThan(0)
  }
  expect(facingCosine([1,0,0], [1,0,0], [1,0,0])).toBe(0)
})
