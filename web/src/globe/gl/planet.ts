import { useApp, type CameraIntent } from '@/state/store'
import { detailPlan, MAX_DETAIL_SCALE, type TilePlan } from '../detailTiles'
import { ATMO_FRAG, ATMO_VERT } from '../shaders/atmosphere'
import { HAIRLINE_FRAG, HAIRLINE_VERT } from '../shaders/boom'
import { CLOUDS_FRAG, CLOUDS_VERT } from '../shaders/clouds'
import { EARTH_FRAG, EARTH_VERT } from '../shaders/earth'
import { buildStarVAO, STARS_FRAG, STARS_VERT, type StarBuffer } from '../shaders/stars'
import { bindTex, createPlaceholderTexture, createProgram, loadImageTexture, type GLDevice, type TextureOpts } from './context'
import type { RenderFrame } from './frame'
import { buildCoastlineSegments, createSphereVAO, InstancedHairlines } from './geometry'
import { RegionalTerrainLoader } from './imagery'
import { DEG, EARTH_RADIUS_KM, gmst, lerp, mat4RotY, smoothstep, type Vec3 } from './math'

export function createPlanet(dev: GLDevice, invalidate: () => void) {
  const { gl } = dev
  const regional = new RegionalTerrainLoader(dev, invalidate)
  const skyRotMat = new Float32Array(16)
  const controller = new AbortController()
  const { signal } = controller
  const pStars = createProgram(gl, STARS_VERT, STARS_FRAG)
  const pEarth = createProgram(gl, EARTH_VERT, EARTH_FRAG)
  const pClouds = createProgram(gl, CLOUDS_VERT, CLOUDS_FRAG)
  const pAtmo = createProgram(gl, ATMO_VERT, ATMO_FRAG)
  const pHairline = createProgram(gl, HAIRLINE_VERT, HAIRLINE_FRAG)
  const sphere = createSphereVAO(gl, 256, 128)
  const atmoSphere = createSphereVAO(gl, 128, 64)
  let texDay = createPlaceholderTexture(gl, 12, 16, 24, 255)
  let texNight = createPlaceholderTexture(gl, 0, 0, 0, 255)
  let texData = createPlaceholderTexture(gl, 0, 200, 0, 255)
  let texClouds = createPlaceholderTexture(gl, 0, 0, 0, 255)
  let starsBuf: StarBuffer | null = null
  let coastLines: InstancedHairlines | null = null

  let ready = false
  const repeat = { wrapS: gl.REPEAT }
  async function load(name: string, old: WebGLTexture, replace: (tex: WebGLTexture) => void, opts: TextureOpts) {
    try {
      const { tex } = await loadImageTexture(dev, '/textures/' + name, { ...repeat, ...opts }, signal)
      if (signal.aborted) {
        gl.deleteTexture(tex)
        return
      }
      gl.deleteTexture(old)
      replace(tex)
      invalidate()
    } catch {
      // Keep the previous level if a refinement is unavailable.
    }
  }
  void load('day-1k.avif', texDay, tex => { texDay = tex }, { srgb: true }).then(() => {
    if (signal.aborted) return
    ready = true
    invalidate()
    return load('day-4k.avif', texDay, tex => {
      texDay = tex
      useApp.getState().setDayMapSharp(true)
    }, { srgb: true })
  })
  void load('night-4k.avif', texNight, tex => { texNight = tex }, { srgb: true })
  void load('data-2k.webp', texData, tex => { texData = tex }, {})
  void load('clouds-2k.avif', texClouds, tex => { texClouds = tex }, { singleChannel: true })

  async function vectors(name: string, install: (data: ArrayBuffer) => void) {
    try {
      const compressed = name === 'coast' && typeof DecompressionStream !== 'undefined'
      const res = await fetch('/data/' + name + (compressed ? '.bin.gz' : '.bin'), { signal })
      if (!res.ok) return
      let data = await res.arrayBuffer()
      // Fetch may already have decoded a gzip Content-Encoding from a static host.
      if (compressed && new DataView(data).getUint16(0) === 0x1f8b) {
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))
        data = await new Response(stream).arrayBuffer()
      }
      if (!signal.aborted) {
        install(data)
        invalidate()
      }
    } catch {
      // Neither layer is required for replay.
    }
  }
  void vectors('stars', buf => { starsBuf = buildStarVAO(gl, buf) })
  void vectors('coast', buf => {
    const segs = buildCoastlineSegments(buf)
    coastLines = new InstancedHairlines(gl, segs.count, false)
    coastLines.upload(segs.data, segs.count)
  })

  // Keep the current patch while a zoom crosses intermediate grid levels.
  // The shader clips it to its own bounds even during a long pan.
  let active: TilePlan | null = null
  let wanted: TilePlan | null = null
  let timer = 0
  function selectPatch(plan: TilePlan | null) {
    if (wanted?.key !== plan?.key) {
      wanted = plan
      clearTimeout(timer)
      if (!plan) active = null
      else timer = window.setTimeout(() => {
        active = plan
        invalidate()
      }, 140)
    }
    return regional.request(active)
  }

  function draw(frame: RenderFrame, cam: { lat: number; lon: number; altKm: number; manual?: boolean },
    simMs: number, mobile: boolean, intent: CameraIntent) {
    const { vp: vpMat, view: viewMat, proj: projMat, eye, sun: sunDir, dpr, width: cw, height: ch } = frame
    const timeS = frame.reduced ? 0 : frame.now / 1000
    const cloudOffset = (timeS * .00022) % 1
    const cloudFade = smoothstep(.29, .69, cam.altKm / EARTH_RADIUS_KM)
    const scale = 2 * cam.altKm * Math.tan(frame.fov * DEG / 2) * dpr / ch
    // Fetch one footprint throughout a scripted fly-in. Otherwise every
    // intermediate zoom cancels the previous mosaic before it can appear.
    const plan = !cam.manual && intent.kind === 'event'
      ? detailPlan(intent.lat, intent.lon, MAX_DETAIL_SCALE, mobile)
      : cam.altKm < 1950 ? detailPlan(cam.lat, cam.lon, Math.min(scale, MAX_DETAIL_SCALE), mobile) : null
    const patch = selectPatch(plan)
    const detailFade = 1 - smoothstep(1100, 2000, cam.altKm)
    // 1. Inertial Hipparcos Starfield (from 6 KB stars.bin!)
    if (starsBuf) {
      gl.disable(gl.DEPTH_TEST)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
      pStars.use()
      mat4RotY(-gmst(simMs), skyRotMat)
      gl.uniformMatrix4fv(pStars.u.uViewProj, false, vpMat)
      gl.uniformMatrix4fv(pStars.u.uSkyRot, false, skyRotMat)
      gl.uniform3fv(pStars.u.uCamPos, eye)
      gl.uniform1f(pStars.u.uPx, dpr)
      gl.uniform1f(pStars.u.uReveal, 1.0)
      gl.bindVertexArray(starsBuf.vao)
      gl.drawArrays(gl.POINTS, 0, starsBuf.count)
    }

    // 2. Outer Analytic Rayleigh + Mie + Ozone Atmosphere Rim (back faces of 1.030 R shell)
    {
      gl.disable(gl.DEPTH_TEST)
      gl.enable(gl.CULL_FACE)
      gl.cullFace(gl.FRONT) // render interior/back faces of outer atmosphere shell
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE)
      pAtmo.use()
      gl.uniformMatrix4fv(pAtmo.u.uViewProj, false, vpMat)
      gl.uniform1f(pAtmo.u.uScale, 1.030)
      gl.uniform3fv(pAtmo.u.uCamPos, eye)
      gl.uniform3fv(pAtmo.u.uSunDir, sunDir)
      gl.uniform1f(pAtmo.u.uIntensity, 2.75)
      gl.uniform1f(pAtmo.u.uReveal, 1.0)
      gl.bindVertexArray(atmoSphere.vao)
      gl.drawElements(gl.TRIANGLES, atmoSphere.count, gl.UNSIGNED_INT, 0)
    }

    // 3. Photoreal Earth Surface + 30m DEM Normal-Mapped Relief + Integrated Aerial Perspective
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(true)
    gl.enable(gl.CULL_FACE)
    gl.cullFace(gl.BACK)
    gl.disable(gl.BLEND)
    pEarth.use()
    gl.uniformMatrix4fv(pEarth.u.uViewProj, false, vpMat)
    gl.uniform3fv(pEarth.u.uCamPos, eye)
    gl.uniform3fv(pEarth.u.uSunDir, sunDir)
    gl.uniform1f(pEarth.u.uCloudOffset, cloudOffset)
    gl.uniform1f(pEarth.u.uCloudFade, cloudFade)
    gl.uniform1f(pEarth.u.uAtmoOn, 1)
    gl.uniform1f(pEarth.u.uDemOn, 1)
    gl.uniform1f(pEarth.u.uReveal, 1.0)
    bindTex(gl, 0, texDay, pEarth.u.uDay)
    bindTex(gl, 1, texNight, pEarth.u.uNight)
    bindTex(gl, 2, texData, pEarth.u.uData)
    bindTex(gl, 3, texClouds, pEarth.u.uClouds)
    bindTex(gl, 4, patch.colorTex, pEarth.u.uDetailColor)
    bindTex(gl, 5, patch.demTex, pEarth.u.uDetailDem)
    gl.uniform4fv(pEarth.u.uDetailBounds, patch.bounds)
    gl.uniform1f(pEarth.u.uDetailColorOn, patch.hasColor ? detailFade : 0)
    gl.uniform1f(pEarth.u.uDetailDemOn, patch.hasDem ? detailFade : 0)
    gl.uniform4fv(pEarth.u.uDemBounds, patch.demBounds)
    gl.bindVertexArray(sphere.vao)
    gl.drawElements(gl.TRIANGLES, sphere.count, gl.UNSIGNED_INT, 0)

    // 4. Living Procedural Micro-Detail Cloud Shell (1.0024 R ~ 15 km realistic altitude!)
    if (cloudFade > 0.005) {
      gl.depthMask(false)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      pClouds.use()
      gl.uniformMatrix4fv(pClouds.u.uViewProj, false, vpMat)
      gl.uniform1f(pClouds.u.uScale, 1.0024)
      gl.uniform3fv(pClouds.u.uCamPos, eye)
      gl.uniform3fv(pClouds.u.uSunDir, sunDir)
      gl.uniform1f(pClouds.u.uCloudOffset, cloudOffset)
      gl.uniform1f(pClouds.u.uCloudFade, cloudFade)
      gl.uniform1f(pClouds.u.uTime, timeS)
      gl.uniform1f(pClouds.u.uOpacity, 1.0)
      bindTex(gl, 0, texClouds, pClouds.u.uClouds)
      gl.bindVertexArray(sphere.vao)
      gl.drawElements(gl.TRIANGLES, sphere.count, gl.UNSIGNED_INT, 0)
    }

    // Helper for screen-space instanced hairlines
    const drawHairlines = (
      lines: InstancedHairlines,
      color: Vec3,
      width: number,
      opacity: number,
      dashLen = 0,
      dashGap = 0,
      nightBoost = 0,
    ) => {
      if (lines.instanceCount <= 0 || opacity <= 0.003) return
      gl.disable(gl.CULL_FACE)
      gl.depthMask(false)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      if (dashLen > 0) lines.project(vpMat, cw / dpr, ch / dpr, dashLen + dashGap)
      pHairline.use()
      gl.uniformMatrix4fv(pHairline.u.uView, false, viewMat)
      gl.uniformMatrix4fv(pHairline.u.uProj, false, projMat)
      gl.uniform2f(pHairline.u.uResolution, cw, ch)
      gl.uniform1f(pHairline.u.uWidth, width)
      gl.uniform1f(pHairline.u.uPx, dpr)
      gl.uniform3fv(pHairline.u.uCamPos, eye)
      gl.uniform3fv(pHairline.u.uSunDir, sunDir)
      gl.uniform1f(pHairline.u.uNightBoost, nightBoost)
      gl.uniform3fv(pHairline.u.uColor, color)
      gl.uniform1f(pHairline.u.uOpacity, opacity)
      gl.uniform1f(pHairline.u.uDashLength, dashLen)
      gl.uniform1f(pHairline.u.uDashGap, dashGap)
      gl.bindVertexArray(lines.vao)
      gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, lines.instanceCount)
    }

    // 5. Crisp Vector Coastlines (yields gracefully to real 30m DEM island shorelines when loaded!)
    if (coastLines) {
      const baseAlpha = lerp(0.14, 0.035, smoothstep(550, 7000, cam.altKm))
      const coastFade = patch.hasDem ? 1 - detailFade : 1
      drawHairlines(coastLines, [0.84, 0.81, 0.74], 1.0, baseAlpha * coastFade, 0, 0, 1.4 * coastFade)
    }

    frame.drawLines = drawHairlines
    return ready
  }
  function dispose() {
    clearTimeout(timer)
    controller.abort()
    regional.dispose()
    for (const tex of [texDay, texNight, texData, texClouds]) gl.deleteTexture(tex)
    for (const item of [starsBuf, coastLines, sphere, atmoSphere, pStars, pEarth, pAtmo, pClouds, pHairline]) item?.dispose()
  }
  return { draw, dispose }
}
