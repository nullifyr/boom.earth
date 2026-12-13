/**
 * Procedural WebGL2 geometry builders:
 *  - High-density UV sphere (matching equirectangular +X=0E, +Y=North, -Z=+90E)
 *  - Sculpted chined supersonic delta aircraft (~54 tris with sleek dorsal spine, blended intakes,
 *    swept canards/wings, canted twin tails, dark canopy, and glowing twin afterburners)
 *  - Curved hyperbolic carpet ribbon mesh
 *  - Analytic-normal 3D Mach shock cone mesh (for glassy Schlieren Fresnel luminescence!)
 *  - Instanced hairline quad buffer (vector coastlines, uncertainty fans, hypothetical tracks, needles)
 */
import { buildCarpetMeshData } from '../carpetMesh'
import type { CarpetGrid } from '@/data/types'
import { projectDashes } from '../hairline'
import { cross, type Mat4, latLonToWorld, normalize, type Vec3 } from './math'

export interface MeshVAO {
  vao: WebGLVertexArrayObject
  count: number
  indexed: boolean
  dispose(): void
}

/** Build unit sphere matching equirectangular UVs (u=0.5 at lon 0, v=0 at north pole). */
export function createSphereVAO(gl: WebGL2RenderingContext, segLon = 128, segLat = 64): MeshVAO {
  if (!Number.isInteger(segLon) || segLon < 3 || !Number.isInteger(segLat) || segLat < 2) {
    throw new RangeError('Sphere resolution must be at least 3x2')
  }
  const verts: number[] = []
  const indices: number[] = []

  for (let iy = 0; iy <= segLat; iy++) {
    const v = iy / segLat // 0 = north pole (+Y), 1 = south pole (-Y)
    const lat = (0.5 - v) * Math.PI
    const cl = Math.cos(lat), sl = Math.sin(lat)
    for (let ix = 0; ix <= segLon; ix++) {
      const u = ix / segLon // 0 = -180°, 0.5 = 0°, 1 = +180°
      const lon = (u - 0.5) * Math.PI * 2
      const x = cl * Math.cos(lon)
      const y = sl
      const z = -cl * Math.sin(lon)
      verts.push(x, y, z, u, v)
    }
  }

  const stride = segLon + 1
  for (let iy = 0; iy < segLat; iy++) {
    for (let ix = 0; ix < segLon; ix++) {
      const a = iy * stride + ix
      const b = a + 1
      const c = (iy + 1) * stride + ix
      const d = c + 1
      // Counter-clockwise when viewed from outside (+N outward)
      indices.push(a, c, b, b, c, d)
    }
  }

  const vao = gl.createVertexArray()!
  gl.bindVertexArray(vao)
  const vbo = gl.createBuffer()!
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12)

  const ibo = gl.createBuffer()!
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(indices), gl.STATIC_DRAW)
  gl.bindVertexArray(null)

  return {
    vao,
    count: indices.length,
    indexed: true,
    dispose: () => {
      gl.deleteBuffer(vbo)
      gl.deleteBuffer(ibo)
      gl.deleteVertexArray(vao)
    },
  }
}

/**
 * Sculpted supersonic chined fuselage + cranked-arrow delta wing + canted twin vertical tails.
 * Local space: +Z nose forward, +Y dorsal up, +X starboard right; total length ~1.2 units.
 * aPart: 0 = fuselage/wing titanium-bone, 1 = signal-orange exhaust/shock-tip accent, 2 = dark glass canopy/vents.
 */
