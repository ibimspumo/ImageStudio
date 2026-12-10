import { create } from 'zustand'
import { debounce } from '../lib/debounce'
import { logger } from '../lib/logger'
import { useGalleryStore, type GalleryImage } from './gallery-store'

/** Where one layer sits on the canvas. Offsets are fractions of the canvas size. */
export interface LayerPlacement {
  x: number
  y: number
  /** Scale around the centre of the layer's visible content. */
  scale: number
  /** Hue rotation in degrees, applied the same way on screen and in the saved image. */
  hue: number
  visible: boolean
}

export const DEFAULT_PLACEMENT: LayerPlacement = { x: 0, y: 0, scale: 1, hue: 0, visible: true }
export const LAYER_SCALE = { min: 0.2, max: 4 } as const

/** A saved arrangement of the layers of one decomposition, keyed by its set id. */
export interface LayerArrangement {
  /** Layer image ids from bottom to top. Ids no longer in the gallery are ignored. */
  order: string[]
  placements: Record<string, LayerPlacement>
}

interface LayerStackStore {
  arrangements: Record<string, LayerArrangement>
  place: (setId: string, imageId: string, patch: Partial<LayerPlacement>) => void
  /** Moves a layer one step up (`1`) or down (`-1`) in the stack. */
  shift: (setId: string, imageId: string, direction: 1 | -1) => void
  reset: (setId: string) => void
  loadFromDisk: () => Promise<void>
}

/** The layers of a set as they are in the gallery right now, bottom to top by index. */
export function layersOfSet(images: readonly GalleryImage[], setId: string): GalleryImage[] {
  return images
    .filter(image => image.derivation?.kind === 'layer' && image.derivation.setId === setId && !!image.filePath && !image.isLoading && !image.error)
    .sort((a, b) => a.derivation!.index - b.derivation!.index)
}

export interface StackedLayer { image: GalleryImage; placement: LayerPlacement }

/** The stack to draw: saved order where it still applies, live gallery entries always. */
export function resolveStack(images: readonly GalleryImage[], setId: string, arrangement: LayerArrangement | undefined): StackedLayer[] {
  const layers = layersOfSet(images, setId)
  const position = (id: string): number => {
    const saved = arrangement?.order.indexOf(id) ?? -1
    return saved < 0 ? Infinity : saved
  }
  return [...layers]
    .sort((a, b) => position(a.id) - position(b.id) || a.derivation!.index - b.derivation!.index)
    .map(image => ({ image, placement: { ...DEFAULT_PLACEMENT, ...arrangement?.placements[image.id] } }))
}

const persist = debounce(() => window.api.saveHistory('layer-stacks', JSON.stringify(useLayerStackStore.getState().arrangements))
  .catch(error => logger.error('LayerStackStore', 'Persist failed', error)), 500)

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export const useLayerStackStore = create<LayerStackStore>((set, get) => ({
  arrangements: {},

  place: (setId, imageId, patch) => {
    const stack = resolveStack(useGalleryStore.getState().images, setId, get().arrangements[setId])
    const current = stack.find(layer => layer.image.id === imageId)
    if (!current) throw new Error('Diese Ebene gehört nicht zu diesem Ebenen-Satz.')
    for (const key of ['x', 'y', 'scale', 'hue'] as const) {
      if (patch[key] !== undefined && !Number.isFinite(patch[key])) throw new Error(`${key} muss eine Zahl sein.`)
    }
    const next: LayerPlacement = { ...current.placement, ...patch }
    next.x = clamp(next.x, -2, 2)
    next.y = clamp(next.y, -2, 2)
    next.scale = clamp(next.scale, LAYER_SCALE.min, LAYER_SCALE.max)
    next.hue = ((next.hue % 360) + 360) % 360
    set(state => ({
      arrangements: {
        ...state.arrangements,
        [setId]: { order: stack.map(layer => layer.image.id), placements: { ...state.arrangements[setId]?.placements, [imageId]: next } },
      },
    }))
    persist()
  },

  shift: (setId, imageId, direction) => {
    const order = resolveStack(useGalleryStore.getState().images, setId, get().arrangements[setId]).map(layer => layer.image.id)
    const from = order.indexOf(imageId)
    const to = from + direction
    if (from < 0) throw new Error('Diese Ebene gehört nicht zu diesem Ebenen-Satz.')
    if (to < 0 || to >= order.length) return
    order.splice(to, 0, order.splice(from, 1)[0])
    set(state => ({ arrangements: { ...state.arrangements, [setId]: { order, placements: state.arrangements[setId]?.placements ?? {} } } }))
    persist()
  },

  reset: (setId) => {
    set(state => {
      const { [setId]: _removed, ...rest } = state.arrangements
      return { arrangements: rest }
    })
    persist()
  },

  loadFromDisk: async () => {
    try {
      const result = await window.api.listHistory('layer-stacks')
      const session = result.success ? result.sessions?.find(item => item.id === 'layer-stacks') : undefined
      if (session) set({ arrangements: JSON.parse(session.data) as Record<string, LayerArrangement> })
    } catch (error) {
      logger.warn('LayerStackStore', 'Failed to load layer arrangements', error)
    }
  },
}))
