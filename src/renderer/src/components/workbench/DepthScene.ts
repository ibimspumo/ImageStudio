import {
  SKY_W,
  decodeDepthMap,
  depthCoverage,
  depthRange,
  fillDepth,
  nearness,
  normalAxisSigns,
  normalsFromDepth,
  resampleNearest,
  sampleDepth,
  smoothDepth,
  type NormalSigns,
} from '../../lib/depth-maps'
import { loadEditingImage } from '../../lib/image-editing'
import { logger } from '../../lib/logger'
import { DepthStageError, type DepthPixels, type DepthTextures } from './DepthRenderer'

/** Longest edge the depth map is decoded at. */
const DEPTH_EDGE = 2048
const DERIVED_NORMALS_EDGE = 1024
/** Size at which the orientation of a normal map is measured. */
const ORIENTATION_EDGE = 256
const SMOOTHING_PASSES = 3
const DERIVED_NORMALS_PASSES = 6
/** Below this share of readable pixels the file is not a depth map. */
const MIN_COVERAGE = 0.5

export interface DepthSources {
  color: string
  depth: string
  normals?: string
}

export interface DepthScene {
  textures: DepthTextures
  /** Decoded depth per pixel of the depth texture: finite everywhere, sky is 1. */
  w: Float32Array
  /** The normals come from the depth map because no normal map could be used. */
  normalsDerived: boolean
}

export interface SizedPixels { pixels: DepthPixels; width: number; height: number }

function fitWithin(width: number, height: number, edge: number): { width: number; height: number } {
  const scale = Math.min(1, edge / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

function rasterize(image: HTMLImageElement, width: number, height: number, smooth: boolean): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: !smooth })
  if (!context) throw new Error('This device provides no 2D canvas')
  // Averaging two depth colours would invent a third depth.
  context.imageSmoothingEnabled = smooth
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, width, height)
  return { canvas, context }
}

async function loadOrExplain(src: string, message: string): Promise<HTMLImageElement> {
  try {
    return await loadEditingImage(src)
  } catch (cause) {
    throw new DepthStageError(message, { cause })
  }
}

/** Lets the loading state paint between the heavy decoding steps. */
const breathe = (): Promise<void> => new Promise(resolve => setTimeout(resolve))

/** Loads a picture as texture pixels no larger than `maxEdge`. */
export async function loadPicture(src: string, maxEdge: number): Promise<SizedPixels> {
  const image = await loadOrExplain(src, 'Das Bild konnte nicht geladen werden.')
  const size = fitWithin(image.naturalWidth, image.naturalHeight, maxEdge)
  if (size.width === image.naturalWidth && size.height === image.naturalHeight) return { pixels: image, ...size }
  return { pixels: rasterize(image, size.width, size.height, true).canvas, ...size }
}

/** Loads the picture and its maps and decodes them into what the renderer draws from. */
export async function loadDepthScene(sources: DepthSources, maxEdge: number): Promise<DepthScene> {
  const [color, depthImage, normalsImage] = await Promise.all([
    loadPicture(sources.color, maxEdge),
    loadOrExplain(sources.depth, 'Die Tiefenkarte konnte nicht geladen werden.'),
    sources.normals
      ? loadEditingImage(sources.normals).catch((error: unknown) => {
          logger.warn('DepthStage', 'Normal map failed to load; deriving normals from depth', error)
          return undefined
        })
      : undefined,
  ])

  const size = fitWithin(depthImage.naturalWidth, depthImage.naturalHeight, Math.min(DEPTH_EDGE, maxEdge))
  const raw = rasterize(depthImage, size.width, size.height, false)
  const decoded = decodeDepthMap(raw.context.getImageData(0, 0, size.width, size.height).data)
  if (depthCoverage(decoded) < MIN_COVERAGE) {
    throw new DepthStageError('Die Tiefenkarte lässt sich nicht lesen: Ihre Farben entsprechen nicht der Tiefenkodierung von Nano Banana 3.')
  }
  await breathe()

  let smoothed = decoded.w
  for (let pass = 0; pass < SMOOTHING_PASSES; pass++) {
    smoothed = smoothDepth(smoothed, size.width, size.height, 1)
    await breathe()
  }
  const w = fillDepth(smoothed, size.width, size.height)
  if (!w) throw new DepthStageError('Die Tiefenkarte enthält keine Tiefenwerte.')

  const range = depthRange(w)
  const depth = new Float32Array(w.length * 2)
  for (let pixel = 0; pixel < w.length; pixel++) {
    depth[pixel * 2] = nearness(w[pixel], range)
    depth[pixel * 2 + 1] = w[pixel] >= SKY_W ? 1 : 0
  }
  await breathe()

  let normals: DepthPixels | Uint8Array
  let normalsSize = size
  let normalSigns: NormalSigns = { x: 1, y: 1 }
  if (normalsImage) {
    const probe = fitWithin(size.width, size.height, ORIENTATION_EDGE)
    const sample = rasterize(normalsImage, probe.width, probe.height, false).context.getImageData(0, 0, probe.width, probe.height).data
    const reference = normalsFromDepth(resampleNearest(w, size.width, size.height, probe.width, probe.height), probe.width, probe.height)
    normalSigns = normalAxisSigns(sample, reference)
    normalsSize = fitWithin(normalsImage.naturalWidth, normalsImage.naturalHeight, maxEdge)
    normals = normalsSize.width === normalsImage.naturalWidth && normalsSize.height === normalsImage.naturalHeight
      ? normalsImage
      : rasterize(normalsImage, normalsSize.width, normalsSize.height, true).canvas
  } else {
    normalsSize = fitWithin(size.width, size.height, DERIVED_NORMALS_EDGE)
    // A slope is the difference of neighbours, so what is left of the banding
    // shows far more in normals than in depth.
    const calm = smoothDepth(resampleNearest(w, size.width, size.height, normalsSize.width, normalsSize.height), normalsSize.width, normalsSize.height, DERIVED_NORMALS_PASSES)
    await breathe()
    normals = normalsFromDepth(calm, normalsSize.width, normalsSize.height)
  }

  return {
    textures: {
      color: color.pixels,
      colorWidth: color.width,
      colorHeight: color.height,
      depth,
      depthWidth: size.width,
      depthHeight: size.height,
      normals,
      normalsWidth: normalsSize.width,
      normalsHeight: normalsSize.height,
      normalSigns,
      rawDepth: raw.canvas,
    },
    w,
    normalsDerived: !normalsImage,
  }
}

/** Decoded depth (w) at picture coordinates. */
export function depthAt(scene: DepthScene, u: number, v: number): number {
  return sampleDepth(scene.w, scene.textures.depthWidth, scene.textures.depthHeight, u, v)
}

/** Nearness (1 near … 0 far) at picture coordinates, as the shader reads it. */
export function nearnessAt(scene: DepthScene, u: number, v: number): number {
  const { depth, depthWidth, depthHeight } = scene.textures
  const x = Math.min(depthWidth - 1, Math.max(0, Math.floor(u * depthWidth)))
  const y = Math.min(depthHeight - 1, Math.max(0, Math.floor(v * depthHeight)))
  return depth[(y * depthWidth + x) * 2]
}
