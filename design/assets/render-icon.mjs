// Renders the app icon: the liquid colour field of the interface under one sheet of glass
// with a point of light on it. Run from the repository root: node design/assets/render-icon.mjs
import sharp from 'sharp'
import { writeFile } from 'node:fs/promises'

const SIZE = 1024
const TILE = { x: 100, y: 100, size: 824, radius: 186 }

// ── The liquid field: the same domain-warped noise and inks as FluidField.tsx, frozen at one moment. ──
const fract = v => v - Math.floor(v)
const hash = (x, y) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453)
const mix = (a, b, t) => a + (b - a) * t
const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t) }
function noise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy)
  return mix(mix(hash(ix, iy), hash(ix + 1, iy), ux), mix(hash(ix, iy + 1), hash(ix + 1, iy + 1), ux), uy)
}
function fbm(x, y) {
  let value = 0, amplitude = 0.5
  for (let i = 0; i < 5; i++) {
    value += amplitude * noise(x, y)
    const nx = (0.8 * x - 0.6 * y) * 2.02, ny = (0.6 * x + 0.8 * y) * 2.02
    x = nx; y = ny; amplitude *= 0.5
  }
  return value
}
const INKS = [[0.20, 0.14, 0.78], [0.56, 0.28, 1.0], [1.0, 0.24, 0.62], [1.0, 0.56, 0.26], [0.14, 0.86, 1.0]]
function ink(t) {
  t = fract(t) * 5
  let c = INKS[0]
  for (let i = 1; i <= 5; i++) { const k = smooth(i - 1, i, t), next = INKS[i % 5]; c = c.map((v, j) => mix(v, next[j], k)) }
  return c
}
/** One frozen moment of the field at any size; `moment` picks which. */
export function renderField(size, moment) {
  const field = Buffer.alloc(size * size * 3)
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = (px - size / 2) / size * 1.25 + moment.x, y = (size / 2 - py) / size * 1.25 + moment.y
      const t = moment.t
      const qx = fbm(x * 0.85, y * 0.85 + t), qy = fbm(x * 0.85 + 5.2, y * 0.85 - t * 0.8)
      const rx = fbm(x * 0.75 + 3.4 * qx + 1.7 + t * 0.6, y * 0.75 + 3.4 * qy + 9.2 + t * 0.6)
      const ry = fbm(x * 0.75 + 3.4 * qx + 8.3 - t * 0.5, y * 0.75 + 3.4 * qy + 2.8 - t * 0.5)
      const f = fbm(x * 0.7 + 3 * rx, y * 0.7 + 3 * ry)
      // A wider sweep through the inks than on screen, so a single still shows all of them.
      let c = ink(f * 1.9 + 0.9 * rx + moment.hue)
      const other = ink(ry * 1.4 + 0.5 + moment.hue)
      c = c.map((v, i) => mix(v, other[i], 0.4 * qx))
      const body = smooth(0.28, 0.7, f + 0.35 * Math.hypot(rx - 0.5, ry - 0.5))
      const seam = 0.28 * (smooth(0.42, 0.5, f) * smooth(0.58, 0.5, f)) ** 2
      const offset = (py * size + px) * 3
      for (let i = 0; i < 3; i++) field[offset + i] = Math.round(255 * Math.min(1, c[i] * (0.06 + 0.94 * body) + seam))
    }
  }
  return field
}
// The moment the icon shows, chosen from the contact sheet (ICON_SHEET=<file> prints one).
const MOMENT = { t: 2, x: 0, y: 0.4, hue: 0 }
if (process.env.ICON_SHEET) {
  // Contact sheet of candidate moments, to choose one by eye.
  const tiles = []
  for (let index = 0; index < 12; index++) {
    const moment = { t: 2 + index * 1.7, x: Math.sin(index * 1.3) * 0.4, y: Math.cos(index * 0.9) * 0.4, hue: (index % 4) * 0.25 }
    tiles.push({ input: await sharp(renderField(256, moment), { raw: { width: 256, height: 256, channels: 3 } }).png().toBuffer(), left: (index % 4) * 260, top: Math.floor(index / 4) * 260 })
  }
  await sharp({ create: { width: 1040, height: 780, channels: 3, background: '#000' } }).composite(tiles).png().toFile(process.env.ICON_SHEET)
  process.exit(0)
}
const field = renderField(SIZE, MOMENT)
const liquid = await sharp(field, { raw: { width: SIZE, height: SIZE, channels: 3 } }).png().toBuffer()

