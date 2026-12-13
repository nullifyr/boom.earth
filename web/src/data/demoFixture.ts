/**
 * Realistic Tucson / Southern Arizona Zone C v1 demo fixture (Nov 1–7, 2026).
 *
 * Used automatically when no live `/data/PUBLISH.json` is served. Exercises the exact
 * Zone C v1 JSON schemas and real `BMSN` v1 binary snippet encoding/decoding.
 */
import { destinationLatLon, haversineKm } from '@/lib/geo'
import { encodeSnippetPack, type EncodeSnippetInput } from './snippets'
import type {
  CarpetGrid,
  CatalogDaySummary,
  CatalogEventSummary,
  CatalogIndex,
  DayBundle,
  EventPick,
  MonthlyCoverage,
  PublishedEvent,
  PublishManifest,
  QuietStation,
  StationEntry,
  StationsDirectory,
  TrackPoint,
  UncertaintyFan,
} from './types'

export interface DemoStore {
  manifest: PublishManifest
  catalog: CatalogIndex
  stationsByRegion: Record<string, StationsDirectory>
  coverageByKey: Record<string, MonthlyCoverage>
  bundlesByRelPath: Record<string, DayBundle>
  snippetsByRelPath: Record<string, ArrayBuffer>
}

// Deterministic PRNG (Mulberry32) so demo waveforms and triggers are reproducible across tests/reloads.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const DEMO_STATIONS: Required<StationEntry>[] = [
  { nslc: 'IU.TUC.00.BDF', site: 'TUC', net: 'IU', sta: 'TUC', kind: 'pressure', lat: 32.3097, lon: -110.7847, elev_m: 906, sample_rate_hz: 40 },
  { nslc: 'IU.TUC.00.BHZ', site: 'TUC', net: 'IU', sta: 'TUC', kind: 'seismic', lat: 32.3097, lon: -110.7847, elev_m: 906, sample_rate_hz: 40 },
  { nslc: 'AM.R3154.00.HDF', site: 'R3154', net: 'AM', sta: 'R3154', kind: 'pressure', lat: 32.1642, lon: -110.6781, elev_m: 985, sample_rate_hz: 100 },
  { nslc: 'AM.R49C1.00.HDF', site: 'R49C1', net: 'AM', sta: 'R49C1', kind: 'pressure', lat: 32.0218, lon: -110.5812, elev_m: 1062, sample_rate_hz: 100 },
  { nslc: 'AM.RD8B2.00.HDF', site: 'RD8B2', net: 'AM', sta: 'RD8B2', kind: 'pressure', lat: 31.9514, lon: -110.3125, elev_m: 1094, sample_rate_hz: 100 },
  { nslc: 'AM.RF210.00.EHZ', site: 'RF210', net: 'AM', sta: 'RF210', kind: 'seismic', lat: 31.7892, lon: -110.4216, elev_m: 1320, sample_rate_hz: 100 },
  { nslc: 'AM.R7A04.00.HDF', site: 'R7A04', net: 'AM', sta: 'R7A04', kind: 'pressure', lat: 32.4285, lon: -110.6914, elev_m: 1185, sample_rate_hz: 100 },
  { nslc: 'AM.R92C3.00.HDF', site: 'R92C3', net: 'AM', sta: 'R92C3', kind: 'pressure', lat: 32.2481, lon: -110.9462, elev_m: 742, sample_rate_hz: 100 },
  { nslc: 'AM.RB118.00.EHZ', site: 'RB118', net: 'AM', sta: 'RB118', kind: 'seismic', lat: 32.1145, lon: -110.9024, elev_m: 818, sample_rate_hz: 100 },
  { nslc: 'AM.RC409.00.HDF', site: 'RC409', net: 'AM', sta: 'RC409', kind: 'pressure', lat: 31.6124, lon: -110.2968, elev_m: 1412, sample_rate_hz: 100 },
  { nslc: 'TA.X16A.00.BDF', site: 'X16A', net: 'TA', sta: 'X16A', kind: 'pressure', lat: 32.512, lon: -110.451, elev_m: 1044, sample_rate_hz: 40 },
  { nslc: 'TA.Y15A.00.BHZ', site: 'Y15A', net: 'TA', sta: 'Y15A', kind: 'seismic', lat: 31.862, lon: -111.095, elev_m: 1012, sample_rate_hz: 40 },
  { nslc: 'TA.Y16A.00.BDF', site: 'Y16A', net: 'TA', sta: 'Y16A', kind: 'pressure', lat: 31.682, lon: -110.648, elev_m: 1480, sample_rate_hz: 40 },
  { nslc: 'TA.W17A.00.BDF', site: 'W17A', net: 'TA', sta: 'W17A', kind: 'pressure', lat: 32.894, lon: -109.921, elev_m: 924, sample_rate_hz: 40 },
  { nslc: 'AZ.WUAZ.00.BHZ', site: 'WUAZ', net: 'AZ', sta: 'WUAZ', kind: 'seismic', lat: 32.681, lon: -111.412, elev_m: 612, sample_rate_hz: 40 },
  { nslc: 'AM.R55E2.00.HDF', site: 'R55E2', net: 'AM', sta: 'R55E2', kind: 'pressure', lat: 32.842, lon: -112.195, elev_m: 382, sample_rate_hz: 100 },
  { nslc: 'AM.R61D0.00.HDF', site: 'R61D0', net: 'AM', sta: 'R61D0', kind: 'pressure', lat: 32.695, lon: -112.482, elev_m: 268, sample_rate_hz: 100 },
  { nslc: 'AM.R83F4.00.EHZ', site: 'R83F4', net: 'AM', sta: 'R83F4', kind: 'seismic', lat: 32.984, lon: -112.662, elev_m: 245, sample_rate_hz: 100 },
  { nslc: 'AM.R20A7.00.HDF', site: 'R20A7', net: 'AM', sta: 'R20A7', kind: 'pressure', lat: 33.218, lon: -112.115, elev_m: 344, sample_rate_hz: 100 },
  { nslc: 'AM.R18C9.00.HDF', site: 'R18C9', net: 'AM', sta: 'R18C9', kind: 'pressure', lat: 32.398, lon: -111.186, elev_m: 688, sample_rate_hz: 100 },
  { nslc: 'TA.V15A.00.BHZ', site: 'V15A', net: 'TA', sta: 'V15A', kind: 'seismic', lat: 33.412, lon: -111.812, elev_m: 412, sample_rate_hz: 40 },
  { nslc: 'TA.X14A.00.BDF', site: 'X14A', net: 'TA', sta: 'X14A', kind: 'pressure', lat: 32.495, lon: -111.894, elev_m: 492, sample_rate_hz: 40 },
  { nslc: 'TA.Z16A.00.BHZ', site: 'Z16A', net: 'TA', sta: 'Z16A', kind: 'seismic', lat: 31.384, lon: -110.892, elev_m: 1210, sample_rate_hz: 40 },
  { nslc: 'TA.Z17A.00.BDF', site: 'Z17A', net: 'TA', sta: 'Z17A', kind: 'pressure', lat: 31.425, lon: -109.942, elev_m: 1418, sample_rate_hz: 40 },
  { nslc: 'US.SAZ1.00.BHZ', site: 'SAZ1', net: 'US', sta: 'SAZ1', kind: 'seismic', lat: 32.788, lon: -109.685, elev_m: 960, sample_rate_hz: 40 },
  { nslc: 'US.PHX2.00.BDF', site: 'PHX2', net: 'US', sta: 'PHX2', kind: 'pressure', lat: 33.512, lon: -112.142, elev_m: 365, sample_rate_hz: 40 },
]

