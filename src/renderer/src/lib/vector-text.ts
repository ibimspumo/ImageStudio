import type { GalleryImage } from '../stores/gallery-store'
import type { GenerateOptions } from '../hooks/useImageGeneration'
import { aspectRatioForSource, resolutionTierOf } from '../../../shared/image-models'
import { inspectSource } from './image-tools'
import { loadEditingImage } from './image-editing'
import { saveDerivedImage } from './derived-images'

/** One live text element of a layered SVG. */
export interface VectorText {
  /** Position among the SVG's text elements, in document order. */
  index: number
  text: string
  fill?: string
  fontFamily?: string
  fontSize?: string
}

export interface VectorTextEdit {
  index: number
  text?: string
  fill?: string
  fontFamily?: string
}

const SVG_NS = 'http://www.w3.org/2000/svg'
/** The longer edge of the preview that is rendered from an edited SVG. */
const PREVIEW_EDGE = 2048

async function readSvg(image: GalleryImage): Promise<Document> {
  if (!image.svgPath) throw new Error('Dieses Bild hat keine Vektordatei.')
  const result = await window.api.readImage(image.svgPath)
  if (!result.success || !result.base64DataUrl) throw new Error(result.error || 'Die Vektordatei konnte nicht gelesen werden.')
  const bytes = Uint8Array.from(atob(result.base64DataUrl.slice(result.base64DataUrl.indexOf(',') + 1)), char => char.charCodeAt(0))
  const document = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'image/svg+xml')
  if (document.querySelector('parsererror') || document.documentElement.namespaceURI !== SVG_NS) throw new Error('Die Vektordatei ist kein gültiges SVG.')
  return document
}

/** Text elements that carry their own characters; a `<text>` made only of `<tspan>`s is listed by its spans. */
function textElements(document: Document): SVGElement[] {
  return [...document.querySelectorAll('text, tspan')].filter(
    element => [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())
  ) as SVGElement[]
}

function ownText(element: Element): string {
  return [...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent ?? '').join('').trim()
}

function inherited(element: Element, attribute: string): string | undefined {
  for (let node: Element | null = element; node; node = node.parentElement) {
    const value = node.getAttribute(attribute) || (node as SVGElement).style?.getPropertyValue(attribute)
    if (value) return value
  }
  return undefined
}

export async function readVectorTexts(image: GalleryImage): Promise<VectorText[]> {
  return textElements(await readSvg(image)).map((element, index) => ({
    index,
    text: ownText(element),
    fill: inherited(element, 'fill'),
    fontFamily: inherited(element, 'font-family'),
    fontSize: inherited(element, 'font-size'),
  }))
}

function toDataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg)
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  return `data:image/svg+xml;base64,${btoa(binary)}`
}

/** The SVG with the edits applied, as markup. Shared by the live preview and by saving. */
export async function applyVectorEdits(image: GalleryImage, edits: readonly VectorTextEdit[]): Promise<string> {
  const document = await readSvg(image)
  const elements = textElements(document)
  for (const edit of edits) {
    const element = elements[edit.index]
    if (!element) throw new Error(`Text ${edit.index + 1} gibt es in dieser Vektordatei nicht.`)
    if (edit.text !== undefined) {
      const nodes = [...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE)
      nodes[0].textContent = edit.text
      for (const node of nodes.slice(1)) node.textContent = ''
    }
    if (edit.fill !== undefined) {
      if (!CSS.supports('color', edit.fill)) throw new Error(`„${edit.fill}“ ist keine gültige Farbe.`)
      element.setAttribute('fill', edit.fill)
      element.style.removeProperty('fill')
    }
    if (edit.fontFamily !== undefined) {
      element.setAttribute('font-family', edit.fontFamily)
      element.style.removeProperty('font-family')
    }
  }
  return new XMLSerializer().serializeToString(document)
}

/** A data URL that shows the edited SVG. Rendered as an image, so nothing inside it can run. */
export async function previewVectorEdits(image: GalleryImage, edits: readonly VectorTextEdit[]): Promise<string> {
  return toDataUrl(await applyVectorEdits(image, edits))
}

/**
 * Saves the edited SVG and a fresh preview as a new image next to the original.
 * Local and free. UI and MCP both call this.
 */
export async function saveVectorEdits(image: GalleryImage, edits: readonly VectorTextEdit[]): Promise<GalleryImage> {
  if (!edits.length) throw new Error('Es gibt keine Änderungen zu speichern.')
  const svgDataUrl = toDataUrl(await applyVectorEdits(image, edits))
  const rendered = await loadEditingImage(svgDataUrl)
  const sourceWidth = image.width ?? rendered.naturalWidth
  const sourceHeight = image.height ?? rendered.naturalHeight
  const scale = Math.min(1, PREVIEW_EDGE / Math.max(sourceWidth, sourceHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(sourceWidth * scale))
  canvas.height = Math.max(1, Math.round(sourceHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas not supported')
  context.drawImage(rendered, 0, 0, canvas.width, canvas.height)

  return saveDerivedImage({
    source: image, dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height,
    title: `Text angepasst · ${image.prompt}`, kind: 'vector', hasAlpha: image.hasAlpha, svgDataUrl,
  })
}

const VECTORIZE_PROMPT = 'Rebuild [Image 1] as a layered SVG with live, editable text layers for every piece of copy, each in the closest standard web-available typeface. Keep photographs on their own image layers and rebuild flat colour fields, panels and graphic shapes as vector shapes. Preserve layout, colours, wording and spelling exactly. No additional text.'

/**
 * The paid request that rebuilds a flat image as a layered SVG with live text.
 * A structured rebuild by the model, not a pixel trace. UI and MCP both use it.
 */
export async function prepareVectorize(image: GalleryImage): Promise<GenerateOptions> {
  const source = await inspectSource(image)
  return {
    prompt: `Vektor · ${image.prompt}`,
    apiPrompt: VECTORIZE_PROMPT,
    output: 'vector',
    aspectRatio: aspectRatioForSource(source.width, source.height),
    resolution: resolutionTierOf(source.width, source.height) === '1K' ? '1K' : '2K',
    imageCount: 1,
    thinkingLevel: 'high',
    attachments: [image.filePath],
    labeledAttachments: [{ label: 'Image 1', images: [image.filePath] }],
    parentImageId: image.id,
    workspaceId: image.workspaceId ?? null,
    projectId: image.projectId,
    thumbnailStyle: image.thumbnailStyle, thumbnailCompositing: image.thumbnailCompositing, faceFidelity: image.faceFidelity,
    isLogo: image.isLogo, logoStyle: image.logoStyle,
    printFormat: image.printFormat, printStyle: image.printStyle,
    editOf: image.isPrint ? 'print' : undefined,
  }
}
