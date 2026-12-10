import { create } from 'zustand'
import { nanoid } from 'nanoid'
import { debounce } from '../lib/debounce'
import { createCoalescedSave } from '../lib/coalesced-save'
import { logger } from '../lib/logger'
import { resolutionTierOf } from '../../../shared/image-models'
import type { GenerateOptions } from '../hooks/useImageGeneration'
import type { ToolJob } from '../lib/image-tools'
import type { JobUsage } from '../../../shared/image-jobs'

/**
 * How an image came out of another one. Results of one request share `setId`:
 * the layers of a decomposition, the cutouts of one segmentation.
 */
export interface Derivation {
  /** `composite` is an image the app rendered locally from building blocks: a rearranged stack, a relit view. */
  kind: 'upscale' | 'cutout' | 'layer' | 'map' | 'vector' | 'composite'
  setId: string
  /** Position within the set; for layers this is the z-order, 0 = background. */
  index: number
  /** What this file holds: the object, the layer description or the map task. */
  label?: string
}

export interface GalleryImage {
  id: string
  filePath: string             // absolute path on disk (displayed via file:// URL)
  prompt: string
  aspectRatio: string
  resolution: string
  width?: number
  height?: number
  mimeType?: string
  previewPath?: string
  timestamp: number
  isLoading?: boolean
  error?: string
  model: string
  durationMs?: number
  attachments?: string[]       // file paths of reference images
  parentImageId?: string
  chatId?: string
  chatMessageId?: string
  workspaceId?: string
  cost?: number
  statusText?: string           // shown on loading skeleton (e.g. "Uploading images...")
  isFavorite?: boolean          // A1: favorites
  negativePrompt?: string       // A2: negative prompts
  seed?: number                 // A3: seed control
  tags?: string[]               // A4: tags
  inpaintSourceId?: string      // D12: inpainting source
  canvasSketchPath?: string     // file path of the canvas sketch used to generate this image
  projectId?: string            // thumbnail mode: the video this belongs to
  thumbnailCompositing?: boolean
  thumbnailStyle?: string       // thumbnail mode: 'clean' | 'balanced' | 'bold'
  faceFidelity?: boolean        // thumbnail mode: identity-preservation was on
  isPrint?: boolean
  printFormat?: import('../../../shared/print-prompt').PrintFormat
  printStyle?: import('../../../shared/print-prompt').PrintStyle
  printMetaPrompt?: string
  isLogo?: boolean              // logo mode: produced there, filters the logo gallery
  logoStyle?: string            // logo mode: 'minimal' | 'wordmark' | 'emblem' | 'mascot'
  /**
   * The file on disk has a real alpha channel. Set when the request ran with
   * `background: transparent`; it is what keeps the image out of the JPEG
   * scrub and makes the UI show it on a checkerboard instead of a solid card.
   */
  hasAlpha?: boolean
  derivation?: Derivation
  /** Editable layered SVG that belongs to this image. */
  svgPath?: string
  /** What the model said about the result. */
  description?: string
  usage?: JobUsage
  requestId?: string            // local batch ID used for progress and cancellation
  falRequestId?: string         // provider queue request ID
  cancelRequested?: boolean
  cancelled?: boolean
  progressPercent?: number     // stage estimate, not provider completion percentage
  completedAt?: number
  costCheckedAt?: number
  estimatedCost?: number
  costCurrency?: 'USD'
  /**
   * `usage-list-price` is the list price fal.ai computed from the request's real
   * token usage; `provider-reported` is the billed amount from Billing Events.
   */
  costSource?: 'list-price-estimate' | 'usage-list-price' | 'provider-reported'
  /** Immutable submitted options, never includes credentials. */
  generationOptions?: GenerateOptions
  /** The submitted tool job for results of upscale, cutout, layers and maps. */
  toolJob?: ToolJob
  /** Exact normalized provider payload, including composed prompt and reference rules. */
  generationRequest?: { endpoint: string; input: Record<string, unknown> }

}

/**
 * A thumbnail is what thumbnail mode produced, plus anything filed under a
 * video. Everything else in the gallery is a normal image and must stay out of
 * the thumbnail views and their counts.
 */
export function isThumbnailImage(image: GalleryImage): boolean {
  return image.thumbnailStyle != null || image.projectId != null
}

/**
 * A logo is what logo mode produced. Unlike thumbnails there is no second axis
 * to infer it from, so the flag is the only signal — set at placeholder time.
 */
export function isPrintImage(image: GalleryImage): boolean {
  return image.isPrint === true
}

export function isLogoImage(image: GalleryImage): boolean {
  return image.isLogo === true
}

/**
 * Layers and maps are building blocks of the image they came from. They live in
 * its workbench, not as separate entries in the galleries.
 */
export function isBuildingBlock(image: GalleryImage): boolean {
  return image.derivation?.kind === 'layer' || image.derivation?.kind === 'map'
}

