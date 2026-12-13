/**
 * Inertial J2000 Hipparcos Starfield driven from 6.0 KB binary `stars.bin` (1,018 kept stars).
 * Replaces 46.4 KB ASCII starData.ts where 50.6% of stars were discarded at runtime.
 */
import { DEG } from '../gl/math'

export const STARS_VERT = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in float aSize;
layout(location = 2) in float aAlpha;
layout(location = 3) in vec3 aTint;

uniform mat4 uViewProj;
uniform mat4 uSkyRot;
uniform vec3 uCamPos;
uniform float uPx;
uniform float uReveal;

out float vAlpha;
out vec3 vTint;
out float vSize;

void main() {
  vec3 wp = (uSkyRot * vec4(aPos, 1.0)).xyz + uCamPos;
  gl_Position = uViewProj * vec4(wp, 1.0);
  float s = max(aSize * uPx, 1.0);
  vSize = s;
  vAlpha = aAlpha * uReveal * min(1.0, aSize * uPx * aSize * uPx);
  vTint = aTint;
  gl_PointSize = s + 1.5;
}
`

export const STARS_FRAG = `#version 300 es
precision highp float;
in float vAlpha;
in vec3 vTint;
in float vSize;
out vec4 fragColor;

void main() {
  float r = length(gl_PointCoord - 0.5) * (vSize + 1.5);
  // Crisp bright star core + subtle Airy halo
  float core = 1.0 - smoothstep(vSize * 0.35 - 0.4, vSize * 0.48 + 0.4, r);
  float halo = exp(-r * r / max(0.35, vSize * 0.65)) * 0.32;
  float a = vAlpha * max(core, halo);
  if (a < 0.003) discard;
  fragColor = vec4(vTint * (1.0 + 0.45 * core), a);
}
`

export interface StarBuffer {
  vao: WebGLVertexArrayObject
  count: number
  dispose(): void
}

/** Decode 6-byte-per-star `stars.bin` into a GPU VAO. */
export function buildStarVAO(gl: WebGL2RenderingContext, buf: ArrayBuffer, skyRadius = 90): StarBuffer {
  const n = Math.floor(buf.byteLength / 6)
  const dv = new DataView(buf)
  const verts = new Float32Array(n * 8) // [px,py,pz, size, alpha, r,g,b]

  for (let i = 0; i < n; i++) {
    const o = i * 6
    const ra = (dv.getUint16(o, true) / 65535) * 360 * DEG
    const dec = (dv.getInt16(o + 2, true) / 32767) * 90 * DEG
    const mag = (dv.getUint8(o + 4) / 255) * 6.5 - 1.5
    const bv = (dv.getUint8(o + 5) / 255) * 2.4 - 0.4

    const x = Math.cos(dec) * Math.cos(ra) * skyRadius
    const y = Math.sin(dec) * skyRadius
    const z = -Math.cos(dec) * Math.sin(ra) * skyRadius

    const size = mag < 0.5 ? 2.5 : mag < 1.5 ? 2.1 : mag < 2.5 ? 1.65 : mag < 3.5 ? 1.3 : 1.0
    const alpha = mag < 0.5 ? 0.92 : mag < 1.5 ? 0.74 : mag < 2.5 ? 0.55 : mag < 3.5 ? 0.38 : 0.24

    // Blackbody B-V color tint (linear HDR)
    let r = 0.92, g = 0.90, b = 0.86
    if (bv < 0.4) {
      const t = Math.min(1, (0.4 - bv) / 0.7) * 0.65
      r = r * (1 - t) + 0.72 * t
      g = g * (1 - t) + 0.82 * t
      b = b * (1 - t) + 1.05 * t
    } else {
      const t = Math.min(1, (bv - 0.4) / 1.4) * 0.60
      r = r * (1 - t) + 1.06 * t
      g = g * (1 - t) + 0.78 * t
      b = b * (1 - t) + 0.52 * t
    }

    const vo = i * 8
    verts[vo] = x; verts[vo + 1] = y; verts[vo + 2] = z
    verts[vo + 3] = size; verts[vo + 4] = alpha
    verts[vo + 5] = r; verts[vo + 6] = g; verts[vo + 7] = b
  }

  const vao = gl.createVertexArray()!
  gl.bindVertexArray(vao)
  const vbo = gl.createBuffer()!
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0)
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 32, 12)
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 32, 16)
  gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, 32, 20)
  gl.bindVertexArray(null)

  return {
    vao,
    count: n,
    dispose: () => {
      gl.deleteBuffer(vbo)
      gl.deleteVertexArray(vao)
    },
  }
}
