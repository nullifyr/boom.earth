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

export default defineConfig({
  // Remove this scoped adapter once Fiber constructs a Timer itself.
  plugins: [react(), snapshot(), {
    name: 'fiber-timer',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === 'three' && importer?.includes('/@react-three/fiber/dist/')) {
        return path.resolve(import.meta.dirname, 'src/lib/fiberThree.ts')
      }
    },
  }],
  optimizeDeps: { exclude: ['@react-three/fiber'] },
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
            { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/ },
            { name: 'postprocessing', test: /[\\/]node_modules[\\/]postprocessing[\\/]/ },
            { name: 'r3f', test: /[\\/]node_modules[\\/]@react-three[\\/]/ },
            { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
})