// ── The glass: a sheet leaning back in space, with what is behind it out of focus. ──
const svg = (body, defs = '') => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><defs>${defs}</defs>${body}</svg>`)
const SHEET = 'M 318 352 Q 322 300 374 296 L 716 268 Q 770 264 772 318 L 778 636 Q 780 690 726 696 L 366 738 Q 312 744 310 690 Z'
const HOTSPOT = { x: 604, y: 452 }
const tileShape = `<rect x="${TILE.x}" y="${TILE.y}" width="${TILE.size}" height="${TILE.size}" rx="${TILE.radius}"/>`

const frosted = await sharp(liquid).blur(30).modulate({ brightness: 1.12, saturation: 1.1 })
  .composite([{ input: svg(`<path d="${SHEET}" fill="#fff"/>`), blend: 'dest-in' }]).png().toBuffer()

const overlay = svg(`
  <path d="${SHEET}" transform="translate(0 34)" fill="#000" opacity=".5" filter="url(#soft)"/>`,
  '<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="34"/></filter>')
const glass = svg(`
  <path d="${SHEET}" fill="url(#sheen)"/>
  <path d="${SHEET}" fill="none" stroke="url(#rim)" stroke-width="5"/>
  <circle cx="${HOTSPOT.x}" cy="${HOTSPOT.y}" r="150" fill="url(#glow)"/>
  <circle cx="${HOTSPOT.x}" cy="${HOTSPOT.y}" r="33" fill="#fff"/>`,
  `<linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".34"/><stop offset=".5" stop-color="#fff" stop-opacity=".10"/><stop offset="1" stop-color="#fff" stop-opacity=".2"/></linearGradient>
   <linearGradient id="rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".45" stop-color="#fff" stop-opacity=".25"/><stop offset="1" stop-color="#fff" stop-opacity=".6"/></linearGradient>
   <radialGradient id="glow"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset=".25" stop-color="#fff" stop-opacity=".42"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>`)
const tileLight = svg(`
  <rect x="${TILE.x}" y="${TILE.y}" width="${TILE.size}" height="${TILE.size}" rx="${TILE.radius}" fill="url(#vignette)"/>
  <rect x="${TILE.x + 2}" y="${TILE.y + 2}" width="${TILE.size - 4}" height="${TILE.size - 4}" rx="${TILE.radius - 2}" fill="none" stroke="url(#edge)" stroke-width="4"/>`,
  `<radialGradient id="vignette" cx=".5" cy=".42" r=".75"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#05030f" stop-opacity=".62"/></radialGradient>
   <linearGradient id="edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".3" stop-color="#fff" stop-opacity=".06"/><stop offset="1" stop-color="#fff" stop-opacity=".12"/></linearGradient>`)

const icon = await sharp(liquid)
  .composite([{ input: tileLight }, { input: overlay }, { input: frosted }, { input: glass }, { input: svg(tileShape.replace('/>', ' fill="#fff"/>')), blend: 'dest-in' }])
  .png().toBuffer()
await sharp(icon).toFile('resources/icon.png')

const sizes = [16, 24, 32, 48, 64, 128, 256]
const pngs = await Promise.all(sizes.map(size => sharp(icon).resize(size, size).png().toBuffer()))
const header = Buffer.alloc(6)
header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4)
let offset = 6 + 16 * sizes.length
const entries = sizes.map((size, index) => {
  const entry = Buffer.alloc(16)
  entry.writeUInt8(size === 256 ? 0 : size, 0); entry.writeUInt8(size === 256 ? 0 : size, 1)
  entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6)
  entry.writeUInt32LE(pngs[index].length, 8); entry.writeUInt32LE(offset, 12)
  offset += pngs[index].length
  return entry
})
await writeFile('resources/icon.ico', Buffer.concat([header, ...entries, ...pngs]))
