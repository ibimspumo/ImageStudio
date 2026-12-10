import { logger } from './logger'

/**
 * Compresses a base64 image to JPEG quality, with configurable max dimension.
 * Default: max 1000px, 75% JPEG quality. Optional PNG/WebP output preserves alpha. Used for all image uploads (collections, references, etc.)
 */
export async function compressImage(
  base64DataUrl: string,
  maxDimension: number = 1000,
  quality: number = 0.75,
  format: 'jpeg' | 'png' | 'webp' = 'jpeg'
): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = reject
    i.src = base64DataUrl
  })

  let { width, height } = img

  if (width > maxDimension || height > maxDimension) {
    const ratio = Math.min(maxDimension / width, maxDimension / height)
    width = Math.round(width * ratio)
    height = Math.round(height * ratio)
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(img, 0, 0, width, height)
  return canvas.toDataURL(`image/${format}`, format === 'png' ? undefined : quality)
}

/**
 * Render an image to exactly 1920 x 1080 — the format YouTube ingests.
 *
 * Nano Banana 3 returns 16:9 by pixel area, not at these exact dimensions, so
 * the source is centre-cropped to 16:9 and scaled down. That keeps the
 * composition and never upscales.
 *
 * @returns JPEG data URL plus its byte size (YouTube rejects files over 2 MB).
 */
export async function renderYouTubeThumbnail(
  base64DataUrl: string,
  quality: number = 0.92
): Promise<{ dataUrl: string; bytes: number; sourceWidth: number; sourceHeight: number }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = reject
    i.src = base64DataUrl
  })

  const W = 1920
  const H = 1080
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  // Cover fit: fill the frame, crop the surplus edge evenly.
  const scale = Math.max(W / img.width, H / img.height)
  const drawW = img.width * scale
  const drawH = img.height * scale
  ctx.drawImage(img, (W - drawW) / 2, (H - drawH) / 2, drawW, drawH)

  const dataUrl = canvas.toDataURL('image/jpeg', quality)
  // base64 payload → bytes, minus padding
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const bytes = Math.floor((base64.length * 3) / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0)

  return { dataUrl, bytes, sourceWidth: img.width, sourceHeight: img.height }
}

/**
 * Read a collection's stored images (file paths or base64) as base64 data URLs.
 *
 * No size reduction happens here: fitting them into the model's reference
 * limit is done later in `reference-packing.ts`.
 */
export async function collectionImagesAsBase64(images: string[]): Promise<string[]> {
  const results = await Promise.all(images.map(async (img) => {
    if (img.startsWith('data:')) return img
    try {
      const result = await window.api.readImage(img)
      return result.success && result.base64DataUrl ? result.base64DataUrl : null
    } catch (error) {
      logger.warn('image-utils', 'Collection image could not be read', error)
      return null
    }
  }))
  return results.filter((img): img is string => img !== null)
}
