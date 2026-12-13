import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { parseWeek } from './src/data/week.ts'
import fs from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// Only the selected release can enter the site. Never expose a whole local data directory.
function snapshot(): Plugin {
  const input = process.env.BOOM_SNAPSHOT
  const bytes = input ? fs.readFileSync(input) : null
  if (bytes && parseWeek(bytes.toString('utf8')).kind === 'research') throw Error('Private snapshot')
  const digest = bytes ? createHash('sha256').update(bytes).digest('hex') : ''
  const fileName = 'assets/' + digest + '.json'
  return {
    name: 'boom-static-snapshot',
    config(_, env) {
      if (env.command === 'build' && !bytes) throw Error('Set BOOM_SNAPSHOT to a verified packet or synthetic fixture')
      return { define: { 'import.meta.env.VITE_OVERVIEW_DIGEST': JSON.stringify(digest) } }
    },
    generateBundle() {
      if (bytes) this.emitFile({ type: 'asset', fileName, source: bytes })
    },
    configureServer(server) {
      if (bytes) server.middlewares.use('/' + fileName, (_, res) => {
        res.setHeader('Content-Type','application/json')
        res.end(bytes)
      })
    },
  }
}

// Quantized catalog entries (RA, declination, magnitude, B−V) and
// Natural Earth arcs (longitude/latitude deltas) stay outside the JS bundle.
function cartography(): Plugin {
  const read = (name: string) => JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, 'visuals', name + '.json'), 'utf8'))
  const stars: number[][] = read('stars')
  const sky = Buffer.alloc(stars.length * 6)
  stars.forEach(([ra, dec, mag, bv], i) => {
    sky.writeUInt16LE(ra, i * 6)
    sky.writeInt16LE(dec, i * 6 + 2)
    sky.writeUInt8(mag, i * 6 + 4)
    sky.writeUInt8(bv, i * 6 + 5)
  })
  const arcs: number[][][] = read('coast')
  const count = arcs.reduce((n, [x]) => n + x.length, 0)
  const coast = Buffer.alloc(8 + arcs.length * 2 + count * 4)
  coast.writeUInt32LE(arcs.length)
  coast.writeUInt32LE(count, 4)
  let offset = 8 + arcs.length * 2
  arcs.forEach(([x, y], i) => {
    if (x.length !== y.length) throw Error('Invalid coastline')
    coast.writeUInt16LE(x.length, 8 + 2 * i)
    x.forEach((dx, j) => {
      coast.writeInt16LE(dx, offset)
      coast.writeInt16LE(y[j], offset + count * 2)
      offset += 2
    })
  })
  const assets = { 'data/stars.bin': sky, 'data/coast.bin': coast, 'data/coast.bin.gz': gzipSync(coast, { level: 9 }) }
  return {
    name: 'cartography',
    generateBundle() {
      for (const [fileName, source] of Object.entries(assets)) this.emitFile({ type: 'asset', fileName, source })
    },
    configureServer(server) {
      for (const [url, bytes] of Object.entries(assets)) server.middlewares.use('/' + url, (_, res) => {
        res.setHeader('Content-Type', 'application/octet-stream')
        res.end(bytes)
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), snapshot(), cartography()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 800,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
})