export function aircraftVertices() {
  const data: number[] = [] // [px,py,pz, nx,ny,nz, part]

  const tri = (a: Vec3, b: Vec3, c: Vec3, part: number) => {
    const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const ac: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const n = normalize(cross(ab, ac, [0, 0, 0]))
    for (const p of [a, b, c]) data.push(p[0], p[1], p[2], n[0], n[1], n[2], part)
  }

  // Symmetrical pair helper (port side mirrors X and flips winding)
  const sym = (a: Vec3, b: Vec3, c: Vec3, part: number) => {
    tri(a, b, c, part)
    tri([-a[0], a[1], a[2]], [-c[0], c[1], c[2]], [-b[0], b[1], b[2]], part)
  }

  const nose: Vec3     = [0.0,  0.00,  0.66]
  const radomeR: Vec3  = [0.045, 0.00, 0.48]
  const radomeTop: Vec3 = [0.0, 0.032, 0.48]
  const chineFwd: Vec3 = [0.11, 0.005, 0.24]
  const canopyF: Vec3  = [0.0,  0.088, 0.26]
  const canopyM: Vec3  = [0.042, 0.056, 0.14]
  const canopyA: Vec3  = [0.0,  0.082, 0.02]
  const spineM: Vec3   = [0.0,  0.068, -0.22]
  const spineT: Vec3   = [0.0,  0.045, -0.48]
  const chineMid: Vec3 = [0.15, 0.010, -0.05]
  const wingIn: Vec3   = [0.14, 0.002, -0.34]
  const wingBreak: Vec3 = [0.34, -0.008, -0.14]
  const wingTipF: Vec3 = [0.54, -0.018, -0.31]
  const wingTipA: Vec3 = [0.50, -0.018, -0.40]
  const tailRoot: Vec3 = [0.11, 0.015, -0.46]
  const tailOut: Vec3  = [0.22, -0.010, -0.50]
  const finF: Vec3     = [0.09, 0.025, -0.18]
  const finA: Vec3     = [0.095, 0.022, -0.45]
  const finTipF: Vec3  = [0.18, 0.185, -0.38]
  const finTipA: Vec3  = [0.19, 0.175, -0.48]
  const bellyF: Vec3   = [0.0, -0.030, 0.24]
  const bellyA: Vec3   = [0.0, -0.028, -0.44]

  // Sleek chined nose cone + subtle glowing pitot/bow apex
  sym(nose, radomeTop, radomeR, 0)
  sym(nose, radomeR, bellyF, 0)

  // Forward fuselage + dark tinted cockpit canopy
  sym(radomeTop, canopyF, chineFwd, 0)
  sym(radomeTop, chineFwd, radomeR, 0)
  sym(canopyF, canopyM, chineFwd, 2)
  sym(canopyF, canopyA, canopyM, 2)
  sym(canopyA, spineM, canopyM, 0)
  sym(canopyM, spineM, chineMid, 0)
  sym(canopyM, chineMid, chineFwd, 0)

  // Dorsal aft spine & engine fairings
  sym(spineM, spineT, tailRoot, 0)
  sym(spineM, tailRoot, chineMid, 0)
  sym(chineMid, tailRoot, wingIn, 0)

  // Cranked-arrow delta wing planform (top + subtle underside)
  sym(chineFwd, chineMid, wingBreak, 0)
  sym(chineMid, wingIn, wingBreak, 0)
  sym(wingBreak, wingIn, wingTipA, 0)
  sym(wingBreak, wingTipA, wingTipF, 0)

  // Horizontal stabilators
  sym(wingIn, tailRoot, tailOut, 0)

  // Canted twin stealth vertical tails (dark titanium accent)
  sym(finF, finA, finTipF, 2)
  sym(finA, finTipA, finTipF, 2)

  // Clean closed belly
  sym(bellyF, chineFwd, bellyA, 0)
  sym(chineFwd, chineMid, bellyA, 0)
  sym(chineMid, tailRoot, bellyA, 0)

  // Twin afterburner exhaust glow (part 1 -> HDR signal orange!)
  const nozC: Vec3 = [0.055, 0.012, -0.485]
  const nozL: Vec3 = [0.020, 0.002, -0.485]
  const nozR: Vec3 = [0.090, 0.002, -0.485]
  const nozT: Vec3 = [0.055, 0.036, -0.485]
  const nozB: Vec3 = [0.055, -0.012, -0.485]
  sym(nozC, nozT, nozR, 1)
  sym(nozC, nozR, nozB, 1)
  sym(nozC, nozB, nozL, 1)
  sym(nozC, nozL, nozT, 1)

  return new Float32Array(data)
}

export function createSculptedAircraftVAO(gl: WebGL2RenderingContext): MeshVAO {
  const data = aircraftVertices()
  const vao = gl.createVertexArray()!
  gl.bindVertexArray(vao)
  const vbo = gl.createBuffer()!
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0)
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 12)
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 28, 24)
  gl.bindVertexArray(null)

  return {
    vao,
    count: data.length / 7,
    indexed: false,
    dispose: () => {
      gl.deleteBuffer(vbo)
      gl.deleteVertexArray(vao)
    },
  }
}

