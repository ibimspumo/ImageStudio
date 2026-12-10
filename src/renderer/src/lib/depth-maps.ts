/**
 * Decoding and maths for Nano Banana 3 perception maps. Pure functions over
 * typed arrays: no DOM, no WebGL.
 *
 * A depth colour walks seven unit edges of the RGB cube from near to far:
 * black (0 m) → red → yellow → green → cyan → blue → magenta → white (∞).
 * `w` is the distance along that path divided by 7, and
 * metres = 10 · ((1 − w)^−½ − 1).
 */

export const DEPTH_PATH: readonly (readonly [number, number, number])[] = [
  [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1],
]

/** Largest colour distance from the path that still reads as a depth value. */
export const OFF_PATH_DISTANCE = 0.28
/** From here on a pixel is sky: farther than about 100 m. */
export const SKY_W = 0.992

export type DepthClass = 'surface' | 'sky' | 'invalid'

export interface DepthRange { near: number; far: number }

export interface DecodedDepth {
  /** `w` per pixel: 0 near … 1 far, `Infinity` for sky, `NaN` where the colour is no depth value. */
  w: Float32Array
  surface: number
  sky: number
  invalid: number
}

/** Position of an 8-bit colour on the depth path (0 … 1), or `NaN` when it lies off the path. */
export function pathPosition(r: number, g: number, b: number): number {
  const x = r / 255, y = g / 255, z = b / 255
  let best = Infinity
  let w = 0
  for (let edge = 0; edge < 7; edge++) {
    const from = DEPTH_PATH[edge]
    const to = DEPTH_PATH[edge + 1]
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2]
    const along = Math.min(1, Math.max(0, (x - from[0]) * dx + (y - from[1]) * dy + (z - from[2]) * dz))
    const ex = x - from[0] - along * dx, ey = y - from[1] - along * dy, ez = z - from[2] - along * dz
    const distance = ex * ex + ey * ey + ez * ez
    if (distance < best) {
      best = distance
      w = (edge + along) / 7
    }
  }
  return best > OFF_PATH_DISTANCE * OFF_PATH_DISTANCE ? NaN : w
}

/** `w` of a depth colour: a finite value for a surface, `Infinity` for sky, `NaN` when it is no depth value. */
export function decodeDepthColor(r: number, g: number, b: number): number {
  const w = pathPosition(r, g, b)
  return w >= SKY_W ? Infinity : w
}

export function classifyDepth(w: number): DepthClass {
  if (Number.isNaN(w)) return 'invalid'
  return w >= SKY_W ? 'sky' : 'surface'
}

export function classifyDepthColor(r: number, g: number, b: number): DepthClass {
  return classifyDepth(pathPosition(r, g, b))
}

export function wToMetres(w: number): number {
  if (!(w < 1)) return Number.isNaN(w) ? NaN : Infinity
  return 10 * (Math.pow(1 - Math.max(0, w), -0.5) - 1)
}

export function metresToW(metres: number): number {
  if (Number.isNaN(metres)) return NaN
  return 1 - Math.pow(1 + Math.max(0, metres) / 10, -2)
}

/** Decodes RGBA pixels of a depth map. */
export function decodeDepthMap(rgba: Uint8ClampedArray | Uint8Array): DecodedDepth {
  const count = rgba.length >> 2
  const w = new Float32Array(count)
  let surface = 0, sky = 0, invalid = 0
  let lastColor = -1
  let lastValue = NaN
  for (let pixel = 0, i = 0; pixel < count; pixel++, i += 4) {
    const color = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]
    if (color !== lastColor) {
      lastColor = color
      lastValue = decodeDepthColor(rgba[i], rgba[i + 1], rgba[i + 2])
    }
    w[pixel] = lastValue
    if (lastValue === Infinity) sky++
    else if (lastValue === lastValue) surface++
    else invalid++
  }
  return { w, surface, sky, invalid }
}

/** Share of the pixels that carry a depth value or sky. */
export function depthCoverage(decoded: DecodedDepth): number {
  const count = decoded.w.length
  return count ? (decoded.surface + decoded.sky) / count : 0
}

// Neighbours farther apart than this (in w) belong to different surfaces. An
// 8-bit step is 1/1785, so banding blends away while a real depth step stays.
const SMOOTH_REACH = 0.012

/**
 * Edge-preserving smoothing against 8-bit banding. A neighbour beyond
 * `SMOOTH_REACH` has weight zero, so nothing blends across a depth step; sky
 * and invalid pixels are left alone and never contribute.
 */
