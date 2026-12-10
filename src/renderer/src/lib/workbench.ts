import type { GalleryImage } from '../stores/gallery-store'
import type { MapTask } from '../../../shared/image-jobs'

/**
 * What can be done with an open image. `view` is the picture with its prompt
 * field and nothing else; every other tool opens a panel beside it.
 */
export const WORKBENCH_TOOLS = ['view', 'edit', 'layers', 'erase', 'cutout', 'depth', 'vector', 'format', 'upscale', 'info'] as const
export type WorkbenchTool = (typeof WORKBENCH_TOOLS)[number]

export const WORKBENCH_TOOL_LABELS: Record<WorkbenchTool, string> = {
  view: 'Bild',
  edit: 'Ändern',
  layers: 'Auswählen',
  erase: 'Entfernen',
  cutout: 'Freistellen',
  depth: 'Tiefe & Licht',
  vector: 'Text bearbeiten',
  format: 'Größe ändern',
  upscale: 'Hochskalieren',
  info: 'Mehr',
}

const finished = (image: GalleryImage): boolean => !!image.filePath && !image.isLoading && !image.error

/** The image a family started from: the top of the `parentImageId` chain. */
export function rootOf(images: readonly GalleryImage[], image: GalleryImage): GalleryImage {
  const byId = new Map(images.map(item => [item.id, item]))
  const seen = new Set<string>()
  let current = image
  while (current.parentImageId && !seen.has(current.id)) {
    seen.add(current.id)
    const parent = byId.get(current.parentImageId)
    if (!parent) break
    current = parent
  }
  return current
}

/** A root and everything derived from it, oldest first, including results still in progress. */
export function familyOf(images: readonly GalleryImage[], root: GalleryImage): GalleryImage[] {
  const members = new Set([root.id])
  // Parents are created before their children, so one pass in creation order finds every generation.
  const ordered = [...images].sort((a, b) => a.timestamp - b.timestamp)
  for (const image of ordered) if (image.parentImageId && members.has(image.parentImageId)) members.add(image.id)
  return ordered.filter(image => members.has(image.id))
}

/** Layer sets split from an image, newest first. For a layer, the set it belongs to. */
export function layerSetsOf(images: readonly GalleryImage[], image: GalleryImage): string[] {
  if (image.derivation?.kind === 'layer') return [image.derivation.setId]
  const sets = new Map<string, number>()
  for (const item of images) {
    if (item.derivation?.kind === 'layer' && item.parentImageId === image.id && finished(item)) {
      sets.set(item.derivation.setId, Math.max(sets.get(item.derivation.setId) ?? 0, item.timestamp))
    }
  }
  return [...sets.entries()].sort((a, b) => b[1] - a[1]).map(([setId]) => setId)
}

/** The newest finished map of a kind that was made from an image. */
export function mapOf(images: readonly GalleryImage[], image: GalleryImage, task: MapTask): GalleryImage | undefined {
  return images
    .filter(item => item.derivation?.kind === 'map' && item.derivation.label === task && item.parentImageId === image.id && finished(item))
    .sort((a, b) => b.timestamp - a.timestamp)[0]
}

/** Requests of a kind that are still running for an image. */
export function pendingOf(images: readonly GalleryImage[], image: GalleryImage, kind: NonNullable<GalleryImage['derivation']>['kind'], label?: string): number {
  return images.filter(item => item.isLoading && item.parentImageId === image.id && item.derivation?.kind === kind && (label === undefined || item.derivation.label === label)).length
}
