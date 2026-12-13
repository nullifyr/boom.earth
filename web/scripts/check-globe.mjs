// Inspect a built site, including all progressive levels, without reading observation packets.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, gunzipSync } from 'node:zlib'

const root = process.argv[2] || 'dist'
const size = file => statSync(join(root, file)).size
const read = file => readFileSync(join(root, file))
const names = dir => readdirSync(join(root, dir)).sort()
const textures = names('textures')
assert.deepEqual(textures, ['clouds-2k.avif', 'data-2k.webp', 'day-1k.avif', 'day-4k.avif', 'night-4k.avif'])
const maps = textures.reduce((n, file) => n + size('textures/' + file), 0)
assert(maps <= 650 * 1024, 'Global texture set exceeds 650 KiB')
assert.deepEqual(names('data'), ['coast.bin', 'coast.bin.gz', 'stars.bin'])
const stars = size('data/stars.bin')
assert.equal(stars, 1018 * 6)
const coast = read('data/coast.bin')
assert.equal(coast.length, 8 + coast.readUInt32LE(0) * 2 + coast.readUInt32LE(4) * 4)
assert(coast.length <= 55 * 1024)
const compressed = read('data/coast.bin.gz')
assert.deepEqual(gunzipSync(compressed), coast)
assert(compressed.length < coast.length)
const fonts = names('assets').filter(name => name.endsWith('.woff2'))
assert(fonts.length && fonts.every(name => name.includes('-latin-') && !name.includes('-latin-ext-')))
const html = read('index.html').toString()
const initial = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map(m => m[1])
assert(initial.length)
const js = initial.reduce((n, file) => n + brotliCompressSync(read(file)).length, 0)
console.log({ globalTextureBytes: maps, starBytes: stars, coastBytes: compressed.length, initialJsBrotliBytes: js })