/** Convert a file path to a displayable URL (handles spaces, special chars, and Windows backslashes) */
export function toDisplayUrl(filePath: string): string {
  if (!filePath) return ''
  if (filePath.startsWith('data:')) return filePath // legacy base64 fallback
  if (filePath.startsWith('file://')) return filePath
  // Normalize backslashes to forward slashes (Windows paths)
  const normalized = filePath.replace(/\\/g, '/')
  // Encode path components but keep slashes and drive colon (C:)
  const encoded = normalized.split('/').map(part => encodeURIComponent(part)).join('/')
    .replace(/^([A-Za-z])%3A/, '$1:') // restore drive letter colon (C%3A → C:)
  // file:///C:/... requires triple slash for absolute paths
  const prefix = encoded.match(/^[A-Za-z]:/) ? 'file:///' : 'file://'
  return `${prefix}${encoded}`
}

interface GalleryStore {
  images: GalleryImage[]
  addPlaceholder: (prompt: string, aspectRatio: string, resolution: string, model: string, attachments?: string[], workspaceId?: string, extra?: Partial<GalleryImage>) => string
  /** Removes an entry that never received a file, without touching the disk. */
  dropPlaceholder: (id: string) => void
  updateMetadata: (id: string, metadata: Partial<Pick<GalleryImage, 'attachments' | 'previewPath' | 'svgPath' | 'description' | 'usage' | 'resolution' | 'width' | 'height' | 'mimeType' | 'hasAlpha' | 'requestId' | 'falRequestId' | 'cancelRequested' | 'cancelled' | 'generationOptions' | 'generationRequest' | 'seed' | 'progressPercent' | 'costCurrency' | 'costSource' | 'cost' | 'costCheckedAt' | 'estimatedCost'>>) => void
  completeImage: (id: string, filePath: string, durationMs?: number, cost?: number) => void
  updateStatus: (id: string, statusText: string | undefined) => void
  failImage: (id: string, error: string) => void
  removeImage: (id: string) => void
  moveToWorkspace: (imageId: string, workspaceId: string | undefined) => void
  moveToProject: (imageId: string, projectId: string | undefined) => void
  toggleFavorite: (id: string) => void
  updateTags: (id: string, tags: string[]) => void
  updateResolution: (id: string, resolution: string) => void
  clearAll: () => void
  loadFromDisk: () => Promise<void>
  persistToDisk: () => Promise<void>
}

const debouncedPersist = debounce((persist: () => Promise<void>) => persist().catch((err) => logger.error('GalleryStore', 'Persist failed', err)), 500)

// Capture the latest state only when the preceding transfer has finished.
// Queued callers share one promise instead of retaining huge JSON snapshots.
/**
 * Videos made before video generation was removed. They are not shown, but
 * their entries are written back unchanged so the files stay accounted for.
 */
let retiredVideos: unknown[] = []

const persistGallery = createCoalescedSave(async () => {
  const images = useGalleryStore.getState().images.filter((img) => img.filePath && !img.isLoading && !img.error)
  const result = await window.api.saveHistory('gallery', JSON.stringify([...images, ...retiredVideos]))
  if (!result.success) throw new Error(result.error || 'Failed to save gallery')
})