/**
 * Compute an exact spherical hyperbolic Mach-cone carpet grid and uncertainty fan.
 */
export function buildSyntheticMachCarpet(params: {
  anchorLat: number
  anchorLon: number
  headingDeg: number
  mach: number
  altKm: number
  vGndKms: number
  cEffKms?: number
  halfWidthKm: number
  secondaryHalfWidthKm: number
  sMinKm?: number
  sMaxKm?: number
  nS?: number
  nY?: number
  headingSigmaDeg?: number
  offsetSigmaKm?: number
}): {
  track_pts: TrackPoint[]
  carpet_grid: CarpetGrid
  uncertainty_fan: UncertaintyFan
  carpet_bbox: [number, number, number, number]
} {
  const {
    anchorLat,
    anchorLon,
    headingDeg,
    altKm,
    vGndKms,
    cEffKms = 0.322,
    halfWidthKm,
    secondaryHalfWidthKm,
    sMinKm = -80,
    sMaxKm = 90,
    nS = 35,
    nY = 19,
    headingSigmaDeg = 4.2,
    offsetSigmaKm = 3.8,
  } = params

  const rightBearing = (headingDeg + 90) % 360
  const mEff = Math.max(1.04, vGndKms / cEffKms)
  const coneSlope = Math.sqrt(mEff * mEff - 1) / (vGndKms) // s/km slant delay factor = sqrt(1 - c^2/v^2)/c

  const s_km: number[] = []
  for (let i = 0; i < nS; i++) {
    s_km.push(sMinKm + ((sMaxKm - sMinKm) * i) / (nS - 1))
  }
  const y_km: number[] = []
  for (let j = 0; j < nY; j++) {
    y_km.push(-halfWidthKm + (2 * halfWidthKm * j) / (nY - 1))
  }

  const lat: number[][] = []
  const lon: number[][] = []
  const t_arrive_rel_s: number[][] = []
  const track_pts: TrackPoint[] = []

  let minLat = Infinity
  let maxLat = -Infinity
  let minLon = Infinity
  let maxLon = -Infinity

  const left_68: [number, number][] = []
  const right_68: [number, number][] = []
  const left_95: [number, number][] = []
  const right_95: [number, number][] = []

  const hdgRad = (headingSigmaDeg * Math.PI) / 180

  for (let i = 0; i < nS; i++) {
    const s = s_km[i]
    const center =
      s >= 0
        ? destinationLatLon(anchorLat, anchorLon, headingDeg, s)
        : destinationLatLon(anchorLat, anchorLon, (headingDeg + 180) % 360, -s)

    track_pts.push({
      t_rel_s: Number((s / vGndKms).toFixed(3)),
      lat: Number(center.lat.toFixed(5)),
      lon: Number(center.lon.toFixed(5)),
      alt_km: altKm,
    })

    const latRow: number[] = []
    const lonRow: number[] = []
    const tRow: number[] = []

    for (let j = 0; j < nY; j++) {
      const y = y_km[j]
      const pt =
        y >= 0
          ? destinationLatLon(center.lat, center.lon, rightBearing, y)
          : destinationLatLon(center.lat, center.lon, (rightBearing + 180) % 360, -y)

      // Exact Mach cone arrival time relative to aircraft passing s = 0 at t_rel = 0:
      // t(s, y) = s / v_gnd + sqrt(y^2 + z^2) * sqrt(1 - (c/v)^2) / c
      // Subtract nadir delay so s=0, y=0 arrives near t_rel = +altKm * coneSlope
      const slant = Math.hypot(y, altKm)
      const tArr = s / vGndKms + slant * coneSlope
      latRow.push(Number(pt.lat.toFixed(5)))
      lonRow.push(Number(pt.lon.toFixed(5)))
      tRow.push(Number(tArr.toFixed(3)))

      if (pt.lat < minLat) minLat = pt.lat
      if (pt.lat > maxLat) maxLat = pt.lat
      if (pt.lon < minLon) minLon = pt.lon
      if (pt.lon > maxLon) maxLon = pt.lon
    }
    lat.push(latRow)
    lon.push(lonRow)
    t_arrive_rel_s.push(tRow)

    // 68% and 95% uncertainty fan along track
    const sigY68 = Math.hypot(offsetSigmaKm, Math.abs(s) * Math.sin(hdgRad))
    const sigY95 = sigY68 * 1.96
    const l68 = destinationLatLon(center.lat, center.lon, (rightBearing + 180) % 360, sigY68)
    const r68 = destinationLatLon(center.lat, center.lon, rightBearing, sigY68)
    const l95 = destinationLatLon(center.lat, center.lon, (rightBearing + 180) % 360, sigY95)
    const r95 = destinationLatLon(center.lat, center.lon, rightBearing, sigY95)
    left_68.push([Number(l68.lat.toFixed(5)), Number(l68.lon.toFixed(5))])
    right_68.push([Number(r68.lat.toFixed(5)), Number(r68.lon.toFixed(5))])
    left_95.push([Number(l95.lat.toFixed(5)), Number(l95.lon.toFixed(5))])
    right_95.push([Number(r95.lat.toFixed(5)), Number(r95.lon.toFixed(5))])
  }

  return {
    track_pts,
    carpet_grid: {
      s_km,
      y_km,
      half_width_km: halfWidthKm,
      secondary_half_width_km: secondaryHalfWidthKm,
      lat,
      lon,
      t_arrive_rel_s,
    },
    uncertainty_fan: { left_68, right_68, left_95, right_95 },
    carpet_bbox: [
      Number(minLat.toFixed(4)),
      Number(minLon.toFixed(4)),
      Number(maxLat.toFixed(4)),
      Number(maxLon.toFixed(4)),
    ],
  }
}

