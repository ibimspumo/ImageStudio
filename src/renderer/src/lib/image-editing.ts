import type { GenerateOptions } from '../hooks/useImageGeneration'
import type { GalleryImage } from '../stores/gallery-store'
import { ASPECT_RATIOS, RESOLUTIONS, aspectRatioForSource, resolutionTierOf, type FalAspectRatio, type FalResolution } from '../../../shared/image-models'
import { inspectSource } from './image-tools'

export const ZOOM_LEVELS = [1.5, 2, 3, 4] as const
/** Ratios an existing image can be re-framed to: every preset the model has except `auto`. */
export const EDIT_ASPECT_RATIOS = ASPECT_RATIOS.filter(ratio => ratio !== 'auto')
/** Mask edits lose alignment above 2K; the edit runs at 2K at most and is upscaled afterwards. */
const MAX_MASK_EDIT_TIER: FalResolution = '2K'

export async function readEditingImage(filePath: string): Promise<string> {
  if (filePath.startsWith('data:image/')) return filePath
  const result = await window.api.readImage(filePath)
  if (!result.success || !result.base64DataUrl) throw new Error(result.error || 'Failed to read image')
  return result.base64DataUrl
}

export type ImageEdit =
  /** Change something by instruction; everything not named stays as it is. `title` names the result when the instruction is composed rather than typed. */
  | { operation: 'edit'; instruction: string; maskImage?: string; markedImage?: string; title?: string }
  | { operation: 'zoom_out'; factor: number }
  | { operation: 'aspect_ratio'; aspectRatio: string }
  /** Make a hand-arranged picture read as one again. */
  | { operation: 'blend' }

/** What happens under a painted mask: the area is closed, or filled with what `replacement` describes. */
export function maskEdit(image: GalleryImage, maskImage: string, replacement = ''): ImageEdit {
  const fill = replacement.trim()
  return {
    operation: 'edit', maskImage,
    instruction: fill
      ? `Replace what is inside the masked area with: ${fill}`
      : 'Remove everything inside the masked area, including its shadow and reflection, and fill the area with what would naturally be behind it.',
    title: fill ? `Ersetzt: ${fill}` : `Entfernt · ${image.prompt}`,
  }
}

/** One object of a picture, changed by description while the rest stays. */
export function objectEdit(label: string, change: string): ImageEdit {
  return { operation: 'edit', instruction: `Change only this element: ${label}. ${change.trim()}`, title: `${label}: ${change.trim()}` }
}

const BLEND_INSTRUCTION = 'The elements in this picture were moved, resized and recoloured by hand. Blend them into the scene so it reads as one photograph or one finished design: match lighting direction and colour temperature, add natural contact shadows and reflections where elements now stand, and clean up any cut-out edges. Keep every element exactly where it is, at its current size and in its current colours.'

const KEEP_CLAUSE = 'Keep everything that is not mentioned exactly as it is: subject, composition, lighting, colours, camera angle and all existing text. Change nothing else.'

/**
 * Canonical request builder for edits of an existing image, used by the
 * workbench and by MCP. The original file goes along as the only reference, so
 * the model works on the real pixels rather than on a compressed copy.
 */
