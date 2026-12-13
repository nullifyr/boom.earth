/**
 * Unified GPU point-sprite sensor + orbital overview event layer (`SensorField`):
 *  - Renders all online regional stations (`·` ambient, `◆` HDR signal direct picks, `◇` ice
 *    ducted picks, `○` quiet-in-carpet stations, `◎` seismic/point picks)
 *  - Drives crisp 900 ms real-time arrival impact rings (`aPulse`) at each pick's exact observed
 *    onset time during replay (zero extra meshes, zero looping)
 *  - In overview mode (`!event`), renders catalog events as orbital verdict marks (`◆`/`◇`/`◎`/`○`)
 *    with hover callout and click-to-inspect
 */
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { BufferAttribute, BufferGeometry, PerspectiveCamera, Vector3, Vector2, Raycaster, Sphere } from 'three'
import type { CatalogEventSummary, EventPick, StationEntry } from '@/data/types'
import { formatAmplitude } from '@/lib/measurements'
import { isCandidate, machLabel } from '@/data/interpretation'
import { atAnchor } from '@/data/continental'
import { locationPoint } from '@/data/local'
import { search } from '@/data/feed'
import { latLonToWorld, worldToLatLon } from '@/lib/geo'
import { fmtLocalClock, fmtSignedSec } from '@/lib/time'
import { replayClock } from '@/state/replayClock'
import { selectAllStations, selectSelectedEvent, useApp } from '@/state/store'
import { createSensorsMaterial } from './materials'
import { createAnchor, FRAME, useRuntime } from './runtime'

export const STATION_HOVER_ANCHOR_ID = 'station:hover'
const STATION_LIFT = 1.00075
const EVENT_MARK_LIFT = 1.00095
const HIT_RADIUS_PX = 18
const PULSE_DURATION_MS = 900

interface RenderedPoint {
  key: string
  site: string
  kind: string
  lat: number
  lon: number
  world: Vector3
  normal: Vector3
  /** 0 ambient, 1 direct boom, 2 ducted, 3 quiet, 4 quake/other, 5..8 overview event marks */
  stateCode: number
  pick?: EventPick
  quietCrossKm?: number
  catalogEvent?: CatalogEventSummary
  sample?: {sites:number;pressure:number;hours:number}
}

function eventOverviewState(ev: CatalogEventSummary): number {
  if (ev.verdict === 'sonic_boom') return 5
  if (ev.verdict === 'likely_boom') return 6
  if (ev.verdict === 'earthquake') return 7
  return 8
}

