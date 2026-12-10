import { toDisplayUrl, useGalleryStore, type GalleryImage } from '../stores/gallery-store'
import { resolveStack, useLayerStackStore, type LayerPlacement, type StackedLayer } from '../stores/layer-stack-store'
import { loadEditingImage } from './image-editing'
import { saveDerivedImage } from './derived-images'

/** Bounding box of a layer's visible pixels, as fractions of the canvas. */
export interface LayerBounds { x: number; y: number; width: number; height: number }

export interface LayerAlpha {
  bounds: LayerBounds
  /** Centre of mass of the visible pixels, as fractions of the canvas. */
  center: { x: number; y: number }
  /** The colours that cover most of the visible pixels, most frequent first. */
  colors: string[]
  /** Whether the layer has something at this canvas position (fractions 0–1). */
  hit: (x: number, y: number) => boolean
}

const MASK_EDGE = 256
const alphaCache = new Map<string, Promise<LayerAlpha>>()

/**
 * A small alpha mask of a layer: enough to tell what the pointer is over and
 * where the layer's content sits, without keeping full-size pixels in memory.
 */
export function readLayerAlpha(filePath: string): Promise<LayerAlpha> {
  let cached = alphaCache.get(filePath)
  if (!cached) {
    cached = (async () => {
      const image = await loadEditingImage(toDisplayUrl(filePath))
      const scale = Math.min(1, MASK_EDGE / Math.max(image.naturalWidth, image.naturalHeight))
      const width = Math.max(1, Math.round(image.naturalWidth * scale))
      const height = Math.max(1, Math.round(image.naturalHeight * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('Canvas not supported')
      context.drawImage(image, 0, 0, width, height)
      const pixels = context.getImageData(0, 0, width, height).data
      const mask = new Uint8Array(width * height)
      let minX = width, minY = height, maxX = -1, maxY = -1
      let sumX = 0, sumY = 0, count = 0
      const buckets = new Map<number, number>()
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (pixels[(y * width + x) * 4 + 3] < 24) continue
          mask[y * width + x] = 1
          sumX += x; sumY += y; count++
          const offset = (y * width + x) * 4
          // 4 bits per channel are enough to tell an object's main colours apart.
          const bucket = (pixels[offset] >> 4 << 8) | (pixels[offset + 1] >> 4 << 4) | (pixels[offset + 2] >> 4)
          buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1)
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
      const bounds = maxX < 0
        ? { x: 0, y: 0, width: 1, height: 1 }
        : { x: minX / width, y: minY / height, width: (maxX - minX + 1) / width, height: (maxY - minY + 1) / height }
      const colors = pickColors(buckets)
      return {
        bounds, colors,
        center: count ? { x: (sumX / count + 0.5) / width, y: (sumY / count + 0.5) / height } : { x: 0.5, y: 0.5 },
        hit: (x, y) => x >= 0 && y >= 0 && x < 1 && y < 1 && mask[Math.floor(y * height) * width + Math.floor(x * width)] === 1,
      }
    })()
    cached.catch(() => alphaCache.delete(filePath))
    alphaCache.set(filePath, cached)
  }
  return cached
}

/** Up to three frequent colours that differ visibly from one another. */
function pickColors(buckets: Map<number, number>): string[] {
  const picked: number[] = []
  for (const [bucket] of [...buckets.entries()].sort((a, b) => b[1] - a[1])) {
    const far = picked.every(other => Math.abs((bucket >> 8) - (other >> 8)) + Math.abs(((bucket >> 4) & 15) - ((other >> 4) & 15)) + Math.abs((bucket & 15) - (other & 15)) > 9)
    if (far) picked.push(bucket)
    if (picked.length === 3) break
  }
  return picked.map(bucket => `#${[bucket >> 8, (bucket >> 4) & 15, bucket & 15].map(value => (value * 17).toString(16).padStart(2, '0')).join('')}`)
}

/** Canvas position (fractions) → the same point on the layer before it was moved or scaled. */
export function toLayerSpace(x: number, y: number, placement: LayerPlacement, bounds: LayerBounds): { x: number; y: number } {
  const centerX = bounds.x + bounds.width / 2
  const centerY = bounds.y + bounds.height / 2
  return {
    x: (x - placement.x - centerX) / placement.scale + centerX,
    y: (y - placement.y - centerY) / placement.scale + centerY,
  }
}

/** The CSS transform that shows a full-canvas layer at its placement. */
export function layerTransform(placement: LayerPlacement, bounds: LayerBounds): { transform: string; transformOrigin: string; filter?: string } {
  return {
    filter: placement.hue ? `hue-rotate(${placement.hue}deg)` : undefined,
    transform: `translate(${placement.x * 100}%, ${placement.y * 100}%) scale(${placement.scale})`,
    transformOrigin: `${(bounds.x + bounds.width / 2) * 100}% ${(bounds.y + bounds.height / 2) * 100}%`,
  }
}

/** Renders the arranged stack at the size of its bottom layer. */
export async function renderStack(stack: StackedLayer[]): Promise<HTMLCanvasElement> {
  const visible = stack.filter(layer => layer.placement.visible)
  if (!visible.length) throw new Error('Keine sichtbare Ebene vorhanden.')
  const base = stack[0].image
  const width = base.width ?? 0
  const height = base.height ?? 0
  if (!width || !height) throw new Error('Die Größe der Ebenen ist unbekannt.')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas not supported')
  context.imageSmoothingQuality = 'high'
  for (const { image, placement } of visible) {
    const [bitmap, alpha] = await Promise.all([loadEditingImage(toDisplayUrl(image.filePath)), readLayerAlpha(image.filePath)])
    const centerX = (alpha.bounds.x + alpha.bounds.width / 2) * width
    const centerY = (alpha.bounds.y + alpha.bounds.height / 2) * height
    context.filter = placement.hue ? `hue-rotate(${placement.hue}deg)` : 'none'
    context.setTransform(placement.scale, 0, 0, placement.scale, centerX + placement.x * width - centerX * placement.scale, centerY + placement.y * height - centerY * placement.scale)
    context.drawImage(bitmap, 0, 0, width, height)
  }
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.filter = 'none'
  return canvas
}

/**
 * Saves the arranged stack as a new image next to the picture it was split
 * from. Local and free: nothing is sent to the provider. UI and MCP both call this.
 */
export async function saveArrangedStack(setId: string): Promise<GalleryImage> {
  const images = useGalleryStore.getState().images
  const stack = resolveStack(images, setId, useLayerStackStore.getState().arrangements[setId])
  if (!stack.length) throw new Error('Zu diesem Ebenen-Satz gibt es keine fertigen Ebenen.')
  const canvas = await renderStack(stack)
  const base = stack[0]
  const source = images.find(image => image.id === base.image.parentImageId) ?? base.image
  const covered = base.placement.visible && base.placement.scale >= 1 && base.placement.x === 0 && base.placement.y === 0 && !base.image.hasAlpha
  return saveDerivedImage({
    source, dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height,
    title: `Neu arrangiert · ${source.prompt}`, kind: 'composite', setId, hasAlpha: !covered,
  })
}