export function smoothDepth(w: Float32Array, width: number, height: number, passes = 3): Float32Array {
  let source = w
  let target: Float32Array = new Float32Array(w.length)
  for (let pass = 0; pass < passes; pass++) {
    for (let y = 0; y < height; y++) {
      const top = y > 0 ? -1 : 0
      const bottom = y < height - 1 ? 1 : 0
      for (let x = 0; x < width; x++) {
        const pixel = y * width + x
        const center = source[pixel]
        if (!Number.isFinite(center)) {
          target[pixel] = center
          continue
        }
        const left = x > 0 ? -1 : 0
        const right = x < width - 1 ? 1 : 0
        let sum = 0
        let weights = 0
        for (let dy = top; dy <= bottom; dy++) {
          const row = pixel + dy * width
          for (let dx = left; dx <= right; dx++) {
            const value = source[row + dx]
            const delta = (value - center) / SMOOTH_REACH
            // NaN and ±Infinity fail this comparison and drop out.
            if (!(delta > -1 && delta < 1)) continue
            const falloff = 1 - delta * delta
            const weight = falloff * falloff
            sum += value * weight
            weights += weight
          }
        }
        target[pixel] = sum / weights
      }
    }
    const swap = source
    source = target
    target = swap === w ? new Float32Array(w.length) : swap
  }
  return source
}

/**
 * Makes a decoded map usable as a texture: sky becomes 1 and every invalid
 * pixel takes the value of its nearest valid one. Returns `null` when the map
 * holds no depth value at all.
 */
export function fillDepth(w: Float32Array, width: number, height: number): Float32Array | null {
  const filled = new Float32Array(w.length)
  const distance = new Float32Array(w.length)
  let holes = 0
  for (let pixel = 0; pixel < w.length; pixel++) {
    const value = w[pixel]
    if (value !== value) {
      distance[pixel] = Infinity
      holes++
    } else {
      filled[pixel] = value === Infinity ? 1 : value
    }
  }
  if (holes === w.length) return null
  if (!holes) return filled

  const relax = (pixel: number, neighbour: number, cost: number): void => {
    const candidate = distance[neighbour] + cost
    if (candidate < distance[pixel]) {
      distance[pixel] = candidate
      filled[pixel] = filled[neighbour]
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x
      if (distance[pixel] === 0) continue
      if (x > 0) relax(pixel, pixel - 1, 1)
      if (y > 0) {
        relax(pixel, pixel - width, 1)
        if (x > 0) relax(pixel, pixel - width - 1, 1.4142)
        if (x < width - 1) relax(pixel, pixel - width + 1, 1.4142)
      }
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const pixel = y * width + x
      if (distance[pixel] === 0) continue
      if (x < width - 1) relax(pixel, pixel + 1, 1)
      if (y < height - 1) {
        relax(pixel, pixel + width, 1)
        if (x < width - 1) relax(pixel, pixel + width + 1, 1.4142)
        if (x > 0) relax(pixel, pixel + width - 1, 1.4142)
      }
    }
  }
  return filled
}

/**
 * The span of `w` the scene actually uses (1st to 99th percentile of its
 * surfaces), so parallax and focus work on a tabletop as well as a landscape.
 */
export function depthRange(w: Float32Array): DepthRange {
  const bins = new Uint32Array(1024)
  let total = 0
  for (let pixel = 0; pixel < w.length; pixel++) {
    const value = w[pixel]
    if (!(value >= 0 && value < SKY_W)) continue
    bins[Math.min(1023, Math.floor(value * 1024))]++
    total++
  }
  if (!total) return { near: 0, far: 1 }
  const quantile = (share: number): number => {
    const target = total * share
    let seen = 0
    for (let bin = 0; bin < 1024; bin++) {
      seen += bins[bin]
      if (seen >= target) return (bin + 0.5) / 1024
    }
    return 1
  }
  const near = quantile(0.01)
  const far = quantile(0.99)
  if (far - near >= 0.02) return { near, far }
  const middle = (near + far) / 2
  return { near: Math.max(0, middle - 0.01), far: Math.min(1, middle + 0.01) }
}

/** 1 for the nearest surface of the scene, 0 for the farthest and for sky. */
export function nearness(w: number, range: DepthRange): number {
  return Math.min(1, Math.max(0, (range.far - w) / (range.far - range.near)))
}

/** Nearest-neighbour lookup at picture coordinates (0 … 1). */
export function sampleDepth(w: Float32Array, width: number, height: number, u: number, v: number): number {
  const x = Math.min(width - 1, Math.max(0, Math.floor(u * width)))
  const y = Math.min(height - 1, Math.max(0, Math.floor(v * height)))
  return w[y * width + x]
}