/** Synthesize a physically realistic N-wave or seismic/ducted waveform trace. */
function synthesizeWaveform(opts: {
  sampleRateHz: number
  tStartRelS: number
  tOnsetRelS: number
  durationS: number
  peakPhys: number
  phase: string
  kind: string
  seed: number
}): Float32Array {
  const n = Math.round(opts.durationS * opts.sampleRateHz)
  const out = new Float32Array(n)
  const rand = mulberry32(opts.seed)
  const noiseAmp = opts.peakPhys * (opts.phase === 'direct' ? 0.045 : 0.09)

  // Low-frequency microbarom / background hum
  const p1 = rand() * Math.PI * 2
  const p2 = rand() * Math.PI * 2

  for (let i = 0; i < n; i++) {
    const t = opts.tStartRelS + i / opts.sampleRateHz
    const dt = t - opts.tOnsetRelS
    let v =
      noiseAmp *
      (0.5 * Math.sin(2 * Math.PI * 0.24 * t + p1) +
        0.3 * Math.sin(2 * Math.PI * 0.62 * t + p2) +
        (rand() * 2 - 1) * 0.65)

    if (opts.phase === 'direct' && opts.kind === 'pressure') {
      // Classic supersonic N-wave: crisp compression rise -> linear ramp -> trailing recompression shock
      const T = 0.28 // 280 ms fighter/bomber N-wave duration
      const rise = 0.035
      if (dt >= -rise && dt < 0) {
        const u = (dt + rise) / rise
        v += opts.peakPhys * (u * u * (3 - 2 * u))
      } else if (dt >= 0 && dt <= T) {
        v += opts.peakPhys * (1 - (2 * dt) / T)
      } else if (dt > T && dt <= T + 0.045) {
        const u = (dt - T) / 0.045
        v += -opts.peakPhys * (1 - u)
      } else if (dt > T + 0.045 && dt < T + 1.4) {
        // Gentle atmospheric acoustic wake
        const u = dt - (T + 0.045)
        v += opts.peakPhys * 0.14 * Math.exp(-u * 3.1) * Math.sin(2 * Math.PI * 2.4 * u)
      }
    } else if (opts.phase === 'strato' || opts.phase === 'tropo') {
      // Ducted stratospheric/tropospheric multipathing U-wave packet
      if (dt >= 0 && dt < 3.6) {
        const env = Math.sin(Math.min(1, dt / 0.35) * (Math.PI / 2)) * Math.exp(-dt * 1.15)
        v += opts.peakPhys * env * (0.75 * Math.sin(2 * Math.PI * 1.8 * dt) - 0.35 * Math.cos(2 * Math.PI * 3.4 * dt))
      }
    } else if (opts.phase === 'point_source' || opts.phase === 'seismic') {
      // Impulsive blast or P/S seismic wave
      if (dt >= 0 && dt < 6.0) {
        const pWave = Math.exp(-dt * 1.8) * Math.sin(2 * Math.PI * 4.2 * dt) * 0.55
        const sDt = dt - 1.6
        const sWave = sDt > 0 ? Math.exp(-sDt * 0.9) * Math.sin(2 * Math.PI * 2.5 * sDt) * 1.0 : 0
        v += opts.peakPhys * (pWave + sWave)
      }
    } else {
      // Ground-coupled seismic airwave from direct sonic boom
      if (dt >= -0.04 && dt < 2.6) {
        const env = dt < 0 ? (dt + 0.04) / 0.04 : Math.exp(-dt * 2.2)
        v += opts.peakPhys * env * (0.8 * Math.cos(2 * Math.PI * 3.2 * Math.max(0, dt)) + 0.3 * Math.sin(2 * Math.PI * 6.8 * Math.max(0, dt)))
      }
    }
    out[i] = v
  }
  return out
}

let cachedDemo: DemoStore | null = null

