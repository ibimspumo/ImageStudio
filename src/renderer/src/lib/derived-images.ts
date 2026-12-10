import { nanoid } from 'nanoid'
import { resolutionTierOf } from '../../../shared/image-models'
import { useGalleryStore, type Derivation, type GalleryImage } from '../stores/gallery-store'

/**
 * Files an image the app made locally (a rearranged stack, a relit view, an
 * edited vector) next to the image it came from. Nothing is sent or billed.
 */
export async function saveDerivedImage(options: {
  source: GalleryImage
  dataUrl: string
  width: number
  height: number
  title: string
  kind: Derivation['kind']
  setId?: string
  hasAlpha?: boolean
  /** Markup of the editable vector that belongs to this image. */
  svgDataUrl?: string
}): Promise<GalleryImage> {
  const { source } = options
  const id = nanoid()
  const [file, vector] = await Promise.all([
    window.api.saveImage(options.dataUrl, `${id}.png`),
    options.svgDataUrl ? window.api.saveImage(options.svgDataUrl, `${id}.svg`) : undefined,
  ])
  if (!file.success || !file.filePath) throw new Error(file.error || 'Das Bild konnte nicht gespeichert werden.')
  if (vector && (!vector.success || !vector.filePath)) throw new Error(vector.error || 'Die Vektordatei konnte nicht gespeichert werden.')
  const image: GalleryImage = {
    id, filePath: file.filePath, svgPath: vector?.filePath, timestamp: Date.now(), completedAt: Date.now(),
    prompt: options.title, model: source.model, aspectRatio: source.aspectRatio,
    width: options.width, height: options.height, resolution: resolutionTierOf(options.width, options.height),
    mimeType: 'image/png', hasAlpha: options.hasAlpha,
    parentImageId: source.id, workspaceId: source.workspaceId, projectId: source.projectId,
    thumbnailStyle: source.thumbnailStyle, thumbnailCompositing: source.thumbnailCompositing, faceFidelity: source.faceFidelity,
    isLogo: source.isLogo, logoStyle: source.logoStyle,
    isPrint: source.isPrint, printFormat: source.printFormat, printStyle: source.printStyle, printMetaPrompt: source.printMetaPrompt,
    derivation: { kind: options.kind, setId: options.setId ?? id, index: 0 },
    cost: 0, costCurrency: 'USD',
  }
  useGalleryStore.setState(state => ({ images: [image, ...state.images] }))
  await useGalleryStore.getState().persistToDisk()
  return image
}
