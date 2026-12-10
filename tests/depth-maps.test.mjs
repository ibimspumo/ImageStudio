import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const directory = await mkdtemp(join(process.cwd(), 'node_modules', '.depth-tests-'))
after(() => rm(directory, { recursive: true, force: true }))
await build({ entryPoints: ['src/renderer/src/lib/depth-maps.ts'], outfile: join(directory, 'depth.mjs'), bundle: true, packages: 'external', platform: 'node', format: 'esm', logLevel: 'silent' })
const d = await import(pathToFileURL(join(directory, 'depth.mjs')).href)

const close = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`)
const rgba = (...colors) => Uint8ClampedArray.from(colors.flatMap(([r, g, b]) => [r, g, b, 255]))

test('the eight path corners decode to k/7', () => {
  d.DEPTH_PATH.forEach(([r, g, b], corner) => close(d.pathPosition(r * 255, g * 255, b * 255), corner / 7))
})

test('colours in the middle of an edge decode between its corners', () => {
  const round = (value) => Math.round(value * 255)
  for (let edge = 0; edge < 7; edge++) {
    const from = d.DEPTH_PATH[edge]
    const to = d.DEPTH_PATH[edge + 1]
    for (const along of [0.25, 0.5, 0.75]) {
      const color = from.map((value, channel) => round(value + (to[channel] - value) * along))
      close(d.pathPosition(...color), (edge + along) / 7, 1 / (7 * 255))
    }
  }
  // dark orange sits a quarter of the way from red to yellow
  close(d.pathPosition(255, 64, 0), (1 + 64 / 255) / 7)
})

test('a colour slightly off the path snaps to it, a colour far off is rejected', () => {
  close(d.pathPosition(255, 128, 30), (1 + 128 / 255) / 7)
  assert.equal(d.classifyDepthColor(255, 128, 30), 'surface')
  for (const color of [[128, 128, 128], [90, 90, 90], [170, 170, 170], [128, 128, 0], [128, 0, 128]]) {
    assert.ok(Number.isNaN(d.pathPosition(...color)), `${color} must be off the path`)
    assert.equal(d.classifyDepthColor(...color), 'invalid')
  }
  // exactly on the threshold side that still counts: 0.28 away from black along the gray diagonal
  const within = Math.floor((d.OFF_PATH_DISTANCE / Math.sqrt(2)) * 255) - 1
  assert.equal(d.classifyDepthColor(0, within, within), 'surface')
})

test('metres follow the published formula and round-trip', () => {
  close(d.wToMetres(0), 0)
  for (const [corner, metres] of [[1, 0.8], [2, 1.83], [3, 3.23], [4, 5.28], [5, 8.71], [6, 16.5]]) {
    close(d.wToMetres(corner / 7), metres, 0.05)
  }
  for (const w of [0, 0.01, 0.2, 0.5, 0.9, 0.99]) close(d.metresToW(d.wToMetres(w)), w, 1e-9)
  for (const metres of [0, 0.5, 2, 10, 80]) close(d.wToMetres(d.metresToW(metres)), metres, 1e-9)
})

test('infinity is sky, not a distance', () => {
  assert.equal(d.wToMetres(1), Infinity)
  assert.equal(d.metresToW(Infinity), 1)
  assert.ok(Number.isNaN(d.wToMetres(NaN)))
  assert.equal(d.decodeDepthColor(255, 255, 255), Infinity)
  assert.equal(d.classifyDepthColor(255, 255, 255), 'sky')
  assert.equal(d.classifyDepthColor(255, 250, 255), 'sky')
  assert.equal(d.classifyDepthColor(255, 200, 255), 'surface')
  assert.ok(d.wToMetres(d.SKY_W) > 100)

  const decoded = d.decodeDepthMap(rgba([255, 255, 255], [255, 0, 0], [128, 128, 128], [255, 0, 0]))
  assert.deepEqual([decoded.surface, decoded.sky, decoded.invalid], [2, 1, 1])
  assert.equal(decoded.w[0], Infinity)
  close(decoded.w[1], 1 / 7)
  assert.ok(Number.isNaN(decoded.w[2]))
  close(decoded.w[3], 1 / 7)
  assert.equal(d.depthCoverage(decoded), 0.75)
})

test('smoothing removes banding but does not cross a depth step', () => {
  const width = 12, height = 6
  const band = 1 / (7 * 255)
  const w = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // left half: a near surface with one 8-bit band; right half: a far surface
      w[y * width + x] = x < 6 ? 0.2 + (x < 3 ? 0 : band) : 0.6
    }
  }
  w[0] = NaN
  w[width - 1] = Infinity
  const smooth = d.smoothDepth(w, width, height, 3)
  assert.notEqual(smooth, w)
  assert.ok(Number.isNaN(smooth[0]))
  assert.equal(smooth[width - 1], Infinity)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = smooth[y * width + x]
      if (!Number.isFinite(value)) continue
      if (x < 6) assert.ok(value >= 0.2 - 1e-6 && value <= 0.2 + band + 1e-6, `near side leaked at ${x},${y}: ${value}`)
      else close(value, 0.6, 1e-6)
    }
  }
  // the band itself is blended: the two pixels next to it differ by less than one band
  const row = 3 * width
  assert.ok(smooth[row + 3] - smooth[row + 2] < band * 0.75)
  assert.ok(smooth[row + 3] > smooth[row + 2])
})

test('filling gives every pixel a finite depth from its nearest valid neighbour', () => {
  const width = 5, height = 3
  const w = new Float32Array(width * height).fill(NaN)
  w[0] = 0.1
  w[width * height - 1] = 0.7
  w[2] = Infinity
  const filled = d.fillDepth(w, width, height)
  assert.ok(filled.every(Number.isFinite))
  close(filled[1], 0.1)
  assert.equal(filled[2], 1)
  close(filled[width * height - 2], 0.7)
  assert.equal(d.fillDepth(new Float32Array(4).fill(NaN), 2, 2), null)
  const complete = Float32Array.from([0.1, 0.2, 0.3, 0.4])
  assert.deepEqual(Array.from(d.fillDepth(complete, 2, 2)), Array.from(complete))
})

test('the scene range ignores sky and outliers, and nearness is 1 for near', () => {
  const w = new Float32Array(1000)
  for (let i = 0; i < 1000; i++) w[i] = 0.2 + 0.3 * (i / 999)
  w[0] = Infinity
  w[1] = NaN
  w[2] = 1
  const range = d.depthRange(w)
  close(range.near, 0.2, 0.01)
  close(range.far, 0.5, 0.01)
  assert.equal(d.nearness(0.1, range), 1)
  assert.equal(d.nearness(1, range), 0)
  close(d.nearness((range.near + range.far) / 2, range), 0.5)
  const flat = d.depthRange(new Float32Array(100).fill(0.4))
  assert.ok(flat.far - flat.near >= 0.02 - 1e-6)
  assert.deepEqual(d.depthRange(new Float32Array(10).fill(Infinity)), { near: 0, far: 1 })
  assert.equal(d.sampleDepth(Float32Array.from([0.1, 0.2, 0.3, 0.4]), 2, 2, 0.9, 0.9), Float32Array.from([0.4])[0])
  assert.equal(d.sampleDepth(Float32Array.from([0.1, 0.2, 0.3, 0.4]), 2, 2, 1, 0), Float32Array.from([0.2])[0])
})

test('resizing a decoded map picks values and never averages them', () => {
  const w = Float32Array.from([0.1, 0.1, 0.9, 0.9, 0.1, 0.1, 0.9, 0.9])
  assert.deepEqual(Array.from(d.resampleNearest(w, 4, 2, 2, 1)), Array.from(Float32Array.from([0.1, 0.9])))
  const enlarged = d.resampleNearest(Float32Array.from([0.2, 0.8]), 2, 1, 5, 2)
  assert.equal(enlarged.length, 10)
  assert.ok(enlarged.every((value) => value === enlarged[0] || value === enlarged[4]))
})

test('normals derived from depth face the viewer, and tilt towards the nearer side', () => {
  const width = 24, height = 24
  const plane = (metresAt) => {
    const w = new Float32Array(width * height)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) w[y * width + x] = d.metresToW(metresAt(x, y))
    return w
  }
  const at = (normals, x, y) => Array.from(normals.subarray((y * width + x) * 4, (y * width + x) * 4 + 4))

  assert.deepEqual(at(d.normalsFromDepth(plane(() => 2), width, height), 12, 12), [128, 128, 255, 255])

  // farther to the right: the surface faces right
  const right = at(d.normalsFromDepth(plane((x) => 2 + x * 0.02), width, height), 12, 12)
  assert.ok(right[0] > 150, `x must point right: ${right}`)
  assert.equal(right[1], 128)

  // farther towards the top of the picture, like a floor: the surface faces up
  const floor = at(d.normalsFromDepth(plane((_x, y) => 2 + (height - 1 - y) * 0.02), width, height), 12, 12)
  assert.ok(floor[1] > 150, `y must point up: ${floor}`)
  assert.equal(floor[0], 128)

  // a depth step is a silhouette, not a slope
  const step = d.normalsFromDepth(plane((x) => (x < 12 ? 1 : 6)), width, height)
  assert.deepEqual(at(step, 11, 12), [128, 128, 255, 255])
  assert.deepEqual(at(step, 12, 12), [128, 128, 255, 255])

  // sky has no orientation
  const sky = new Float32Array(width * height).fill(1)
  assert.deepEqual(at(d.normalsFromDepth(sky, width, height), 3, 3), [128, 128, 255, 255])
})

test('the orientation of a normal map is measured against the depth', () => {
  const width = 16, height = 16
  const w = new Float32Array(width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) w[y * width + x] = d.metresToW(2 + Math.abs(x - 8) * 0.05 + Math.abs(y - 8) * 0.03)
  const reference = d.normalsFromDepth(w, width, height)
  assert.deepEqual(d.normalAxisSigns(reference, reference), { x: 1, y: 1 })
  const mirrored = Uint8Array.from(reference)
  for (let i = 0; i < mirrored.length; i += 4) mirrored[i] = 255 - mirrored[i]
  assert.deepEqual(d.normalAxisSigns(mirrored, reference), { x: -1, y: 1 })
  const flipped = Uint8Array.from(reference)
  for (let i = 0; i < flipped.length; i += 4) flipped[i + 1] = 255 - flipped[i + 1]
  assert.deepEqual(d.normalAxisSigns(flipped, reference, 3), { x: 1, y: -1 })
  const flat = new Uint8Array(reference.length).fill(128)
  assert.deepEqual(d.normalAxisSigns(flat, reference), d.NORMAL_MAP_SIGNS)
})