/** Nearest-neighbour resize of a decoded map; depth values are never averaged. */
export function resampleNearest(w: Float32Array, width: number, height: number, targetWidth: number, targetHeight: number): Float32Array {
  const resized = new Float32Array(targetWidth * targetHeight)
  for (let y = 0; y < targetHeight; y++) {
    const row = Math.min(height - 1, Math.floor(((y + 0.5) * height) / targetHeight)) * width
    for (let x = 0; x < targetWidth; x++) {
      resized[y * targetWidth + x] = w[row + Math.min(width - 1, Math.floor(((x + 0.5) * width) / targetWidth))]
    }
  }
  return resized
}

// Largest change of log-depth between neighbouring pixels that still counts
// as one surface when measuring a slope.
const SURFACE_STEP = 0.05

/**
 * Camera-space normals from a filled depth map (finite everywhere), encoded as
 * RGBA with RGB = n · 0.5 + 0.5: x to the right, y up, z towards the viewer.
 *
 * The slope is measured over a wide baseline that stops at depth steps;
 * a pixel-to-pixel difference would turn 8-bit banding into ridges.
 */
export function normalsFromDepth(w: Float32Array, width: number, height: number, focal = 0.9 * Math.max(width, height)): Uint8Array {
  const count = width * height
  const logDepth = new Float32Array(count)
  for (let pixel = 0; pixel < count; pixel++) {
    logDepth[pixel] = Math.log(Math.max(0.05, wToMetres(Math.min(w[pixel], 0.9995))))
  }
  const reach = Math.max(2, Math.round(Math.max(width, height) / 256))
  const slope = (pixel: number, stride: number, before: number, after: number): number => {
    let forward = 0
    let backward = 0
    const maxForward = Math.min(reach, after)
    const maxBackward = Math.min(reach, before)
    while (forward < maxForward && Math.abs(logDepth[pixel + (forward + 1) * stride] - logDepth[pixel + forward * stride]) < SURFACE_STEP) forward++
    while (backward < maxBackward && Math.abs(logDepth[pixel - (backward + 1) * stride] - logDepth[pixel - backward * stride]) < SURFACE_STEP) backward++
    const span = forward + backward
    return span ? (logDepth[pixel + forward * stride] - logDepth[pixel - backward * stride]) / span : 0
  }
  const normals = new Uint8Array(count * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x
      let nx = 0, ny = 0, nz = 1
      if (w[pixel] < SKY_W) {
        nx = focal * slope(pixel, 1, x, width - 1 - x)
        ny = -focal * slope(pixel, width, y, height - 1 - y)
        const length = Math.hypot(nx, ny, 1)
        nx /= length
        ny /= length
        nz = 1 / length
      }
      const i = pixel * 4
      normals[i] = Math.round((nx * 0.5 + 0.5) * 255)
      normals[i + 1] = Math.round((ny * 0.5 + 0.5) * 255)
      normals[i + 2] = Math.round((nz * 0.5 + 0.5) * 255)
      normals[i + 3] = 255
    }
  }
  return normals
}

export interface NormalSigns { x: 1 | -1; y: 1 | -1 }

/**
 * Nano Banana 3 normal maps point x to the viewer's left; this applies when a
 * scene is too flat to measure the orientation.
 */
export const NORMAL_MAP_SIGNS: NormalSigns = { x: -1, y: 1 }

/**
 * Which way the axes of a normal map point, measured against normals derived
 * from the depth map of the same view (both RGBA, same size). A light on the
 * right must brighten what faces right whatever convention the map uses.
 */
export function normalAxisSigns(map: Uint8ClampedArray | Uint8Array, reference: Uint8Array, stride = 1): NormalSigns {
  const sums = [0, 0]
  const mapPower = [0, 0]
  const referencePower = [0, 0]
  const count = Math.min(map.length, reference.length) >> 2
  for (let pixel = 0; pixel < count; pixel += stride) {
    const i = pixel * 4
    for (let axis = 0; axis < 2; axis++) {
      const a = map[i + axis] / 127.5 - 1
      const b = reference[i + axis] / 127.5 - 1
      sums[axis] += a * b
      mapPower[axis] += a * a
      referencePower[axis] += b * b
    }
  }
  const sign = (axis: number, fallback: 1 | -1): 1 | -1 => {
    const scale = Math.sqrt(mapPower[axis] * referencePower[axis])
    const correlation = scale > 0 ? sums[axis] / scale : 0
    if (correlation > 0.1) return 1
    if (correlation < -0.1) return -1
    return fallback
  }
  return { x: sign(0, NORMAL_MAP_SIGNS.x), y: sign(1, NORMAL_MAP_SIGNS.y) }
}
