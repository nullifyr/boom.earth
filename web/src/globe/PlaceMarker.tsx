/**
 * Focused-place crosshair reticle projected on the Earth's tangent plane (e.g. Tucson).
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { Matrix4, Mesh, PerspectiveCamera, PlaneGeometry, Vector3 } from 'three'
import { clamp, DEG, latLonToWorld } from '@/lib/geo'
import { fmtLat, fmtLon } from '@/lib/time'
import { useApp } from '@/state/store'
import { palette } from '@/ui/system/palette'
import { createReticleMaterial, lin } from './materials'
import { createAnchor, FRAME, useRuntime } from './runtime'

export const PLACE_ANCHOR_ID = 'place:focus'
const RING_PX = 14
const SIZE_PX = 160
const LIFT = 1.00045

export function PlaceMarker() {
  const rt = useRuntime()
  const place = useApp((s) => s.selectedPlace)
  const view = useApp((s) => s.view)
  const mesh = useRef<Mesh>(null)

  const geometry = useMemo(() => new PlaneGeometry(1, 1), [])
  const material = useMemo(
    () => createReticleMaterial(rt.uniforms.uPx, RING_PX, SIZE_PX, lin(palette.bone)),
    [rt],
  )

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  const frame = useMemo(() => {
    const d = latLonToWorld(place.lat, place.lon, 1)
    const east = new Vector3(d.z, 0, -d.x)
    if (east.lengthSq() < 1e-12) east.set(0, 0, -1)
    east.normalize()
    const north = new Vector3().crossVectors(d, east)
    const basis = new Matrix4().makeBasis(east, north, d)
    return { d, basis, pos: d.clone().multiplyScalar(LIFT) }
  }, [place.lat, place.lon])

  useEffect(() => {
    const a = createAnchor()
    rt.anchors.set(PLACE_ANCHOR_ID, a)
    return () => {
      if (rt.anchors.get(PLACE_ANCHOR_ID) === a) rt.anchors.delete(PLACE_ANCHOR_ID)
    }
  }, [rt])

  const tmp = useMemo(() => ({ v: new Vector3(), ndc: new Vector3() }), [])

  useFrame((state, dt) => {
    const m = mesh.current
    if (!m) return
    const cam = state.camera as PerspectiveCamera
    const show = view !== 'landing' && place.id !== 'all'

    const dist = tmp.v.copy(frame.pos).sub(cam.position).length()
    const worldPerPx = (2 * dist * Math.tan((cam.fov * DEG) / 2)) / Math.max(1, state.size.height)
    m.position.copy(frame.pos)
    m.quaternion.setFromRotationMatrix(frame.basis)
    m.scale.setScalar(SIZE_PX * worldPerPx)

    const facing = tmp.v.copy(cam.position).sub(frame.pos).normalize().dot(frame.d)
    const targetOp = show ? clamp((facing - 0.08) / 0.14, 0, 1) * 0.92 : 0
    material.uniforms.uOpacity.value += (targetOp - material.uniforms.uOpacity.value) * Math.min(1, dt / 0.18)

    const lock = rt.camera.flying ? 0.25 : 1
    material.uniforms.uLock.value = lock
    material.uniforms.uRing.value = RING_PX * (2 - lock)

    const anchor = rt.anchors.get(PLACE_ANCHOR_ID)
    if (anchor) {
      anchor.visible = show && facing > 0.14 && !rt.camera.flying
      if (anchor.visible) {
        tmp.ndc.copy(frame.pos).project(cam)
        anchor.x = (tmp.ndc.x * 0.5 + 0.5) * state.size.width
        anchor.y = (-tmp.ndc.y * 0.5 + 0.5) * state.size.height
        anchor.title = place.name.toUpperCase()
        anchor.meta = `${fmtLat(place.lat, 3)} ${fmtLon(place.lon, 3)}`
        anchor.tone = 'bone'
      }
    }
  }, FRAME.scene)

  return <mesh ref={mesh} geometry={geometry} material={material} renderOrder={5} frustumCulled={false} />
}
