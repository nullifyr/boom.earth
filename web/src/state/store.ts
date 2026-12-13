/**
 * Application state store (Zustand).
 */
import { create } from 'zustand'
import { initialSnapshot, type Snapshot } from '@/data/snapshot'
import { PRESET_PLACES, type NamedPlace } from '@/data/places'
import type {
  CatalogEventSummary,
  CatalogIndex,
  CatalogVerdict,
  DayBundle,
  DecodedSnippetPack,
  MonthlyCoverage,
  PublishedEvent,
  PublishManifest,
  StationEntry,
  StationsDirectory,
} from '@/data/types'
import { estimate, rank } from '@/data/local'
import { haversineKm } from '@/lib/geo'
import { replayClock, type ReplaySpeed } from './replayClock'

export type AppView = 'landing' | 'explore' | 'event'
export type VerdictFilter = 'all' | 'booms' | 'quakes' | 'other'

export type CameraIntent =
  | { kind: 'overview' }
  | { kind: 'place'; lat: number; lon: number; radiusKm: number }
  | {
      kind: 'event'
      eventId: string
      lat: number
      lon: number
      headingDeg: number
      spanKm: number
      bbox: [number, number, number, number]
    }

export interface UiInsets {
  top: number
  right: number
  bottom: number
  left: number
}

export interface AppState {
  dataSource: 'loading' | 'public' | 'synthetic' | 'unavailable'
  snapshot: Snapshot | null
  selectedReplay: PublishedEvent | null
  bootError: string | null
  manifest: PublishManifest | null
  catalog: CatalogIndex | null
  stationsByRegion: Record<string, StationsDirectory>
  coverageByKey: Record<string, MonthlyCoverage>
  bundlesByRelPath: Record<string, DayBundle>
  snippetsByRelPath: Record<string, DecodedSnippetPack>
  loadingBundlePath: string | null

  view: AppView
  selectedPlace: NamedPlace
  searchText: string
  verdictFilter: VerdictFilter
  selectedEventId: string | null
  hoveredStationSite: string | null
  hoveredEventId: string | null
  aboutOpen: boolean

  replayPlaying: boolean
  replaySpeed: ReplaySpeed
  replayRange: [number, number]
  /** Incremented whenever the user clicks Replay Sequence to re-run Arm -> Chase -> Sweep -> Settle */
  sequenceTrigger: number

  globeReady: boolean
  dayMapSharp: boolean
  cameraAltitudeKm: number
  uiInsets: UiInsets
  cameraIntent: CameraIntent
  /** Wall timestamp until which UI entrances are running (texture upload gate holds until past this) */
  motionBusyUntil: number

  boot: () => Promise<void>
  selectPlace: (place: NamedPlace, openExplore?: boolean) => void
  openEvent: (eventId: string) => Promise<void>
  replayEventSequence: () => void
  backToExplore: () => void
  backToLanding: () => void
  stepEvent: (delta: -1 | 1) => Promise<void>
  setSearchText: (text: string) => void
  setVerdictFilter: (filter: VerdictFilter) => void
  setHoveredStation: (site: string | null) => void
  setHoveredEvent: (id: string | null) => void
  setAboutOpen: (open: boolean) => void
  toggleReplay: () => void
  setReplayPlaying: (playing: boolean) => void
  setReplaySpeed: (speed: ReplaySpeed) => void
  seekReplay: (relS: number) => void
  setGlobeReady: (ready: boolean) => void
  setDayMapSharp: (sharp: boolean) => void
  setCameraAltitudeKm: (km: number) => void
  setUiInsets: (insets: Partial<UiInsets>) => void
  markMotionBusy: (durationMs: number) => void
}