export function createCarpetVAO(gl: WebGL2RenderingContext, grid: CarpetGrid): MeshVAO {
  const { positions, along, side, u, index: indices } = buildCarpetMeshData(grid)
  const verts = new Float32Array(along.length * 6)
  for (let i = 0; i < along.length; i++) {
    const o = i * 6
    verts[o] = positions[3*i]
    verts[o+1] = positions[3*i+1]
    verts[o+2] = positions[3*i+2]
    verts[o+3] = along[i]
    verts[o+4] = side[i]
    verts[o+5] = u[i]
  }

  const vao = gl.createVertexArray()!
  gl.bindVertexArray(vao)
  const vbo = gl.createBuffer()!
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0)
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 24, 12)
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 24, 16)
  gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 24, 20)
  const ibo = gl.createBuffer()!
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
  gl.bindVertexArray(null)

  return {
    vao,
    count: indices.length,
    indexed: true,
    dispose: () => {
      gl.deleteBuffer(vbo); gl.deleteBuffer(ibo); gl.deleteVertexArray(vao)
    },
  }
}

/**
 * Dynamic 3D Schlieren Mach shock cone mesh with per-vertex analytic surface normals!
 * Vertex layout: [px,py,pz, nx,ny,nz, v(0 apex -> 1 ground), s(-1..+1 lateral)]
 */
export class DynamicShockCone {
  readonly vao: WebGLVertexArrayObject
  private readonly vbo: WebGLBuffer
  private readonly ibo: WebGLBuffer
  private readonly verts: Float32Array
  readonly maxCols: number
  indexCount = 0

  constructor(private readonly gl: WebGL2RenderingContext, maxCols = 65) {
    this.maxCols = maxCols
    this.verts = new Float32Array(maxCols * 2 * 8)
    const indices: number[] = []
    for (let i = 0; i < maxCols - 1; i++) {
      const t0 = i * 2, b0 = t0 + 1, t1 = (i + 1) * 2, b1 = t1 + 1
      indices.push(t0, b0, b1, t0, b1, t1)
    }

    this.vao = gl.createVertexArray()!
    gl.bindVertexArray(this.vao)
    this.vbo = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.bufferData(gl.ARRAY_BUFFER, this.verts.byteLength, gl.DYNAMIC_DRAW)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0)
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12)
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 32, 24)
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 32, 28)

    this.ibo = gl.createBuffer()!
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW)
    gl.bindVertexArray(null)
  }

  /** Update apex + curved ground footprint points and compute smooth analytic surface normals. */
  update(apex: readonly number[], footPts: readonly { world: { readonly [index: number]: number }; side: number }[], count: number) {
    const n = Math.min(count, this.maxCols)
    if (n < 2) {
      this.indexCount = 0
      return
    }
    const v = this.verts
    const ray: Vec3 = [0, 0, 0]
    const tan: Vec3 = [0, 0, 0]
    const nrm: Vec3 = [0, 0, 0]

    for (let i = 0; i < n; i++) {
      const fp = footPts[i]
      const prev = footPts[Math.max(0, i - 1)].world
      const next = footPts[Math.min(n - 1, i + 1)].world

      // Ray from apex down to ground foot + tangent along hyperbolic wavefront -> normal!
      ray[0] = fp.world[0] - apex[0]
      ray[1] = fp.world[1] - apex[1]
      ray[2] = fp.world[2] - apex[2]
      tan[0] = next[0] - prev[0]
      tan[1] = next[1] - prev[1]
      tan[2] = next[2] - prev[2]
      cross(ray, tan, nrm)
      normalize(nrm)

      // Top vertex (apex, v=0)
      const t = i * 16
      v[t] = apex[0]; v[t + 1] = apex[1]; v[t + 2] = apex[2]
      v[t + 3] = nrm[0]; v[t + 4] = nrm[1]; v[t + 5] = nrm[2]
      v[t + 6] = 0
      v[t + 7] = fp.side

      // Bottom vertex (ground intersection, v=1)
      const b = t + 8
      v[b] = fp.world[0]; v[b + 1] = fp.world[1]; v[b + 2] = fp.world[2]
      v[b + 3] = nrm[0]; v[b + 4] = nrm[1]; v[b + 5] = nrm[2]
      v[b + 6] = 1
      v[b + 7] = fp.side
    }

    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.vbo)
    this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, v.subarray(0, n * 16))
    this.indexCount = (n - 1) * 6
  }

  dispose() {
    this.gl.deleteBuffer(this.vbo)
    this.gl.deleteBuffer(this.ibo)
    this.gl.deleteVertexArray(this.vao)
  }
}