export function getDemoStore(): DemoStore {
  if (cachedDemo) return cachedDemo

  // ── Event 1 (Flagship): Nov 5, 2026 02:31:04 UTC (Nov 4 7:31:04 PM MST) — Mach 1.42 evening boom E of Tucson
  const e1EpochMs = Date.parse('2026-11-05T02:31:04.000Z')
  const e1Carpet = buildSyntheticMachCarpet({
    anchorLat: 32.168,
    anchorLon: -110.562,
    headingDeg: 192.4,
    mach: 1.42,
    altKm: 11.4,
    vGndKms: 0.426,
    cEffKms: 0.322,
    halfWidthKm: 34,
    secondaryHalfWidthKm: 64,
    sMinKm: -78,
    sMaxKm: 86,
    headingSigmaDeg: 3.4,
    offsetSigmaKm: 2.9,
  })

  // Project stations onto E1 track to get physically consistent onset times
  const e1PickSpecs: Array<{
    nslc: string
    phase: string
    residS: number
    peakPhys: number
    snr: number
    dur80: number
    cNu: number
  }> = [
    { nslc: 'AM.R7A04.00.HDF', phase: 'direct', residS: -0.18, peakPhys: 1.94, snr: 34.2, dur80: 0.31, cNu: 0.91 },
    { nslc: 'TA.X16A.00.BDF', phase: 'direct', residS: 0.14, peakPhys: 2.38, snr: 41.6, dur80: 0.28, cNu: 0.94 },
    { nslc: 'IU.TUC.00.BDF', phase: 'direct', residS: 0.29, peakPhys: 1.82, snr: 31.8, dur80: 0.34, cNu: 0.89 },
    { nslc: 'IU.TUC.00.BHZ', phase: 'direct', residS: 0.31, peakPhys: 14.6, snr: 22.4, dur80: 0.62, cNu: 0.82 },
    { nslc: 'AM.R3154.00.HDF', phase: 'direct', residS: -0.12, peakPhys: 3.12, snr: 56.4, dur80: 0.26, cNu: 0.96 },
    { nslc: 'AM.R49C1.00.HDF', phase: 'direct', residS: 0.08, peakPhys: 2.86, snr: 49.1, dur80: 0.29, cNu: 0.95 },
    { nslc: 'AM.RD8B2.00.HDF', phase: 'direct', residS: -0.24, peakPhys: 1.64, snr: 27.5, dur80: 0.36, cNu: 0.88 },
    { nslc: 'AM.RF210.00.EHZ', phase: 'direct', residS: 0.22, peakPhys: 18.2, snr: 25.1, dur80: 0.58, cNu: 0.84 },
    { nslc: 'TA.Y16A.00.BDF', phase: 'strato', residS: 0.44, peakPhys: 0.72, snr: 14.8, dur80: 1.42, cNu: 0.73 },
  ]

  const stationByNslc = new Map(DEMO_STATIONS.map((s) => [s.nslc, s]))
  const e1TrackRad = (192.4 * Math.PI) / 180
  const mEff1 = 0.426 / 0.322
  const coneSlope1 = Math.sqrt(mEff1 * mEff1 - 1) / 0.426

  const snipInputsDay5: EncodeSnippetInput[] = []
  const e1Picks: EventPick[] = e1PickSpecs.map((spec, idx) => {
    const st = stationByNslc.get(spec.nslc)!
    const dN = (st.lat - 32.168) * 111.12
    const dE = (st.lon - -110.562) * 111.12 * Math.cos((32.168 * Math.PI) / 180)
    const along = dN * Math.cos(e1TrackRad) + dE * Math.sin(e1TrackRad)
    const cross = -dN * Math.sin(e1TrackRad) + dE * Math.cos(e1TrackRad)
    const baseT =
      along / 0.426 +
      Math.hypot(cross, 11.4) * coneSlope1 +
      (spec.phase === 'strato' ? 28.5 : 0)
    const tRel = Number((baseT + spec.residS).toFixed(3))
    const tStart = Number((tRel - 18).toFixed(3))
    const unit = st.kind === 'pressure' ? 'Pa' : 'µm/s'
    const wf = synthesizeWaveform({
      sampleRateHz: 40,
      tStartRelS: tStart,
      tOnsetRelS: tRel,
      durationS: 44,
      peakPhys: spec.peakPhys,
      phase: spec.phase,
      kind: st.kind,
      seed: 1001 + idx * 97,
    })
    const snippetIdx = snipInputsDay5.length
    snipInputsDay5.push({
      event_id: 1,
      nslc: st.nslc,
      kind: st.kind,
      unit,
      sample_rate_hz: 40,
      t_start_rel_s: tStart,
      t_onset_rel_s: tRel,
      samples: wf,
    })
    return {
      nslc: st.nslc,
      site: st.site,
      kind: st.kind,
      lat: st.lat,
      lon: st.lon,
      t_onset_s: Number((e1EpochMs / 1000 + tRel).toFixed(3)),
      t_rel_s: tRel,
      t_onset_utc: new Date(e1EpochMs + tRel * 1000).toISOString(),
      resid_s: spec.residS,
      peak_phys: spec.peakPhys,
      unit,
      snr: spec.snr,
      phase: spec.phase,
      dur80_s: spec.dur80,
      c_nu: spec.cNu,
      snippet_index: snippetIdx,
    }
  })

  e1Picks.sort((a, b) => a.t_rel_s - b.t_rel_s)

  const e1Quiet: QuietStation[] = [
    { site: 'R92C3', lat: 32.2481, lon: -110.9462, cross_track_km: 31.4 },
    { site: 'RB118', lat: 32.1145, lon: -110.9024, cross_track_km: 32.8 },
    { site: 'RC409', lat: 31.6124, lon: -110.2968, cross_track_km: -36.1 },
  ]

  const event1: PublishedEvent = {
    id: 'tucson-2026-11-05-e001',
    event_id: 1,
    classification: 'supersonic',
    verdict: 'sonic_boom',
    t0_s: e1EpochMs / 1000,
    t_utc: '2026-11-05T02:31:04.000Z',
    t0_mst: '2026-11-04 19:31:04 MST',
    anchor_lat: 32.168,
    anchor_lon: -110.562,
    heading_deg: 192.4,
    heading_sigma_deg: 3.4,
    mach: 1.42,
    mach_sigma: 0.08,
    offset_km: 38.4,
    offset_sigma_km: 2.9,
    alt_km: 11.4,
    alt_sigma_km: 1.6,
    v_gnd_kms: 0.426,
    n_picks: e1Picks.length,
    n_direct: 8,
    n_tropo: 0,
    n_strato: 1,
    n_pres: 7,
    llr: 48.6,
    delta_bic_best: 36.4,
    chi2: 5.12,
    loo_max_resid_s: 0.41,
    atm_source: 'GFS 0.25° 2026-11-05 00Z',
    corroboration: {
      status: 'corroborated',
      ac_type: 'Example A',
      is_military: true,
      emit_peak_mach_true: 1.44,
      rms_emit_s: 0.34,
      miss_km: 2.1,
      direct_match_frac: 0.89,
      callsign: null,
      icao: null,
    },
    track_pts: e1Carpet.track_pts,
    carpet_grid: e1Carpet.carpet_grid,
    uncertainty_fan: e1Carpet.uncertainty_fan,
    picks: e1Picks,
    quiet_stations: e1Quiet,
  }

  // ── Event 2 (same day): Nov 5, 2026 04:04:19 UTC — Sierrita mine blast (not_a_boom)
  const e2EpochMs = Date.parse('2026-11-05T04:04:19.000Z')
  const e2Carpet = buildSyntheticMachCarpet({
    anchorLat: 31.869,
    anchorLon: -111.125,
    headingDeg: 45,
    mach: 1.0,
    altKm: 0.2,
    vGndKms: 0.34,
    cEffKms: 0.335,
    halfWidthKm: 12,
    secondaryHalfWidthKm: 18,
    sMinKm: -12,
    sMaxKm: 12,
    nS: 9,
    nY: 9,
  })
  const e2Picks: EventPick[] = ['TA.Y15A.00.BHZ', 'AM.RB118.00.EHZ', 'AM.R92C3.00.HDF', 'IU.TUC.00.BDF'].map((nslc, idx) => {
    const st = stationByNslc.get(nslc)!
    const dist = haversineKm({ lat: 31.869, lon: -111.125 }, st)
    const tRel = Number((dist / 0.342).toFixed(3))
    const tStart = Number((tRel - 16).toFixed(3))
    const unit = st.kind === 'pressure' ? 'Pa' : 'µm/s'
    const peak = st.kind === 'pressure' ? Number((1.4 / Math.max(1, dist / 20)).toFixed(2)) : Number((9.8 / Math.max(1, dist / 20)).toFixed(2))
    const snippetIdx = snipInputsDay5.length
    snipInputsDay5.push({
      event_id: 2,
      nslc: st.nslc,
      kind: st.kind,
      unit,
      sample_rate_hz: 40,
      t_start_rel_s: tStart,
      t_onset_rel_s: tRel,
      samples: synthesizeWaveform({
        sampleRateHz: 40,
        tStartRelS: tStart,
        tOnsetRelS: tRel,
        durationS: 40,
        peakPhys: peak,
        phase: 'point_source',
        kind: st.kind,
        seed: 2002 + idx * 71,
      }),
    })
    return {
      nslc: st.nslc,
      site: st.site,
      kind: st.kind,
      lat: st.lat,
      lon: st.lon,
      t_onset_s: Number((e2EpochMs / 1000 + tRel).toFixed(3)),
      t_rel_s: tRel,
      t_onset_utc: new Date(e2EpochMs + tRel * 1000).toISOString(),
      resid_s: Number(((idx - 1.5) * 0.14).toFixed(2)),
      peak_phys: peak,
      unit,
      snr: Number((18.5 - idx * 2.4).toFixed(1)),
      phase: 'point_source',
      dur80_s: 1.85,
      c_nu: 0.42,
      snippet_index: snippetIdx,
    }
  })

  const event2: PublishedEvent = {
    id: 'tucson-2026-11-05-e002',
    event_id: 2,
    classification: 'point_source',
    verdict: 'not_a_boom',
    t0_s: e2EpochMs / 1000,
    t_utc: '2026-11-05T04:04:19.000Z',
    t0_mst: '2026-11-04 21:04:19 MST',
    anchor_lat: 31.869,
    anchor_lon: -111.125,
    heading_deg: 0,
    heading_sigma_deg: null,
    mach: 1.0,
    mach_sigma: null,
    offset_km: 41.8,
    offset_sigma_km: 1.8,
    alt_km: 0.0,
    alt_sigma_km: null,
    v_gnd_kms: 0.342,
    n_picks: e2Picks.length,
    n_direct: 4,
    n_tropo: 0,
    n_strato: 0,
    n_pres: 2,
    llr: 11.4,
    delta_bic_best: -18.2,
    chi2: 2.8,
    loo_max_resid_s: 0.38,
    atm_source: 'GFS 0.25° 2026-11-05 00Z',
    corroboration: { status: 'not_applicable' },
    track_pts: e2Carpet.track_pts,
    carpet_grid: e2Carpet.carpet_grid,
    uncertainty_fan: e2Carpet.uncertainty_fan,
    picks: e2Picks,
    quiet_stations: [],
  }

  // ── Event 3: Nov 4, 2026 16:48:32 UTC (9:48 AM MST) — Mach 1.54 Goldwater Range boom (corroborated)
  const e3EpochMs = Date.parse('2026-11-04T16:48:32.000Z')
  const e3Carpet = buildSyntheticMachCarpet({
    anchorLat: 32.792,
    anchorLon: -112.315,
    headingDeg: 118.5,
    mach: 1.54,
    altKm: 12.6,
    vGndKms: 0.459,
    cEffKms: 0.324,
    halfWidthKm: 39,
    secondaryHalfWidthKm: 70,
    sMinKm: -85,
    sMaxKm: 92,
    headingSigmaDeg: 2.8,
    offsetSigmaKm: 2.4,
  })
  const snipInputsDay4: EncodeSnippetInput[] = []
  const e3TrackRad = (118.5 * Math.PI) / 180
  const mEff3 = 0.459 / 0.324
  const coneSlope3 = Math.sqrt(mEff3 * mEff3 - 1) / 0.459

  const e3Picks: EventPick[] = [
    { nslc: 'AM.R83F4.00.EHZ', phase: 'direct', residS: -0.14, peakPhys: 19.4, snr: 31.2 },
    { nslc: 'AM.R61D0.00.HDF', phase: 'direct', residS: 0.09, peakPhys: 3.45, snr: 62.1 },
    { nslc: 'AM.R55E2.00.HDF', phase: 'direct', residS: 0.16, peakPhys: 2.71, snr: 44.8 },
    { nslc: 'AM.R20A7.00.HDF', phase: 'direct', residS: -0.21, peakPhys: 1.38, snr: 23.7 },
    { nslc: 'TA.X14A.00.BDF', phase: 'direct', residS: 0.11, peakPhys: 2.15, snr: 38.0 },
    { nslc: 'AZ.WUAZ.00.BHZ', phase: 'direct', residS: 0.28, peakPhys: 11.2, snr: 19.6 },
    { nslc: 'AM.R18C9.00.HDF', phase: 'tropo', residS: -0.35, peakPhys: 0.86, snr: 15.2 },
  ].map((spec, idx) => {
    const st = stationByNslc.get(spec.nslc)!
    const dN = (st.lat - 32.792) * 111.12
    const dE = (st.lon - -112.315) * 111.12 * Math.cos((32.792 * Math.PI) / 180)
    const along = dN * Math.cos(e3TrackRad) + dE * Math.sin(e3TrackRad)
    const cross = -dN * Math.sin(e3TrackRad) + dE * Math.cos(e3TrackRad)
    const tRel = Number((along / 0.459 + Math.hypot(cross, 12.6) * coneSlope3 + spec.residS).toFixed(3))
    const tStart = Number((tRel - 18).toFixed(3))
    const unit = st.kind === 'pressure' ? 'Pa' : 'µm/s'
    const snippetIdx = snipInputsDay4.length
    snipInputsDay4.push({
      event_id: 3,
      nslc: st.nslc,
      kind: st.kind,
      unit,
      sample_rate_hz: 40,
      t_start_rel_s: tStart,
      t_onset_rel_s: tRel,
      samples: synthesizeWaveform({
        sampleRateHz: 40,
        tStartRelS: tStart,
        tOnsetRelS: tRel,
        durationS: 44,
        peakPhys: spec.peakPhys,
        phase: spec.phase,
        kind: st.kind,
        seed: 3003 + idx * 83,
      }),
    })
    return {
      nslc: st.nslc,
      site: st.site,
      kind: st.kind,
      lat: st.lat,
      lon: st.lon,
      t_onset_s: Number((e3EpochMs / 1000 + tRel).toFixed(3)),
      t_rel_s: tRel,
      t_onset_utc: new Date(e3EpochMs + tRel * 1000).toISOString(),
      resid_s: spec.residS,
      peak_phys: spec.peakPhys,
      unit,
      snr: spec.snr,
      phase: spec.phase,
      dur80_s: spec.phase === 'direct' ? 0.27 : 0.94,
      c_nu: spec.phase === 'direct' ? 0.93 : 0.71,
      snippet_index: snippetIdx,
    }
  })
  e3Picks.sort((a, b) => a.t_rel_s - b.t_rel_s)

  const event3: PublishedEvent = {
    id: 'tucson-2026-11-04-e003',
    event_id: 3,
    classification: 'supersonic',
    verdict: 'sonic_boom',
    t0_s: e3EpochMs / 1000,
    t_utc: '2026-11-04T16:48:32.000Z',
    t0_mst: '2026-11-04 09:48:32 MST',
    anchor_lat: 32.792,
    anchor_lon: -112.315,
    heading_deg: 118.5,
    heading_sigma_deg: 2.8,
    mach: 1.54,
    mach_sigma: 0.07,
    offset_km: 76.2,
    offset_sigma_km: 2.4,
    alt_km: 12.6,
    alt_sigma_km: 1.4,
    v_gnd_kms: 0.459,
    n_picks: e3Picks.length,
    n_direct: 6,
    n_tropo: 1,
    n_strato: 0,
    n_pres: 5,
    llr: 54.2,
    delta_bic_best: 41.9,
    chi2: 4.18,
    loo_max_resid_s: 0.34,
    atm_source: 'GFS 0.25° 2026-11-04 12Z',
    corroboration: {
      status: 'corroborated',
      ac_type: 'Example B',
      is_military: true,
      emit_peak_mach_true: 1.56,
      rms_emit_s: 0.29,
      miss_km: 1.6,
      direct_match_frac: 1.0,
      callsign: null,
      icao: null,
    },
    track_pts: e3Carpet.track_pts,
    carpet_grid: e3Carpet.carpet_grid,
    uncertainty_fan: e3Carpet.uncertainty_fan,
    picks: e3Picks,
    quiet_stations: [{ site: 'PHX2', lat: 33.512, lon: -112.142, cross_track_km: 74.1 }],
  }

  // ── Event 4: Nov 3, 2026 01:17:45 UTC — Likely boom near Benson / Sierra Vista
  const e4EpochMs = Date.parse('2026-11-03T01:17:45.000Z')
  const e4Carpet = buildSyntheticMachCarpet({
    anchorLat: 31.765,
    anchorLon: -110.345,
    headingDeg: 214.0,
    mach: 1.28,
    altKm: 10.2,
    vGndKms: 0.386,
    cEffKms: 0.321,
    halfWidthKm: 28,
    secondaryHalfWidthKm: 56,
    sMinKm: -65,
    sMaxKm: 70,
    headingSigmaDeg: 7.5,
    offsetSigmaKm: 5.4,
  })
  const snipInputsDay3: EncodeSnippetInput[] = []
  const e4TrackRad = (214.0 * Math.PI) / 180
  const mEff4 = 0.386 / 0.321
  const coneSlope4 = Math.sqrt(mEff4 * mEff4 - 1) / 0.386

  const e4Picks: EventPick[] = [
    { nslc: 'AM.RD8B2.00.HDF', phase: 'direct', residS: -0.22, peakPhys: 1.48, snr: 24.5 },
    { nslc: 'AM.RF210.00.EHZ', phase: 'direct', residS: 0.31, peakPhys: 12.1, snr: 18.2 },
    { nslc: 'AM.RC409.00.HDF', phase: 'direct', residS: -0.15, peakPhys: 1.92, snr: 29.4 },
    { nslc: 'TA.Y16A.00.BDF', phase: 'direct', residS: 0.26, peakPhys: 1.12, snr: 16.9 },
    { nslc: 'TA.Z17A.00.BDF', phase: 'strato', residS: 0.52, peakPhys: 0.64, snr: 12.3 },
  ].map((spec, idx) => {
    const st = stationByNslc.get(spec.nslc)!
    const dN = (st.lat - 31.765) * 111.12
    const dE = (st.lon - -110.345) * 111.12 * Math.cos((31.765 * Math.PI) / 180)
    const along = dN * Math.cos(e4TrackRad) + dE * Math.sin(e4TrackRad)
    const cross = -dN * Math.sin(e4TrackRad) + dE * Math.cos(e4TrackRad)
    const tRel = Number((along / 0.386 + Math.hypot(cross, 10.2) * coneSlope4 + (spec.phase === 'strato' ? 24 : 0) + spec.residS).toFixed(3))
    const tStart = Number((tRel - 18).toFixed(3))
    const unit = st.kind === 'pressure' ? 'Pa' : 'µm/s'
    const snippetIdx = snipInputsDay3.length
    snipInputsDay3.push({
      event_id: 4,
      nslc: st.nslc,
      kind: st.kind,
      unit,
      sample_rate_hz: 40,
      t_start_rel_s: tStart,
      t_onset_rel_s: tRel,
      samples: synthesizeWaveform({
        sampleRateHz: 40,
        tStartRelS: tStart,
        tOnsetRelS: tRel,
        durationS: 44,
        peakPhys: spec.peakPhys,
        phase: spec.phase,
        kind: st.kind,
        seed: 4004 + idx * 67,
      }),
    })
    return {
      nslc: st.nslc,
      site: st.site,
      kind: st.kind,
      lat: st.lat,
      lon: st.lon,
      t_onset_s: Number((e4EpochMs / 1000 + tRel).toFixed(3)),
      t_rel_s: tRel,
      t_onset_utc: new Date(e4EpochMs + tRel * 1000).toISOString(),
      resid_s: spec.residS,
      peak_phys: spec.peakPhys,
      unit,
      snr: spec.snr,
      phase: spec.phase,
      dur80_s: spec.phase === 'direct' ? 0.34 : 1.55,
      c_nu: spec.phase === 'direct' ? 0.86 : 0.68,
      snippet_index: snippetIdx,
    }
  })
  e4Picks.sort((a, b) => a.t_rel_s - b.t_rel_s)

  const event4: PublishedEvent = {
    id: 'tucson-2026-11-03-e004',
    event_id: 4,
    classification: 'supersonic',
    verdict: 'likely_boom',
    t0_s: e4EpochMs / 1000,
    t_utc: '2026-11-03T01:17:45.000Z',
    t0_mst: '2026-11-02 18:17:45 MST',
    anchor_lat: 31.765,
    anchor_lon: -110.345,
    heading_deg: 214.0,
    heading_sigma_deg: 7.5,
    mach: 1.28,
    mach_sigma: 0.14,
    offset_km: 24.6,
    offset_sigma_km: 5.4,
    alt_km: 10.2,
    alt_sigma_km: 2.3,
    v_gnd_kms: 0.386,
    n_picks: e4Picks.length,
    n_direct: 4,
    n_tropo: 0,
    n_strato: 1,
    n_pres: 4,
    llr: 21.8,
    delta_bic_best: 14.3,
    chi2: 3.9,
    loo_max_resid_s: 0.58,
    atm_source: 'GFS 0.25° 2026-11-03 00Z',
    corroboration: {
      status: 'uncorroborated',
      ac_type: null,
      is_military: null,
    },
    track_pts: e4Carpet.track_pts,
    carpet_grid: e4Carpet.carpet_grid,
    uncertainty_fan: e4Carpet.uncertainty_fan,
    picks: e4Picks,
    quiet_stations: [{ site: 'Z16A', lat: 31.384, lon: -110.892, cross_track_km: 31.2 }],
  }

  // ── Event 5: Nov 1, 2026 11:22:09 UTC — M2.4 Safford earthquake
  const e5EpochMs = Date.parse('2026-11-01T11:22:09.000Z')
  const e5Carpet = buildSyntheticMachCarpet({
    anchorLat: 32.842,
    anchorLon: -109.742,
    headingDeg: 0,
    mach: 1.0,
    altKm: 0,
    vGndKms: 5.8,
    cEffKms: 3.4,
    halfWidthKm: 18,
    secondaryHalfWidthKm: 28,
    sMinKm: -15,
    sMaxKm: 15,
    nS: 9,
    nY: 9,
  })
  const snipInputsDay1: EncodeSnippetInput[] = []
  const e5Picks: EventPick[] = ['US.SAZ1.00.BHZ', 'TA.W17A.00.BDF', 'IU.TUC.00.BHZ', 'TA.X16A.00.BDF'].map((nslc, idx) => {
    const st = stationByNslc.get(nslc)!
    const dist = haversineKm({ lat: 32.842, lon: -109.742 }, st)
    const tRel = Number((dist / 5.85).toFixed(3))
    const tStart = Number((tRel - 14).toFixed(3))
    const unit = st.kind === 'pressure' ? 'Pa' : 'µm/s'
    const peak = st.kind === 'seismic' ? Number((32.5 / Math.max(1, dist / 25)).toFixed(2)) : Number((0.42 / Math.max(1, dist / 30)).toFixed(2))
    const snippetIdx = snipInputsDay1.length
    snipInputsDay1.push({
      event_id: 5,
      nslc: st.nslc,
      kind: st.kind,
      unit,
      sample_rate_hz: 40,
      t_start_rel_s: tStart,
      t_onset_rel_s: tRel,
      samples: synthesizeWaveform({
        sampleRateHz: 40,
        tStartRelS: tStart,
        tOnsetRelS: tRel,
        durationS: 38,
        peakPhys: peak,
        phase: 'seismic',
        kind: st.kind,
        seed: 5005 + idx * 59,
      }),
    })
    return {
      nslc: st.nslc,
      site: st.site,
      kind: st.kind,
      lat: st.lat,
      lon: st.lon,
      t_onset_s: Number((e5EpochMs / 1000 + tRel).toFixed(3)),
      t_rel_s: tRel,
      t_onset_utc: new Date(e5EpochMs + tRel * 1000).toISOString(),
      resid_s: Number(((idx - 1) * 0.08).toFixed(2)),
      peak_phys: peak,
      unit,
      snr: Number((28.0 - idx * 4.5).toFixed(1)),
      phase: 'seismic',
      dur80_s: 4.1,
      c_nu: 0.25,
      snippet_index: snippetIdx,
    }
  })

  const event5: PublishedEvent = {
    id: 'tucson-2026-11-01-e005',
    event_id: 5,
    classification: 'seismic',
    verdict: 'earthquake',
    t0_s: e5EpochMs / 1000,
    t_utc: '2026-11-01T11:22:09.000Z',
    t0_mst: '2026-11-01 04:22:09 MST',
    anchor_lat: 32.842,
    anchor_lon: -109.742,
    heading_deg: 0,
    heading_sigma_deg: null,
    mach: 0,
    mach_sigma: null,
    offset_km: 129.4,
    offset_sigma_km: 1.2,
    alt_km: 0,
    alt_sigma_km: null,
    v_gnd_kms: 5.85,
    n_picks: e5Picks.length,
    n_direct: 4,
    n_tropo: 0,
    n_strato: 0,
    n_pres: 2,
    llr: 31.2,
    delta_bic_best: -42.5,
    chi2: 1.9,
    loo_max_resid_s: 0.19,
    atm_source: 'IASPEI91 / USGS catalog check',
    corroboration: { status: 'usgs_seismic_match' },
    track_pts: e5Carpet.track_pts,
    carpet_grid: e5Carpet.carpet_grid,
    uncertainty_fan: e5Carpet.uncertainty_fan,
    picks: e5Picks,
    quiet_stations: [],
  }

  // Generate realistic background trigger times per day for timeline noise-floor strip
  const makeTriggers = (seed: number, count: number): number[] => {
    const r = mulberry32(seed)
    const out: number[] = []
    for (let i = 0; i < count; i++) out.push(Math.round(r() * 86400))
    return out.sort((a, b) => a - b)
  }

  const dayConfigs: Array<{
    day: string
    events: PublishedEvent[]
    snippets?: ArrayBuffer
    triggers: number[]
    stationsReporting: number
  }> = [
    { day: '2026-11-01', events: [event5], snippets: encodeSnippetPack(snipInputsDay1), triggers: makeTriggers(71, 68), stationsReporting: 24 },
    { day: '2026-11-02', events: [], triggers: makeTriggers(72, 54), stationsReporting: 25 },
    { day: '2026-11-03', events: [event4], snippets: encodeSnippetPack(snipInputsDay3), triggers: makeTriggers(73, 74), stationsReporting: 25 },
    { day: '2026-11-04', events: [event3], snippets: encodeSnippetPack(snipInputsDay4), triggers: makeTriggers(74, 88), stationsReporting: 26 },
    { day: '2026-11-05', events: [event1, event2], snippets: encodeSnippetPack(snipInputsDay5), triggers: makeTriggers(75, 112), stationsReporting: 26 },
    { day: '2026-11-06', events: [], triggers: makeTriggers(76, 49), stationsReporting: 25 },
    { day: '2026-11-07', events: [], triggers: makeTriggers(77, 42), stationsReporting: 26 },
  ]

  const bundlesByRelPath: Record<string, DayBundle> = {}
  const snippetsByRelPath: Record<string, ArrayBuffer> = {}
  const catalogEvents: CatalogEventSummary[] = []
  const catalogDays: CatalogDaySummary[] = []
  const manifestDays: PublishManifest['days'] = {}

  const bboxMap = new Map<string, [number, number, number, number]>([
    [event1.id, e1Carpet.carpet_bbox],
    [event2.id, e2Carpet.carpet_bbox],
    [event3.id, e3Carpet.carpet_bbox],
    [event4.id, e4Carpet.carpet_bbox],
    [event5.id, e5Carpet.carpet_bbox],
  ])

  for (const cfg of dayConfigs) {
    const bundleRel = `v1/days/region=tucson/${cfg.day}-g000001.json`
    const snipRel = cfg.snippets ? `v1/snippets/region=tucson/${cfg.day}-g000001.snips.bin` : null
    const supersonicCount = cfg.events.filter((e) => e.verdict === 'sonic_boom' || e.verdict === 'likely_boom').length

    const bundle: DayBundle = {
      schema_version: 1,
      region: 'tucson',
      day: cfg.day,
      engine_version: '0.2.0-demo',
      status: 'refined',
      day_start_utc: `${cfg.day}T00:00:00Z`,
      day_end_utc: `${cfg.day}T23:59:59Z`,
      pipeline_receipt: {
        stations_reporting: cfg.stationsReporting,
        triggers_total: cfg.triggers.length,
        events_total: cfg.events.length,
        supersonic_total: supersonicCount,
      },
      trigger_times_rel_s: cfg.triggers,
      events: cfg.events,
    }
    bundlesByRelPath[bundleRel] = bundle
    if (cfg.snippets && snipRel) snippetsByRelPath[snipRel] = cfg.snippets

    catalogDays.push({
      region: 'tucson',
      day: cfg.day,
      status: 'refined',
      event_count: cfg.events.length,
      supersonic_count: supersonicCount,
      station_reporting_count: cfg.stationsReporting,
      bundle_rel_path: bundleRel,
      snippets_rel_path: snipRel,
    })

    manifestDays[`region=tucson/day=${cfg.day}`] = {
      region: 'tucson',
      day: cfg.day,
      engine_version: '0.2.0-demo',
      status: 'refined',
      event_count: cfg.events.length,
      supersonic_count: supersonicCount,
      station_reporting_count: cfg.stationsReporting,
      bundle: { rel_path: bundleRel, generation: 1, bytes: 0, blake3: 'demo' },
      snippets: snipRel ? { rel_path: snipRel, generation: 1, bytes: cfg.snippets?.byteLength ?? 0, blake3: 'demo' } : null,
    }

    for (const ev of cfg.events) {
      catalogEvents.push({
        id: ev.id,
        region: 'tucson',
        day: cfg.day,
        event_id: ev.event_id,
        classification: ev.classification,
        verdict: ev.verdict,
        t_utc: ev.t_utc,
        t0_mst: ev.t0_mst,
        anchor_lat: ev.anchor_lat,
        anchor_lon: ev.anchor_lon,
        heading_deg: ev.heading_deg,
        mach: ev.mach,
        alt_km: ev.alt_km,
        offset_km: ev.offset_km,
        n_picks: ev.n_picks,
        n_direct: ev.n_direct,
        n_pres: ev.n_pres,
        llr: ev.llr,
        corroboration_status: ev.corroboration?.status ?? null,
        matched_ac_type: ev.corroboration?.ac_type ?? null,
        matched_is_military: ev.corroboration?.is_military ?? null,
        carpet_bbox: bboxMap.get(ev.id) ?? [ev.anchor_lat - 0.5, ev.anchor_lon - 0.5, ev.anchor_lat + 0.5, ev.anchor_lon + 0.5],
        bundle_rel_path: bundleRel,
        snippets_rel_path: snipRel,
      })
    }
  }

  // Newest events first
  catalogEvents.sort((a, b) => Date.parse(b.t_utc) - Date.parse(a.t_utc))

  const stationsDir: StationsDirectory = {
    schema_version: 1,
    region: 'tucson',
    stations: DEMO_STATIONS,
  }

  const coverage: MonthlyCoverage = {
    schema_version: 1,
    region: 'tucson',
    month: '2026-11',
    days: dayConfigs.map((c) => ({
      day: c.day,
      n_channels_live: c.stationsReporting,
      n_pressure_live: 17,
      n_seismic_live: c.stationsReporting - 17,
      median_uptime_frac: c.day === '2026-11-02' ? 0.91 : 0.98,
    })),
  }

  const catalog: CatalogIndex = {
    schema_version: 1,
    generation: 1,
    generated_at_utc: '2026-11-07T06:00:00Z',
    active_engine_version: '0.2.0-demo',
    regions: ['tucson'],
    window_start_day: '2026-11-01',
    window_end_day: '2026-11-07',
    total_days: dayConfigs.length,
    total_stations: DEMO_STATIONS.length,
    events: catalogEvents,
    days: catalogDays,
  }

  const manifest: PublishManifest = {
    schema_version: 1,
    generation: 1,
    updated_at_utc: '2026-11-07T06:00:00Z',
    active_engine_version: '0.2.0-demo',
    source_warehouse_generation: 486,
    catalog_index: { rel_path: 'v1/index/latest-g000001.json', generation: 1, bytes: 0, blake3: 'demo' },
    stations: {
      tucson: { rel_path: 'v1/stations/region=tucson-g000001.json', generation: 1, bytes: 0, blake3: 'demo' },
    },
    coverage: {
      'region=tucson/month=2026-11': { rel_path: 'v1/coverage/region=tucson/2026-11-g000001.json', generation: 1, bytes: 0, blake3: 'demo' },
    },
    days: manifestDays,
  }

  cachedDemo = {
    manifest,
    catalog,
    stationsByRegion: { tucson: stationsDir },
    coverageByKey: { 'region=tucson/month=2026-11': coverage },
    bundlesByRelPath,
    snippetsByRelPath,
  }
  return cachedDemo
}