export const useGalleryStore = create<GalleryStore>((set, get) => ({
  images: [],

  addPlaceholder: (prompt, aspectRatio, resolution, model, attachments, workspaceId, extra) => {
    const id = nanoid()
    set((state) => ({
      images: [
        {
          id,
          filePath: '',
          prompt,
          aspectRatio,
          resolution,
          timestamp: Date.now(),
          isLoading: true,
          model,
          attachments,
          workspaceId,
          ...extra,
        },
        ...state.images,
      ],
    }))
    return id
  },

  dropPlaceholder: (id) => {
    set((state) => ({ images: state.images.filter((img) => img.id !== id || !img.isLoading) }))
  },

  updateMetadata: (id, metadata) => {
    set((state) => ({ images: state.images.map((img) => img.id === id ? { ...img, ...metadata } : img) }))
    debouncedPersist(get().persistToDisk)
  },

  updateStatus: (id, statusText) => {
    set((state) => ({
      images: state.images.map((img) =>
        img.id === id && img.isLoading ? { ...img, statusText } : img
      ),
    }))
  },

  completeImage: (id, filePath, durationMs, cost) => {
    set((state) => ({
      images: state.images.map((img) =>
        img.id === id ? { ...img, filePath, isLoading: false, error: undefined, statusText: undefined, cancelRequested: false, cancelled: false, completedAt: Date.now(), durationMs, cost } : img
      ),
    }))
    debouncedPersist(get().persistToDisk)
  },

  failImage: (id, error) => {
    set((state) => ({
      images: state.images.map((img) =>
        img.id === id && img.isLoading ? { ...img, isLoading: false, error, statusText: undefined, completedAt: Date.now(), durationMs: Date.now() - img.timestamp, cancelled: error === 'Cancelled', cancelRequested: false } : img
      ),
    }))
  },

  removeImage: (id) => {
    const img = get().images.find((i) => i.id === id)
    if (img?.filePath && !img.filePath.startsWith('data:')) {
      window.api.deleteImage(img.filePath).catch((err) =>
        logger.error('GalleryStore', 'Failed to delete image file', err)
      )
    }
    for (const extra of [img?.previewPath, img?.svgPath]) {
      if (extra) window.api.deleteImage(extra).catch((err) => logger.warn('GalleryStore', 'Failed to delete companion file', err))
    }
    set((state) => ({
      images: state.images.filter((img) => img.id !== id),
    }))
    debouncedPersist(get().persistToDisk)
  },

  moveToWorkspace: (imageId, workspaceId) => {
    set((state) => ({
      images: state.images.map((img) =>
        img.id === imageId ? { ...img, workspaceId } : img
      ),
    }))
    debouncedPersist(get().persistToDisk)
  },

  moveToProject: (imageId, projectId) => {
    set((state) => ({
      images: state.images.map((img) =>
        img.id === imageId ? { ...img, projectId } : img
      ),
    }))
    debouncedPersist(get().persistToDisk)
  },

  toggleFavorite: (id) => {
    set((state) => ({
      images: state.images.map((img) =>
        img.id === id ? { ...img, isFavorite: !img.isFavorite } : img
      ),
    }))
    debouncedPersist(get().persistToDisk)
  },

  updateTags: (id, tags) => {
    set((state) => ({
      images: state.images.map((img) =>
        img.id === id ? { ...img, tags } : img
      ),
    }))
    debouncedPersist(get().persistToDisk)
  },

  updateResolution: (id, resolution) => {
    set((state) => ({
      images: state.images.map((img) =>
        img.id === id ? { ...img, resolution } : img
      ),
    }))
    debouncedPersist(get().persistToDisk)
  },

  clearAll: () => {
    const imgs = get().images
    for (const img of imgs) {
      for (const extra of [img.previewPath, img.svgPath]) {
        if (extra) window.api.deleteImage(extra).catch((err) => logger.warn('GalleryStore', 'Failed to delete companion file', err))
      }
      if (img.filePath && !img.filePath.startsWith('data:')) {
        window.api.deleteImage(img.filePath).catch((err) =>
          logger.error('GalleryStore', 'Failed to delete image file', err)
        )
      }
    }
    set({ images: [] })
    get().persistToDisk().catch((err) =>
      logger.error('GalleryStore', 'Persist failed after clearAll', err)
    )
  },

  loadFromDisk: async () => {
    try {
      const result = await window.api.listHistory('gallery')
      if (result.success && result.sessions) {
        const gallerySession = result.sessions.find((s) => s.id === 'gallery')
        if (gallerySession) {
          const data = JSON.parse(gallerySession.data) as (GalleryImage & { type?: string })[]
          retiredVideos = data.filter((img) => img.type === 'video')
          const completed = data.filter((img) => img.type !== 'video' && img.filePath && !img.isLoading && !img.error)
          set({ images: completed })

          // Background migration: fix resolution labels based on actual image dimensions
          setTimeout(() => {
            void (async () => {
              for (const img of get().images) {
                if (!img.filePath || img.filePath.startsWith('data:')) continue
                let width = img.width
                let height = img.height
                if (!width || !height) {
                  // Decode one original at a time, releasing it before the next.
                  // Launching hundreds together can exhaust the renderer/GPU.
                  const dimensions = await new Promise<{ width: number; height: number } | undefined>((resolve) => {
                    const imgEl = new window.Image()
                    const finish = (value?: { width: number; height: number }) => {
                      imgEl.onload = null
                      imgEl.onerror = null
                      imgEl.src = ''
                      resolve(value)
                    }
                    imgEl.onload = () => finish({ width: imgEl.naturalWidth, height: imgEl.naturalHeight })
                    imgEl.onerror = () => finish()
                    imgEl.src = toDisplayUrl(img.filePath)
                  })
                  width = dimensions?.width
                  height = dimensions?.height
                  if (width && height) get().updateMetadata(img.id, { width, height })
                }
                if (width && height) {
                  const actualRes = resolutionTierOf(width, height)
                  if (actualRes !== img.resolution) get().updateResolution(img.id, actualRes)
                }
              }
            })().catch(err => logger.warn('GalleryStore', 'Dimension migration failed', err))
          }, 2000) // Delay to not block initial render
        }
      }
    } catch (err) {
      logger.warn('GalleryStore', 'Failed to load gallery from disk (may be first launch)', err)
    }
  },

  persistToDisk: persistGallery,
}))