export function computeCarpetBounds(ev: PublishedEvent): {
  minS: number
  maxS: number
  carpetStartS: number
  carpetEndS: number
} {
  if (ev.verdict === 'unresolved' && ev.picks.length) {
    // The proposed track has no asserted footprint. Replay the actual station onsets.
    const times = ev.picks.map(p => p.t_rel_s)
    const minS = Math.floor(Math.min(...times)) - 3
    const maxS = Math.ceil(Math.max(...times)) + 6
    return { minS, maxS, carpetStartS: minS, carpetEndS: maxS }
  }
  let cMin = Infinity
  let cMax = -Infinity
  for (const row of ev.carpet_grid.t_arrive_rel_s) {
    for (const t of row) {
      if (t < cMin) cMin = t
      if (t > cMax) cMax = t
    }
  }
  let minS = cMin
  let maxS = cMax
  for (const pt of ev.track_pts) {
    if (pt.t_rel_s < minS) minS = pt.t_rel_s
    if (pt.t_rel_s > maxS) maxS = pt.t_rel_s
  }
  for (const p of ev.picks) {
    if (p.t_rel_s - 6 < minS) minS = p.t_rel_s - 6
    if (p.t_rel_s + 12 > maxS) maxS = p.t_rel_s + 12
  }
  if (!Number.isFinite(minS) || !Number.isFinite(maxS) || maxS <= minS) {
    return { minS: -120, maxS: 180, carpetStartS: -100, carpetEndS: 150 }
  }
  if (!Number.isFinite(cMin) || !Number.isFinite(cMax)) {
    cMin = minS
    cMax = maxS
  }
  return {
    minS: Math.floor(minS) - 5,
    maxS: Math.ceil(maxS) + 8,
    carpetStartS: cMin,
    carpetEndS: cMax,
  }
}