/** Instanced screen-space hairline segments: [start(3), end(3), alpha(2), phase(1)] per instance. */
export class InstancedHairlines {
  readonly vao: WebGLVertexArrayObject
  readonly capacity: number
  private readonly quadVbo: WebGLBuffer
  private readonly instVbo: WebGLBuffer
  private readonly ibo: WebGLBuffer
  instanceCount = 0

  constructor(private readonly gl: WebGL2RenderingContext, capacity: number, dynamic = false) {
    this.capacity = Math.max(1, Math.floor(capacity))
    this.vao = gl.createVertexArray()!
    gl.bindVertexArray(this.vao)

    this.quadVbo = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 1, 1, 0, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0)

    this.ibo = gl.createBuffer()!
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW)

    this.instVbo = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instVbo)
    gl.bufferData(gl.ARRAY_BUFFER, this.capacity * 36, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW)

    // aStart (loc 1), aEnd (loc 2), aAlpha (loc 3), aPhase (loc 4)
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 36, 0); gl.vertexAttribDivisor(1, 1)
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 36, 12); gl.vertexAttribDivisor(2, 1)
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 36, 24); gl.vertexAttribDivisor(3, 1)
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 36, 32); gl.vertexAttribDivisor(4, 1)
    gl.bindVertexArray(null)
  }

  private segments?: Float32Array

  project(vp: Mat4, width: number, height: number, cycle: number) {
    if (!this.segments) return
    projectDashes(this.segments, vp, width, height, cycle)
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.instVbo)
    this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.segments)
  }

  /** Upload pre-packed 9-float-per-segment array `[sx,sy,sz, ex,ey,ez, a0,a1, phase]`. */
  upload(data: Float32Array, count: number) {
    this.instanceCount = Math.min(this.capacity, Math.max(0, Math.floor(count)))
    if (this.instanceCount <= 0) return
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.instVbo)
    this.segments = data.subarray(0, this.instanceCount * 9)
    this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.segments)
  }

  dispose() {
    this.gl.deleteBuffer(this.quadVbo)
    this.gl.deleteBuffer(this.instVbo)
    this.gl.deleteBuffer(this.ibo)
    this.gl.deleteVertexArray(this.vao)
  }
}

/** Decode delta-SOA coast.bin into instanced hairline segments lifted just off the unit sphere. */
export function buildCoastlineSegments(buf: ArrayBuffer, lift = 1.00028): { data: Float32Array; count: number } {
  const view = new DataView(buf)
  const nArcs = view.getUint32(0, true)
  const nVerts = view.getUint32(4, true)
  let off = 8
  const lengths = new Uint16Array(buf, off, nArcs)
  off += nArcs * 2
  const dlons = new Int16Array(buf, off, nVerts)
  off += nVerts * 2
  const dlats = new Int16Array(buf, off, nVerts)

  const maxSegs = Math.max(0, nVerts - nArcs)
  const out = new Float32Array(maxSegs * 9)
  let vi = 0, seg = 0
  const p0: Vec3 = [0, 0, 0], p1: Vec3 = [0, 0, 0]

  for (let a = 0; a < nArcs; a++) {
    const len = lengths[a]
    let qx = 0, qy = 0
    for (let k = 0; k < len; k++, vi++) {
      qx = ((qx + dlons[vi] + 32768) & 0xFFFF) - 32768
      qy = ((qy + dlats[vi] + 32768) & 0xFFFF) - 32768
      const lon = (qx / 32767) * 180
      const lat = (qy / 32767) * 90
      if (k === 0) {
        latLonToWorld(lat, lon, lift, p0)
      } else {
        latLonToWorld(lat, lon, lift, p1)
        // Skip dateline wrap glitches if segment jumps > 0.25 radii
        const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2]
        if (dx * dx + dy * dy + dz * dz < 0.06) {
          const o = seg * 9
          out[o] = p0[0]; out[o + 1] = p0[1]; out[o + 2] = p0[2]
          out[o + 3] = p1[0]; out[o + 4] = p1[1]; out[o + 5] = p1[2]
          out[o + 6] = 1; out[o + 7] = 1; out[o + 8] = 0
          seg++
        }
        p0[0] = p1[0]; p0[1] = p1[1]; p0[2] = p1[2]
      }
    }
  }
  return { data: out, count: seg }
}
