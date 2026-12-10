import { JOB_LABELS, MAP_TASK_LABELS, type MapTask } from '../../../../shared/image-jobs'
import { formatCost } from '../../../../shared/image-models'
import type { Derivation, GalleryImage } from '../../stores/gallery-store'

/** What a derived image is, in the words the gallery and the viewer show. */
export function derivationLabel(derivation: Derivation): string {
  switch (derivation.kind) {
    case 'upscale': return JOB_LABELS.upscale
    case 'cutout': return derivation.label ? `${JOB_LABELS.cutout} · ${derivation.label}` : JOB_LABELS.cutout
    case 'layer': return derivation.index === 0 ? 'Hintergrundebene' : `Ebene ${derivation.index}`
    case 'map': return MAP_TASK_LABELS[derivation.label as MapTask] ?? JOB_LABELS.map
    case 'vector': return JOB_LABELS.vector
    case 'composite': return 'Lokal gerendert'
  }
}

/** How many results were made from each image, keyed by the source image id. */
export function countDerivedImages(images: readonly GalleryImage[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const image of images) {
    if (image.parentImageId && !image.error) counts.set(image.parentImageId, (counts.get(image.parentImageId) ?? 0) + 1)
  }
  return counts
}

const COST_SOURCE_LABELS: Record<NonNullable<GalleryImage['costSource']>, string> = {
  'list-price-estimate': 'Schätzung (Listenpreis)',
  'usage-list-price': 'Listenpreis laut Token-Verbrauch',
  'provider-reported': 'Von fal.ai abgerechnet',
}

/**
 * A stored cost with where it comes from. Only billed amounts and list prices
 * from real token usage are stated without "ca."; a zero without a source is
 * an image the app made locally.
 */
export function describeCost(image: Pick<GalleryImage, 'cost' | 'costSource'>): { amount: string; source: string } | null {
  if (image.cost == null) return null
  if (!image.costSource && image.cost === 0) return { amount: '0 USD', source: 'Lokal erstellt, ohne Anbieterkosten' }
  const source = image.costSource ?? 'list-price-estimate'
  return {
    amount: `${source === 'list-price-estimate' ? 'ca. ' : ''}${formatCost(image.cost).replace('$', '')} USD`,
    source: COST_SOURCE_LABELS[source],
  }
}