export function SensorField() {
  const rt = useRuntime()
  const { gl, camera } = useThree()
  const stationsByRegion = useApp((s) => s.stationsByRegion)
  const catalog = useApp((s) => s.catalog)
  const survey = useApp(s=>s.snapshot?.week.days[0]?.survey)
  const event = useApp(selectSelectedEvent)
  const hoveredSite = useApp((s) => s.hoveredStationSite)

  // Merge regional station directory with event picks/quiet stations, or orbital overview event marks
  const list = useMemo<RenderedPoint[]>(() => {
    const base: StationEntry[] = selectAllStations(useApp.getState())
    const bySite = new Map<string, RenderedPoint>()

    for (const s of base) {
      const world = latLonToWorld(s.lat, s.lon, STATION_LIFT)
      bySite.set(s.site, {
        key: `sta:${s.site}`,
        site: s.site,
        kind: s.kind,
        lat: s.lat,
        lon: s.lon,
        world,
        normal: world.clone().normalize(),
        stateCode: 0,
      })
    }

    if (event) {
      const isBoom = event.classification === 'supersonic'
      const isHypothetical = event.verdict === 'unresolved'
      for (const q of event.quiet_stations) {
        const cur = bySite.get(q.site)
        if (cur) {
          cur.stateCode = 3
          cur.quietCrossKm = q.cross_track_km
        } else {
          const world = latLonToWorld(q.lat, q.lon, STATION_LIFT)
          bySite.set(q.site, {
            key: `sta:${q.site}`,
            site: q.site,
            kind: 'pressure',
            lat: q.lat,
            lon: q.lon,
            world,
            normal: world.clone().normalize(),
            stateCode: 3,
            quietCrossKm: q.cross_track_km,
          })
        }
      }
      for (const p of event.picks) {
        const code = isHypothetical ? 9 : !isBoom ? 4 : p.phase === 'direct' ? 1 : 2
        const cur = bySite.get(p.site)
        if (cur) {
          if (!cur.pick || p.phase === 'direct' || p.kind === 'pressure') {
            cur.stateCode = code
            cur.pick = p
          }
        } else {
          const world = latLonToWorld(p.lat, p.lon, STATION_LIFT)
          bySite.set(p.site, {
            key: `sta:${p.site}`,
            site: p.site,
            kind: p.kind,
            lat: p.lat,
            lon: p.lon,
            world,
            normal: world.clone().normalize(),
            stateCode: code,
            pick: p,
          })
        }
      }
      return [...bySite.values()]
    }

    const out: RenderedPoint[] = survey ? [] : [...bySite.values()]
    if (survey) {
      for(const [south,west,sites,pressure,hours] of survey.cells) {
        const lat=south+.5,lon=west+.5,world=latLonToWorld(lat,lon,STATION_LIFT)
        const key='cell-'+south+'-'+west
        out.push({key,site:key,kind:'cell',lat,lon,world,normal:world.clone().normalize(),stateCode:0,sample:{sites,pressure,hours}})
      }
    }
    if (catalog) {
      for (const ev of catalog.events) {
        if (ev.groupedUnder) continue
        const world = latLonToWorld(ev.anchor_lat, ev.anchor_lon, EVENT_MARK_LIFT)
        out.push({
          key: `ev:${ev.id}`,
          site: `ev:${ev.id}`,
          kind: 'event',
          lat: ev.anchor_lat,
          lon: ev.anchor_lon,
          world,
          normal: world.clone().normalize(),
          stateCode: eventOverviewState(ev),
          catalogEvent: ev,
        })
      }
    }
    return out
  }, [stationsByRegion, catalog, event, survey])

  const { geometry, stateAttr, hoverAttr, pulseAttr } = useMemo(() => {
    const n = Math.max(1, list.length)
    const pos = new Float32Array(n * 3)
    const st = new Float32Array(n)
    const hov = new Float32Array(n)
    const pul = new Float32Array(n)
    for (let i = 0; i < list.length; i++) {
      const item = list[i]
      pos[i * 3] = item.world.x
      pos[i * 3 + 1] = item.world.y
      pos[i * 3 + 2] = item.world.z
      st[i] = item.stateCode
    }
    const g = new BufferGeometry()
    const sAttr = new BufferAttribute(st, 1)
    const hAttr = new BufferAttribute(hov, 1)
    const pAttr = new BufferAttribute(pul, 1)
    g.setAttribute('position', new BufferAttribute(pos, 3))
    g.setAttribute('aState', sAttr)
    g.setAttribute('aHover', hAttr)
    g.setAttribute('aPulse', pAttr)
    g.setDrawRange(0, list.length)
    g.computeBoundingSphere()
    return { geometry: g, stateAttr: sAttr, hoverAttr: hAttr, pulseAttr: pAttr }
  }, [list])

  const material = useMemo(() => createSensorsMaterial(rt.uniforms.uPx), [rt])

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  // Register hover anchor for GlobeOverlay
  useEffect(() => {
    const a = createAnchor()
    rt.anchors.set(STATION_HOVER_ANCHOR_ID, a)
    return () => {
      if (rt.anchors.get(STATION_HOVER_ANCHOR_ID) === a) rt.anchors.delete(STATION_HOVER_ANCHOR_ID)
    }
  }, [rt])

  // Pointer tracking for hover picking and overview event click-to-inspect
  const pointer = useRef<{ x: number; y: number; inside: boolean; downX: number; downY: number }>({
    x: -1,
    y: -1,
    inside: false,
    downX: 0,
    downY: 0,
  })
  const hoveredEventIdRef = useRef<string | null>(null)

  useEffect(() => {
    const el = gl.domElement
    const onMove = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect()
      pointer.current.x = e.clientX - rect.left
      pointer.current.y = e.clientY - rect.top
      pointer.current.inside = true
    }
    const onDown = (e: PointerEvent) => {
      pointer.current.downX = e.clientX
      pointer.current.downY = e.clientY
    }
    const onUp = (e: PointerEvent) => {
      const moved = Math.hypot(e.clientX - pointer.current.downX, e.clientY - pointer.current.downY)
      if (moved < 6 && hoveredEventIdRef.current) {
        void useApp.getState().openEvent(hoveredEventIdRef.current)
      } else if (moved < 6 && e.isPrimary && e.button===0 && useApp.getState().view!=='event') {
        const r=el.getBoundingClientRect()
        const ray=new Raycaster()
        ray.setFromCamera(new Vector2(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height),camera)
        const hit=ray.ray.intersectSphere(new Sphere(new Vector3(),1),new Vector3())
        if(hit) {
          const {lat,lon}=worldToLatLon(hit)
          void search({...locationPoint(lat,lon),when:useApp.getState().selectedPlace.when??Date.now()})
        }
      }
    }
    const onLeave = () => {
      pointer.current.inside = false
      hoveredEventIdRef.current = null
      if (useApp.getState().hoveredStationSite !== null) {
        useApp.getState().setHoveredStation(null)
      }
    }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointerleave', onLeave)
    return () => {
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointerleave', onLeave)
    }
  }, [gl.domElement,camera])

  // Real-time 900 ms arrival ring trigger table (indexed by list slot)
  const pulseState = useRef({
    hitAtMs: new Float64Array(0),
    prevRelS: -Infinity,
    seekNonce: -1,
    eventId: null as string | null,
  })

  const tmp = useMemo(() => ({ ndc: new Vector3(), view: new Vector3() }), [])

  useFrame((state) => {
    const cam = state.camera as PerspectiveCamera
    const W = state.size.width
    const H = state.size.height
    const now = performance.now()
    const relS = replayClock.state.relS
    const playing = replayClock.state.playing
    const seekNonce = replayClock.state.seekNonce
    const st = useApp.getState()
    const storeHover = st.hoveredStationSite

    // Reset real-time impact timestamps on event switch, seek/replay restart, or backward scrub
    const ps = pulseState.current
    const curEvId = event?.id ?? null
    if (
      ps.hitAtMs.length !== list.length ||
      ps.eventId !== curEvId ||
      ps.seekNonce !== seekNonce ||
      relS < ps.prevRelS - 0.05
    ) {
      if (ps.hitAtMs.length !== list.length) ps.hitAtMs = new Float64Array(list.length)
      ps.hitAtMs.fill(-1)
      ps.eventId = curEvId
      ps.seekNonce = seekNonce
      ps.prevRelS = relS
    }

    // Screen-space nearest point picking when pointer is over the canvas
    let pickedKey: string | null = storeHover ? `sta:${storeHover}` : null
    if (pointer.current.inside && list.length > 0) {
      let bestDist = HIT_RADIUS_PX
      let bestItem: RenderedPoint | null = null
      for (let i = 0; i < list.length; i++) {
        const s = list[i]
        const facing = tmp.view.copy(cam.position).sub(s.world).normalize().dot(s.normal)
        if (facing < 0.05) continue
        tmp.ndc.copy(s.world).project(cam)
        if (tmp.ndc.z < -1 || tmp.ndc.z > 1) continue
        const sx = (tmp.ndc.x * 0.5 + 0.5) * W
        const sy = (-tmp.ndc.y * 0.5 + 0.5) * H
        const d = Math.hypot(sx - pointer.current.x, sy - pointer.current.y)
        // Prefer overview event marks & event picks over ambient station dots
        const bias = s.catalogEvent ? 0.55 : s.stateCode > 0 ? 0.72 : 1.0
        if (d * bias < bestDist) {
          bestDist = d * bias
          bestItem = s
        }
      }
      hoveredEventIdRef.current = bestItem?.catalogEvent?.id ?? null
      const nextStationSite = bestItem && !bestItem.catalogEvent ? bestItem.site : null
      if (nextStationSite !== storeHover) {
        st.setHoveredStation(nextStationSite)
      }
      pickedKey = bestItem?.key ?? null
    } else {
      hoveredEventIdRef.current = null
    }

    const hovArr = hoverAttr.array as Float32Array
    const pulArr = pulseAttr.array as Float32Array
    const stArr = stateAttr.array as Float32Array
    let hovDirty = false
    let pulDirty = false
    let stDirty = false

    let hoveredItem: RenderedPoint | null = null
    const seqActive = playing || rt.sequence.phase === 'arm' || rt.sequence.phase === 'chase' || rt.sequence.phase === 'sweep'

    for (let i = 0; i < list.length; i++) {
      const s = list[i]
      const isHov = s.key === pickedKey ? 1 : 0
      if (hovArr[i] !== isHov) {
        hovArr[i] = isHov
        hovDirty = true
      }
      if (isHov) hoveredItem = s

      let pulse = 0
      let effectiveState = s.stateCode

      if (s.pick && event) {
        const arrived = relS >= s.pick.t_rel_s
        if (seqActive && !arrived) {
          // Quiet waiting station until the hyperbolic wavefront reaches it
          effectiveState = 0
        } else if (arrived && ps.hitAtMs[i] < 0 && ps.prevRelS < s.pick.t_rel_s && !rt.reducedMotion) {
          ps.hitAtMs[i] = now
        }
        if (ps.hitAtMs[i] >= 0) {
          const u = (now - ps.hitAtMs[i]) / PULSE_DURATION_MS
          if (u > 0 && u < 1) pulse = u
        }
      }

      if (stArr[i] !== effectiveState) {
        stArr[i] = effectiveState
        stDirty = true
      }
      if (Math.abs(pulArr[i] - pulse) > 0.005 || (pulse === 0 && pulArr[i] !== 0)) {
        pulArr[i] = pulse
        pulDirty = true
      }
    }

    ps.prevRelS = relS

    if (hovDirty) hoverAttr.needsUpdate = true
    if (pulDirty) pulseAttr.needsUpdate = true
    if (stDirty) stateAttr.needsUpdate = true

    const anchor = rt.anchors.get(STATION_HOVER_ANCHOR_ID)
    if (anchor) {
      if (hoveredItem) {
        const facing = tmp.view.copy(cam.position).sub(hoveredItem.world).normalize().dot(hoveredItem.normal)
        anchor.visible = facing > 0.05
        if (anchor.visible) {
          tmp.ndc.copy(hoveredItem.world).project(cam)
          anchor.x = (tmp.ndc.x * 0.5 + 0.5) * W
          anchor.y = (-tmp.ndc.y * 0.5 + 0.5) * H
          if (hoveredItem.catalogEvent) {
            const ev = hoveredItem.catalogEvent
            const tz = atAnchor(ev,st.selectedPlace)
            anchor.title = isCandidate(ev)
              ? `${ev.verdict === 'sonic_boom' ? 'SONIC BOOM' : 'LIKELY BOOM'} · MACH ${machLabel(ev)}`
              : ev.verdict === 'unresolved' ? 'UNRESOLVED SIGNAL'
              : ev.verdict === 'earthquake' ? 'SEISMIC EVENT' : 'POINT ACOUSTIC'
            anchor.meta = `${fmtLocalClock(ev.t_utc, tz)} · ${ev.n_picks} PICKS`
            anchor.tone = isCandidate(ev) ? 'signal' : ev.verdict === 'earthquake' ? 'ice' : 'bone'
          } else if (hoveredItem.sample) {
            const sample=hoveredItem.sample
            anchor.title = sample.sites+' REPORTING '+(sample.sites===1?'SITE':'SITES')
            anchor.meta = sample.pressure+' PRESSURE · '+sample.hours.toFixed(1)+' SITE H'
            anchor.tone = 'ice'
          } else if (hoveredItem.pick) {
            const p = hoveredItem.pick
            const amplitude = formatAmplitude(p.peak_phys, p.unit)
            anchor.title = `${p.site} · ${p.phase.toUpperCase()}`
            anchor.meta = `${fmtSignedSec(p.resid_s)} s RESID · ${amplitude.value} ${amplitude.unit}`
            anchor.tone = event?.verdict === 'unresolved' ? 'bone' : p.phase === 'direct' ? 'signal' : 'ice'
          } else if (hoveredItem.quietCrossKm !== undefined) {
            anchor.title = `${hoveredItem.site} · QUIET IN CARPET`
            anchor.meta = `${Math.abs(hoveredItem.quietCrossKm).toFixed(1)} km CROSS-TRACK · NO TRIGGER`
            anchor.tone = 'bone'
          } else {
            anchor.title = `${hoveredItem.site} · ${hoveredItem.kind.toUpperCase()}`
            anchor.meta = 'ONLINE SENSOR'
            anchor.tone = 'bone'
          }
        }
      } else {
        anchor.visible = false
      }
    }
  }, FRAME.scene)

  void hoveredSite

  return <points geometry={geometry} material={material} renderOrder={7} frustumCulled={false} />
}