export async function prepareImageEdit(image: GalleryImage, requested: ImageEdit): Promise<GenerateOptions> {
  const edit: Exclude<ImageEdit, { operation: 'blend' }> = requested.operation === 'blend' ? { operation: 'edit', instruction: BLEND_INSTRUCTION, title: `Verschmolzen · ${image.prompt}` } : requested
  const source = await inspectSource(image)
  const sourceRatio = aspectRatioForSource(source.width, source.height)
  const sourceTier = resolutionTierOf(source.width, source.height)
  let instruction: string
  let title: string
  let aspectRatio: FalAspectRatio = sourceRatio
  let resolution: FalResolution = sourceTier
  let references = [{ label: 'Image 1', images: [image.filePath] }]

  if (edit.operation === 'edit') {
    const text = edit.instruction.trim()
    if (!text) throw new Error('Beschreibe, was sich ändern soll.')
    if (edit.maskImage && edit.markedImage) throw new Error('Nutze entweder eine Maske oder eine Markierung, nicht beides.')
    title = edit.title ?? text
    if (edit.maskImage) {
      instruction = `${text}\n\nOnly the masked area of [Image 1] may change; everything outside the mask stays pixel-identical. Match the surrounding light, shadows and perspective.`
      if (RESOLUTIONS.indexOf(resolution) > RESOLUTIONS.indexOf(MAX_MASK_EDIT_TIER)) resolution = MAX_MASK_EDIT_TIER
    } else if (edit.markedImage) {
      references = [...references, { label: 'Image 2 — the same picture with drawn marks showing where to work', images: [edit.markedImage] }]
      instruction = `${text}\n\nThe drawn marks in [Image 2] show where this applies in [Image 1]. Deliver [Image 1] with the change and without any of the marks. ${KEEP_CLAUSE}`
    } else {
      instruction = `In [Image 1]: ${text}\n\n${KEEP_CLAUSE}`
    }
  } else if (edit.operation === 'zoom_out') {
    if (!(ZOOM_LEVELS as readonly number[]).includes(edit.factor)) throw new Error('Zoom factor must be 1.5, 2, 3 or 4')
    title = `Zoom ${edit.factor}× · ${image.prompt}`
    instruction = image.isPrint
      ? `Give the artwork in [Image 1] more deliberate breathing room: the existing layout takes up about 1/${edit.factor} of the canvas width and height, centred. Continue its flat background and colour fields into the new space. Keep all existing copy, spelling, numbers and typography exactly; invent no new text, objects or icons.`
      : `Zoom out from [Image 1]: show the same scene from further away, so that the existing picture takes up about 1/${edit.factor} of the frame width and height, centred. Keep that existing area exactly as it is and continue the environment, lighting, colours and perspective naturally outward in every direction.`
  } else {
    if (!(EDIT_ASPECT_RATIOS as readonly string[]).includes(edit.aspectRatio)) throw new Error(`Choose one of: ${EDIT_ASPECT_RATIOS.join(', ')}`)
    if (edit.aspectRatio === sourceRatio) throw new Error('Das Bild hat dieses Seitenverhältnis bereits.')
    aspectRatio = edit.aspectRatio as FalAspectRatio
    title = `Format ${edit.aspectRatio} · ${image.prompt}`
    instruction = image.isPrint
      ? `Re-layout the artwork in [Image 1] for a ${edit.aspectRatio} format. Adapt grid, margins, colour fields and the placement of the existing elements to the new shape. Keep all existing copy, spelling, numbers and typography exactly, crop nothing and invent no new text, objects or icons.`
      : `Adapt [Image 1] to a ${edit.aspectRatio} frame. Keep the subject and everything visible exactly as it is, without stretching or cropping it, and extend the scene naturally into the new space with matching lighting, colours and perspective.`
  }

  return {
    prompt: title,
    apiPrompt: instruction,
    aspectRatio, resolution, imageCount: 1,
    attachments: [image.filePath],
    labeledAttachments: references,
    maskImage: edit.operation === 'edit' ? edit.maskImage : undefined,
    background: source.hasAlpha ? 'transparent' : 'auto',
    outputFormat: 'png',
    thinkingLevel: edit.operation === 'edit' ? undefined : 'high',
    parentImageId: image.id,
    workspaceId: image.workspaceId ?? null,
    projectId: image.projectId,
    thumbnailStyle: image.thumbnailStyle, thumbnailCompositing: image.thumbnailCompositing, faceFidelity: image.faceFidelity,
    isLogo: image.isLogo, logoStyle: image.logoStyle,
    // The edit keeps its own instruction; the print rules would re-design the artwork.
    printFormat: image.printFormat, printStyle: image.printStyle,
    editOf: image.isPrint ? 'print' : undefined,
  }
}

export function cropReference(image: HTMLImageElement, rect: { x: number; y: number; width: number; height: number }): string {
  const { x, y, width, height } = rect
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width < 1 || height < 1 || x + width > image.naturalWidth || y + height > image.naturalHeight) throw new Error('Crop must fit inside the source image (coordinates are source pixels)')
  const outputScale = Math.min(1, 1000 / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * outputScale))
  canvas.height = Math.max(1, Math.round(height * outputScale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas not supported')
  ctx.drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.75)
}

export function loadEditingImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Failed to load image'))
    image.src = src
  })
}