export function filterCatalogEvents(
  events: readonly CatalogEventSummary[],
  place: NamedPlace,
  verdictFilter: VerdictFilter,
  searchText: string,
): CatalogEventSummary[] {
  const q = searchText.trim().toLowerCase()
  return events.filter((ev) => {
    if (ev.groupedUnder) return false
    if (place.radiusKm > 0) {
      const d = haversineKm({ lat: place.lat, lon: place.lon }, { lat: ev.anchor_lat, lon: ev.anchor_lon })
      if (d > place.radiusKm && !estimate(ev,place).local) return false
    }
    if (verdictFilter === 'booms' && ev.verdict !== 'sonic_boom' && ev.verdict !== 'likely_boom') return false
    if (verdictFilter === 'quakes' && ev.verdict !== 'earthquake') return false
    if (verdictFilter === 'other' && ev.verdict !== 'unresolved' && ev.verdict !== 'not_a_boom') return false
    if (q && place.id === 'all') {
      const hay = `${ev.id} ${ev.day} ${ev.region} ${ev.verdict} ${ev.classification} ${ev.matched_ac_type ?? ''}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  }).sort((a,b)=>rank(a,place)-rank(b,place)||verdictRank(a.verdict)-verdictRank(b.verdict)||Date.parse(b.t_utc)-Date.parse(a.t_utc))
}

export function selectAllStations(st: AppState): StationEntry[] {
  const out: StationEntry[] = []
  const seen = new Set<string>()
  for (const dir of Object.values(st.stationsByRegion)) {
    for (const s of dir.stations) {
      if (seen.has(s.site)) continue
      seen.add(s.site)
      out.push(s)
    }
  }
  return out
}

export function selectSelectedSummary(st: AppState): CatalogEventSummary | null {
  if (!st.selectedEventId || !st.catalog) return null
  return st.catalog.events.find((e) => e.id === st.selectedEventId) ?? null
}

export function selectSelectedEvent(st: AppState): PublishedEvent | null {
  const sum = selectSelectedSummary(st)
  if (!sum) return null
  if (st.snapshot) return st.selectedReplay?.id === sum.id ? st.selectedReplay : null
  const bundle = st.bundlesByRelPath[sum.bundle_rel_path]
  if (!bundle) return null
  return bundle.events.find((e) => e.id === sum.id || e.event_id === sum.event_id) ?? null
}

export function selectSelectedSnippets(st: AppState): DecodedSnippetPack | null {
  const sum = selectSelectedSummary(st)
  if (!sum?.snippets_rel_path) return null
  return st.snippetsByRelPath[sum.snippets_rel_path] ?? null
}

export function verdictRank(v: CatalogVerdict): number {
  switch (v) {
    case 'sonic_boom':
      return 0
    case 'likely_boom':
      return 1
    case 'earthquake':
      return 2
    case 'not_a_boom':
      return 3
    case 'unresolved':
      return 4
  }
}

export const useApp = create<AppState>((set, get) => ({
  dataSource: 'loading',
  snapshot: null,
  selectedReplay: null,
  bootError: null,
  manifest: null,
  catalog: null,
  stationsByRegion: {},
  coverageByKey: {},
  bundlesByRelPath: {},
  snippetsByRelPath: {},
  loadingBundlePath: null,

  view: 'landing',
  selectedPlace: PRESET_PLACES[0],
  searchText: '',
  verdictFilter: 'all',
  selectedEventId: null,
  hoveredStationSite: null,
  hoveredEventId: null,
  aboutOpen: false,

  replayPlaying: false,
  replaySpeed: 5,
  replayRange: [-120, 180],
  sequenceTrigger: 0,

  globeReady: false,
  dayMapSharp: false,
  cameraAltitudeKm: 18500,
  uiInsets: { top: 64, right: 0, bottom: 0, left: 0 },
  cameraIntent: { kind: 'overview' },
  motionBusyUntil: 0,

  async boot() {
    try {
      const snapshot = await initialSnapshot()
      if (snapshot.kind === 'research') throw Error('Private packet')
      set({
        dataSource: snapshot.kind, snapshot, catalog: snapshot.catalog,
        stationsByRegion: snapshot.stationsByRegion, coverageByKey: snapshot.coverageByKey,
        bootError: null,
      })
    } catch (err) {
      set({
        dataSource: 'unavailable',
        bootError: err instanceof Error ? err.message : String(err),
      })
    }
  },

  selectPlace(place, openExplore = true) {
    replayClock.configure({
      eventId: null,
      eventEpochMs: null,
      minS: -120,
      maxS: 180,
      startRelS: 0,
      playing: false,
    })
    set({
      selectedPlace: place,
      verdictFilter: 'all',
      selectedEventId: null,
      replayPlaying: false,
      view: openExplore ? 'explore' : get().view,
      motionBusyUntil: performance.now() + 480,
      cameraIntent: place.id === 'all' && place.region === 'na' ? { kind: 'overview' } : {
        kind: 'place',
        lat: place.lat,
        lon: place.lon,
        radiusKm: place.radiusKm > 0 ? place.radiusKm : 260,
      },
    })
  },

  async openEvent(eventId) {
    const st = get()
    const summary = st.catalog?.events.find((e) => e.id === eventId)
    if (!summary) return

    const spanKm = Math.max(
      140,
      haversineKm(
        { lat: summary.carpet_bbox[0], lon: summary.carpet_bbox[1] },
        { lat: summary.carpet_bbox[2], lon: summary.carpet_bbox[3] },
      ),
    )

    set({
      view: 'event',
      selectedEventId: summary.id,
      hoveredEventId: null,
      loadingBundlePath: null,
      selectedReplay: null,
      motionBusyUntil: performance.now() + 480,
      cameraIntent: {
        kind: 'event',
        eventId: summary.id,
        lat: summary.anchor_lat,
        lon: summary.anchor_lon,
        headingDeg: summary.heading_deg,
        spanKm,
        bbox: summary.carpet_bbox,
      },
    })

    try {
      const ev = st.snapshot?.entries.get(eventId)?.()
      if (!ev) throw Error('Missing local replay')
      set({selectedReplay: ev})
      if (ev && get().selectedEventId === summary.id) {
        const bounds = computeCarpetBounds(ev)
        const hasReplay = ev.classification === 'supersonic'
        replayClock.configure({
          eventId: ev.id,
          eventEpochMs: Date.parse(ev.t_utc),
          minS: bounds.minS,
          maxS: bounds.maxS,
          startRelS: hasReplay ? bounds.carpetStartS : 0,
          playing: hasReplay,
          manualOverride: ev.verdict === 'unresolved',
        })
        set((cur) => ({
          replayRange: [bounds.minS, bounds.maxS],
          replayPlaying: hasReplay,
          sequenceTrigger: cur.sequenceTrigger + 1,
        }))
      }

    } catch (err) {
      console.error('[data] failed to reconstruct event:', err)
      set({ loadingBundlePath: null })
    }
  },

  replayEventSequence() {
    const ev = selectSelectedEvent(get())
    if (!ev) return
    const bounds = computeCarpetBounds(ev)
    replayClock.configure({
      eventId: ev.id,
      eventEpochMs: Date.parse(ev.t_utc),
      minS: bounds.minS,
      maxS: bounds.maxS,
      startRelS: bounds.carpetStartS,
      playing: true,
      manualOverride: ev.verdict === 'unresolved',
    })
    set((cur) => ({
      replayRange: [bounds.minS, bounds.maxS],
      replayPlaying: true,
      sequenceTrigger: cur.sequenceTrigger + 1,
    }))
  },

  backToExplore() {
    const place = get().selectedPlace
    replayClock.configure({
      eventId: null,
      eventEpochMs: null,
      minS: -120,
      maxS: 180,
      startRelS: 0,
      playing: false,
    })
    set({
      view: 'explore',
      selectedEventId: null,
      replayPlaying: false,
      motionBusyUntil: performance.now() + 420,
      cameraIntent: place.id === 'all' && place.region === 'na' ? { kind: 'overview' } : {
        kind: 'place',
        lat: place.lat,
        lon: place.lon,
        radiusKm: place.radiusKm > 0 ? place.radiusKm : 260,
      },
    })
  },

  backToLanding() {
    replayClock.configure({
      eventId: null,
      eventEpochMs: null,
      minS: -120,
      maxS: 180,
      startRelS: 0,
      playing: false,
    })
    set({
      view: 'landing',
      selectedEventId: null,
      replayPlaying: false,
      motionBusyUntil: performance.now() + 420,
      cameraIntent: { kind: 'overview' },
    })
  },

  async stepEvent(delta) {
    const st = get()
    if (!st.catalog) return
    const filtered = filterCatalogEvents(st.catalog.events, st.selectedPlace, st.verdictFilter, st.searchText)
    if (filtered.length === 0) return
    const idx = filtered.findIndex(e => e.id === st.selectedEventId || e.relatedFits?.includes(st.selectedEventId ?? ''))
    const nextIdx = idx < 0 ? 0 : (idx + delta + filtered.length) % filtered.length
    await get().openEvent(filtered[nextIdx].id)
  },

  setSearchText(text) {
    set({ searchText: text })
  },

  setVerdictFilter(filter) {
    set({ verdictFilter: filter })
  },

  setHoveredStation(site) {
    set({ hoveredStationSite: site })
  },

  setHoveredEvent(id) {
    set({ hoveredEventId: id })
  },

  setAboutOpen(open) {
    if (typeof document !== 'undefined') {
      if (open) document.documentElement.dataset.overlay = 'about'
      else delete document.documentElement.dataset.overlay
    }
    set({ aboutOpen: open })
  },

  toggleReplay() {
    const next = !replayClock.state.playing
    replayClock.setPlaying(next, true)
    set({ replayPlaying: next })
  },

  setReplayPlaying(playing) {
    replayClock.setPlaying(playing, true)
    set({ replayPlaying: playing })
  },

  setReplaySpeed(speed) {
    replayClock.setSpeed(speed)
    set({ replaySpeed: speed })
  },

  seekReplay(relS) {
    replayClock.seek(relS, true)
  },

  setGlobeReady(ready) {
    set({ globeReady: ready })
  },

  setDayMapSharp(sharp) {
    set({ dayMapSharp: sharp })
  },

  setCameraAltitudeKm(km) {
    set({ cameraAltitudeKm: km })
  },

  setUiInsets(insets) {
    set((s) => {
      const next = { ...s.uiInsets, ...insets }
      if (
        next.top === s.uiInsets.top &&
        next.right === s.uiInsets.right &&
        next.bottom === s.uiInsets.bottom &&
        next.left === s.uiInsets.left
      ) {
        return s
      }
      return { uiInsets: next }
    })
  },

  markMotionBusy(durationMs) {
    const until = performance.now() + durationMs
    set((s) => (until > s.motionBusyUntil ? { motionBusyUntil: until } : s))
  },
}))

// Keep React `replayPlaying` synced whenever replayClock parks cleanly at end of sweep
replayClock.onPark(() => {
  if (useApp.getState().replayPlaying) {
    useApp.setState({ replayPlaying: false })
  }
})
