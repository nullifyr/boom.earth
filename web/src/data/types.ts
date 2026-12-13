/**
 * Zone C v1 publish wire contract — byte-for-byte mirror of `boom-engine export-publish`
 * and `boom_core::PublishManifest`.
 */

export type CatalogVerdict = 'sonic_boom' | 'likely_boom' | 'not_a_boom' | 'earthquake' | 'unresolved'

export type StationKind = 'pressure' | 'seismic' | 'other'

export interface PublishArtifact {
  rel_path: string
  generation: number
  bytes: number
  blake3: string
  content_type?: string | null
}

export interface PublishDayEntry {
  region: string
  day: string
  engine_version: string
  status: string
  event_count: number
  supersonic_count: number
  station_reporting_count: number
  bundle: PublishArtifact
  snippets?: PublishArtifact | null
}

export interface PublishManifest {
  schema_version: number
  generation: number
  updated_at_utc: string
  active_engine_version: string
  source_warehouse_generation: number
  catalog_index?: PublishArtifact | null
  stations: Record<string, PublishArtifact>
  coverage: Record<string, PublishArtifact>
  days: Record<string, PublishDayEntry>
}

export interface CatalogEventSummary {
  /** Display-only interpretation. All original fits remain addressable by ID. */
  groupedUnder?: string
  relatedFits?: string[]
  screeningReason?: string
  mach_sigma?: number | null
  model?: import("./arrival").ArrivalModel
  id: string
  region: string
  day: string
  event_id: number
  classification: string
  verdict: CatalogVerdict
  t_utc: string
  t0_mst: string
  anchor_lat: number
  anchor_lon: number
  heading_deg: number
  mach: number
  alt_km: number
  offset_km: number
  n_picks: number
  n_direct: number
  n_pres: number
  llr: number
  corroboration_status?: string | null
  matched_ac_type?: string | null
  matched_is_military?: boolean | null
  /** [min_lat, min_lon, max_lat, max_lon] */
  carpet_bbox: [number, number, number, number]
  bundle_rel_path: string
  snippets_rel_path?: string | null
}

export interface CatalogDaySummary {
  day_start_utc?: string
  day_end_utc?: string
  region: string
  day: string
  status: string
  event_count: number
  supersonic_count: number
  station_reporting_count: number
  bundle_rel_path: string
  snippets_rel_path?: string | null
}

export interface CatalogIndex {
  run_kind?: 'real' | 'shadow' | 'test'
  schema_version: 1
  generation: number
  generated_at_utc: string
  active_engine_version: string
  regions: string[]
  /** Inclusive UTC dates, independent of partition labels. */
  window_start_day: string
  window_end_day: string
  total_days: number
  total_stations: number
  events: CatalogEventSummary[]
  days: CatalogDaySummary[]
}

export interface StationEntry {
  nslc?: string
  site: string
  net: string
  sta: string
  kind: StationKind
  lat: number
  lon: number
  elev_m: number
  sample_rate_hz?: number
}

export interface StationsDirectory {
  schema_version: 1
  region: string
  stations: StationEntry[]
}

export interface CoverageDay {
  day: string
  n_channels_live: number
  n_pressure_live: number
  n_seismic_live: number
  median_uptime_frac: number | null
}

export interface MonthlyCoverage {
  schema_version: 1
  region: string
  month: string
  days: CoverageDay[]
}

export interface PipelineReceipt {
  stations_reporting: number
  triggers_total: number
  events_total: number
  supersonic_total: number
}

export interface EventCorroboration {
  status: string
  ac_type?: string | null
  is_military?: boolean | null
  emit_peak_mach_true?: number | null
  rms_emit_s?: number | null
  miss_km?: number | null
  direct_match_frac?: number | null
  callsign?: string | null
  icao?: string | null
}

export interface TrackPoint {
  t_rel_s: number
  lat: number
  lon: number
  alt_km: number
}

export interface CarpetGrid {
  s_km: number[]
  y_km: number[]
  half_width_km: number
  secondary_half_width_km: number
  /** [s_idx][y_idx] geographic latitude (deg) */
  lat: number[][]
  /** [s_idx][y_idx] geographic longitude (deg) */
  lon: number[][]
  /** [s_idx][y_idx] shock arrival time relative to event t0_s (s) */
  t_arrive_rel_s: number[][]
}

export interface UncertaintyFan {
  /** [lat, lon][] along-track left 68% edge */
  left_68: [number, number][]
  /** [lat, lon][] along-track right 68% edge */
  right_68: [number, number][]
  /** [lat, lon][] along-track left 95% edge */
  left_95: [number, number][]
  /** [lat, lon][] along-track right 95% edge */
  right_95: [number, number][]
}

export interface EventPick {
  clip?: string
  nslc: string
  site: string
  kind: StationKind | string
  lat: number
  lon: number
  t_onset_s: number
  t_rel_s: number
  t_onset_utc: string
  resid_s: number
  peak_phys: number
  unit: string
  snr: number
  phase: string
  dur80_s: number
  c_nu: number | null
  snippet_index?: number | null
}

export interface QuietStation {
  site: string
  lat: number
  lon: number
  cross_track_km: number
}

export interface PublishedEvent {
  id: string
  event_id: number
  classification: string
  verdict: CatalogVerdict
  t0_s: number
  t_utc: string
  t0_mst: string
  anchor_lat: number
  anchor_lon: number
  heading_deg: number
  heading_sigma_deg?: number | null
  mach: number
  mach_sigma?: number | null
  offset_km: number
  offset_sigma_km?: number | null
  alt_km: number
  alt_sigma_km?: number | null
  v_gnd_kms: number
  n_picks: number
  n_direct: number
  n_tropo: number
  n_strato: number
  n_pres: number
  llr: number
  delta_bic_best: number
  chi2: number
  mccc_pairs?: number
  loo_max_resid_s: number | null
  atm_source: string
  corroboration?: EventCorroboration | null
  track_pts: TrackPoint[]
  carpet_grid: CarpetGrid
  uncertainty_fan: UncertaintyFan
  picks: EventPick[]
  quiet_stations: QuietStation[]
}

export interface DayBundle {
  run_kind?: 'real' | 'shadow' | 'test'
  schema_version: 1
  region: string
  day: string
  engine_version: string
  status: string
  day_start_utc: string
  day_end_utc: string
  pipeline_receipt: PipelineReceipt
  trigger_times_rel_s: number[]
  events: PublishedEvent[]
}

export interface SnippetTraceMeta {
  event_id: number
  nslc: string
  kind: string
  unit: string
  sample_rate_hz: number
  t_start_rel_s: number
  t_onset_rel_s: number
  n_samples: number
  scale_phys: number
  byte_offset: number
}

export interface SnippetHeader {
  traces: SnippetTraceMeta[]
}

export interface DecodedSnippetTrace extends SnippetTraceMeta {
  samples: Float32Array
}

export interface DecodedSnippetPack {
  version: number
  traces: DecodedSnippetTrace[]
}
