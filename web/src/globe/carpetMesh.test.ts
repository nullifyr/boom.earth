import { aircraftVertices } from './gl/geometry'
import { describe, expect, it } from 'vitest'
import { buildSyntheticMachCarpet, getDemoStore } from '@/data/demoFixture'
import { EARTH_RADIUS_KM } from '@/lib/geo'
import {
  buildCarpetMeshData,
  buildHypotheticalTrackPoints,
  buildSecondaryCarpetEdges,
  CARPET_LIFT,
  createAircraftScratch,
  createWavefrontPool,
  extractWavefrontIsochrone,
  extractWavefrontIsochroneInto,
  FAN_LIFT,
  interpolateTrackAt,
  interpolateTrackAtInto,
} from './carpetMesh'

describe('Sonic boom hyperbolic carpet geometry & Mach cone extraction', () => {
  it('builds indexed spherical surface mesh with valid attributes matching carpet_grid', () => {
    const { carpet_grid } = buildSyntheticMachCarpet({
      anchorLat: 32.168,
      anchorLon: -110.562,
      headingDeg: 192.4,
      mach: 1.42,
      altKm: 11.4,
      vGndKms: 0.426,
      halfWidthKm: 34,
      secondaryHalfWidthKm: 64,
      nS: 21,
      nY: 11,
    })

    const mesh = buildCarpetMeshData(carpet_grid)
    expect(mesh.nS).toBe(21)
    expect(mesh.nY).toBe(11)
    expect(mesh.positions.length).toBe(21 * 11 * 3)
    expect(mesh.index.length).toBe(20 * 10 * 6)
    expect(mesh.tMax).toBeGreaterThan(mesh.tMin)

    // Verify all vertices sit on the lifted unit sphere and have valid aSide / aU ranges
    for (let i = 0; i < 21 * 11; i++) {
      const x = mesh.positions[i * 3]
      const y = mesh.positions[i * 3 + 1]
      const z = mesh.positions[i * 3 + 2]
      const r = Math.hypot(x, y, z)
      expect(Math.abs(r - CARPET_LIFT)).toBeLessThan(1e-5)
      expect(mesh.side[i]).toBeGreaterThanOrEqual(-1)
      expect(mesh.side[i]).toBeLessThanOrEqual(1)
      expect(mesh.u[i]).toBeGreaterThanOrEqual(0)
      expect(mesh.u[i]).toBeLessThanOrEqual(1)
    }
  })

  it('extracts a curved hyperbolic Mach wavefront where outer wings lag behind the centerline', () => {
    // Heading due North (0 deg) so larger latitude = further forward along track!
    const { carpet_grid } = buildSyntheticMachCarpet({
      anchorLat: 32.0,
      anchorLon: -110.5,
      headingDeg: 0,
      mach: 1.5,
      altKm: 11.0,
      vGndKms: 0.45,
      cEffKms: 0.32,
      halfWidthKm: 36,
      secondaryHalfWidthKm: 60,
      sMinKm: -80,
      sMaxKm: 80,
      nS: 33,
      nY: 19,
    })

    // Mid-sweep instant: centerline and both wings should intersect the grid
    const wf = extractWavefrontIsochrone(carpet_grid, 60)
    expect(wf.length).toBe(19)

    const leftWing = wf[0]
    const center = wf[9]
    const rightWing = wf[18]

    // True hyperbolic Mach cone: at fixed arrival time t, the ground shockfront at y = ±36 km
    // trails SOUTH (lower latitude) behind the centerline y = 0!
    expect(center.lat).toBeGreaterThan(leftWing.lat + 0.15)
    expect(center.lat).toBeGreaterThan(rightWing.lat + 0.15)
    // Symmetry between left and right lateral wings
    expect(Math.abs(leftWing.lat - rightWing.lat)).toBeLessThan(0.01)
  })

  it('interpolates supersonic aircraft track pose cleanly with orthonormal forward/up vectors', () => {
    const demo = getDemoStore()
    const flagship = demo.bundlesByRelPath['v1/days/region=tucson/2026-11-05-g000001.json'].events[0]
    const pose = interpolateTrackAt(flagship.track_pts, 0)
    expect(pose).not.toBeNull()
    expect(pose!.inRange).toBe(true)
    expect(pose!.altKm).toBeCloseTo(flagship.alt_km, 2)
    // Forward direction must be tangent to sphere (orthogonal to radial up)
    expect(Math.abs(pose!.forward.dot(pose!.up))).toBeLessThan(1e-5)
    expect(pose!.forward.length()).toBeCloseTo(1, 5)
    expect(pose!.up.length()).toBeCloseTo(1, 5)
  })

  it('extrapolates a late track pose through the valid +35 s margin', () => {
    const demo = getDemoStore()
    const flagship = demo.bundlesByRelPath['v1/days/region=tucson/2026-11-05-g000001.json'].events[0]
    const last = flagship.track_pts.at(-1)!
    const pose = interpolateTrackAt(flagship.track_pts, last.t_rel_s + 35)
    expect(pose).not.toBeNull()
    expect(pose!.inRange).toBe(true)
    expect(pose!.world.distanceTo(interpolateTrackAt(flagship.track_pts, last.t_rel_s)!.world)).toBeGreaterThan(1e-5)
    expect(pose!.forward.length()).toBeCloseTo(1, 5)
    expect(Math.abs(pose!.forward.dot(pose!.up))).toBeLessThan(1e-5)
  })

  it('keeps unresolved track geometry elevated and independent of carpet geometry', () => {
    const points = buildHypotheticalTrackPoints([
      { t_rel_s: -4, lat: 32, lon: -110, alt_km: 0 },
      { t_rel_s: 8, lat: 33, lon: -109, alt_km: 12 },
    ])

    expect(points).toHaveLength(2)
    expect(points[0].length()).toBeGreaterThan(1)
    expect(points[1].length()).toBeGreaterThan(points[0].length())
  })

  it('builds valid faceted delta-wing geometry with finite normals and part tags', () => {
    const vertices = aircraftVertices()
    expect(vertices.length % 21).toBe(0)
    expect(vertices.length / 7).toBeGreaterThanOrEqual(24)
    expect(vertices.every(Number.isFinite)).toBe(true)
    for (let i = 0; i < vertices.length; i += 7) {
      expect(Math.hypot(vertices[i+3], vertices[i+4], vertices[i+5])).toBeCloseTo(1)
      expect([0, 1, 2]).toContain(vertices[i+6])
    }
  })

  it('zero-allocation *Into helpers match allocating helpers and reuse buffers cleanly', () => {
    const demo = getDemoStore()
    const flagship = demo.bundlesByRelPath['v1/days/region=tucson/2026-11-05-g000001.json'].events[0]

    // Wavefront isochrone scratch pool
    const pool = createWavefrontPool(flagship.carpet_grid.y_km.length)
    const refWf = extractWavefrontIsochrone(flagship.carpet_grid, 45)
    const n = extractWavefrontIsochroneInto(flagship.carpet_grid, 45, pool)
    expect(n).toBe(refWf.length)
    expect(n).toBeGreaterThan(2)
    for (let i = 0; i < n; i++) {
      expect(pool[i].lat).toBeCloseTo(refWf[i].lat, 6)
      expect(pool[i].lon).toBeCloseTo(refWf[i].lon, 6)
      expect(pool[i].world.distanceTo(refWf[i].world)).toBeLessThan(1e-7)
    }

    // Track interpolation scratch target
    const scratch = createAircraftScratch()
    const refPose = interpolateTrackAt(flagship.track_pts, 12.5)!
    const ok = interpolateTrackAtInto(flagship.track_pts, 12.5, scratch)
    expect(ok).toBe(true)
    expect(scratch.lat).toBeCloseTo(refPose.lat, 6)
    expect(scratch.lon).toBeCloseTo(refPose.lon, 6)
    expect(scratch.world.distanceTo(refPose.world)).toBeLessThan(1e-7)
    expect(scratch.forward.distanceTo(refPose.forward)).toBeLessThan(1e-7)
  })

  it('builds outer secondary ducting corridor edges at ±secondary_half_width_km', () => {
    const { carpet_grid } = buildSyntheticMachCarpet({
      anchorLat: 32.0,
      anchorLon: -110.5,
      headingDeg: 180,
      mach: 1.4,
      altKm: 11.2,
      vGndKms: 0.42,
      halfWidthKm: 32,
      secondaryHalfWidthKm: 64,
      nS: 15,
      nY: 9,
    })

    const sec = buildSecondaryCarpetEdges(carpet_grid)
    expect(sec.left.length).toBe(15)
    expect(sec.right.length).toBe(15)

    // Left and right edges sit at FAN_LIFT radius and separated by ~2 * secondary_half_width_km (128 km)
    const chordKm = sec.left[7].distanceTo(sec.right[7]) * EARTH_RADIUS_KM
    expect(sec.left[7].length()).toBeCloseTo(FAN_LIFT, 5)
    expect(chordKm).toBeGreaterThan(120)
    expect(chordKm).toBeLessThan(136)

    // When secondary_half_width_km <= half_width_km, returns empty cleanly
    const narrow = buildSecondaryCarpetEdges({ ...carpet_grid, secondary_half_width_km: 32 })
    expect(narrow.left.length).toBe(0)
    expect(narrow.right.length).toBe(0)
  })
})
