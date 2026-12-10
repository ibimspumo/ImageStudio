import { toDisplayUrl, useGalleryStore, type GalleryImage } from '../stores/gallery-store'
import { useSettingsStore } from '../stores/settings-store'
import { useCropStore } from '../stores/crop-store'
import { useLayerStackStore, resolveStack, layersOfSet, DEFAULT_PLACEMENT, LAYER_SCALE, type LayerPlacement } from '../stores/layer-stack-store'
import { saveArrangedStack } from '../lib/layer-compose'
import { prepareVectorize, readVectorTexts, saveVectorEdits, type VectorTextEdit } from '../lib/vector-text'
import { AVAILABLE_MODELS, NB3_ENDPOINTS, aspectRatioForSource, resolutionTierOf } from '../../../shared/image-models'
import {
  buildJobInput, normalizeJob, CUTOUT_PLACEMENTS, JOB_LABELS, LAYER_COUNT, MAP_TASKS, MAP_TASK_LABELS, MAX_CUTOUT_OBJECTS, UPSCALE_RESOLUTIONS,
  type CutoutJob, type ImageToolKind, type LayersJob, type MapJob, type UpscaleJob,
} from '../../../shared/image-jobs'
import { THUMBNAIL_EXPORT_SIZE } from '../../../shared/thumbnail-prompt'
import { EDIT_ASPECT_RATIOS, ZOOM_LEVELS, maskEdit, objectEdit, prepareImageEdit, readEditingImage, cropReference, loadEditingImage, type ImageEdit } from '../lib/image-editing'
import { pinEdit, type Pin } from '../lib/markers'
import { WORKBENCH_TOOLS, WORKBENCH_TOOL_LABELS, type WorkbenchTool } from '../lib/workbench'
import { inspectSource, prepareImageTool, type PreparedTool, type ToolRequest } from '../lib/image-tools'
import { convertImage, renderThumbnailExport, type ExportFormat } from '../lib/image-export'
import { object, str, choice, integer, bool, array, type Schema } from './schema'
import { UPLOAD_NOTE, describeRequest, estimateGeneration, imageSummary, listPriceEstimate, mcpImage, requireItem, requireKey, type AutomationContext, type RegisterTool } from './tools'

const model = AVAILABLE_MODELS[0]
const imageIdSchema = str('Completed gallery image ID; use list_images to discover IDs')
const markupSchema = { ...str('Completed gallery image ID or image data URL.'), maxLength: 30000000 }
const coordinate: Schema = { type: 'number', minimum: 0, maximum: 65536 }
const fraction: Schema = { type: 'number', minimum: 0, maximum: 1 }
const positiveDimension: Schema = { type: 'number', minimum: 1, maximum: 65536 }
const number: Schema = { type: 'number' }
const TOOL_KINDS = ['upscale', 'cutout', 'layers', 'map'] as const satisfies readonly ImageToolKind[]
const EDIT_OPERATIONS = ['edit', 'zoom_out', 'aspect_ratio', 'blend'] as const satisfies readonly ImageEdit['operation'][]
const EXPORT_MAX_BYTES = 2_000_000

export const MARKUP_CONVENTIONS = {
  pins: 'Places on the picture as [{ x, y, note }]: x and y are fractions (0–1) of its width and height from the top-left corner, note says what should change there. The app draws numbered markers on a copy of the picture and writes one instruction line per pin; the markers are not part of the result.',
  maskImage: 'Binary PNG in exactly the pixel size of the source image: white areas may change, black areas are kept pixel-identical. What is under the white area is removed and the area closed, or with replacement filled with what you describe. A masked edit of a large source is rendered at a lower resolution tier to keep the mask aligned; preview_image_edit shows which.',
  markedImage: 'Your own copy of the source image with a bold drawn mark (circle, arrow, scribble) on the area to work on, instead of pins. The marks only point; they are not part of the result.',
  sources: 'maskImage and markedImage take a completed gallery image ID or a PNG/JPEG/WebP data URL. Import files and URLs with import_media first. One request takes pins, a mask or a marked image, never two of them.',
}

/** What each tool of the editor is, and how the same thing is done through MCP. */
const WORKBENCH_GUIDE: Record<WorkbenchTool, { does: string; mcp: string }> = {
  view: { does: 'The picture with a field below it: describe a change, the result replaces the picture and joins its versions.', mcp: 'image_edit operation=edit instruction' },
  edit: { does: 'Click-to-pin changes: click places on the picture and write what should change there; all pins go out as one request.', mcp: 'image_edit operation=edit pins' },
  layers: { does: 'Select: the detected objects of the picture as hotspots; move, scale, recolour (hue), hide or restack them, or change one by description. Without a layer set it offers to detect the objects.', mcp: 'image_layers, then layer_stack place/shift/save; image_edit object+instruction or operation=blend on the saved image' },
  erase: { does: 'Paint a mask over what should go; it is removed, or replaced by what you describe.', mcp: 'image_edit operation=edit maskImage, optionally replacement' },
  cutout: { does: 'Lift named objects, or the main subject, out onto real transparency.', mcp: 'image_cutout' },
  depth: { does: 'Depth and light: tilt the picture as a space, set a light, move the focus. Computes a depth and a normal map once.', mcp: 'image_map task=metric_depth and task=surface_normals; the look itself is uiOnly.depthAndLight' },
  vector: { does: 'Text: change wording, colour and typeface of the live text of an SVG locally, or rebuild a flat picture as SVG first.', mcp: 'vector_text, image_vectorize' },
  format: { does: 'Change size: re-frame to another aspect ratio or show the scene from further away; the scene is extended, not cropped.', mcp: 'image_edit operation=aspect_ratio or operation=zoom_out' },
  upscale: { does: 'Raise the resolution to 2K, 4K or 8K without changing the picture.', mcp: 'image_upscale' },
  info: { does: '"Mehr": the door to the remaining tools (cutout, vector, upscale) plus prompt, facts, source image, tags and the segment map.', mcp: 'generation_details, update_image tags, image_map task=instance_segmentation, and the tools named above' },
}
export const workbenchToolHelp = (tool: WorkbenchTool): string => `${tool} = ${WORKBENCH_GUIDE[tool].does}`
export function workbenchCatalog() {
  return {
    tools: WORKBENCH_TOOLS,
    guide: Object.fromEntries(WORKBENCH_TOOLS.map(tool => [tool, { label: WORKBENCH_TOOL_LABELS[tool], ...WORKBENCH_GUIDE[tool] }])),
    open: 'navigate target=workbench id=<image ID> tool=<tool> shows the image with that tool in the app window; get_status.view reports workbenchImageId and workbenchTool.',
  }
}

/** What only one of the two interfaces can do. Named here so discovery never claims more than exists. */
export const PARITY_GAPS = {
  uiOnly: {
    depthAndLight: 'Setting and saving a depth and light look (tilt, own light, focus) renders with WebGL in the app window. MCP can compute the maps (image_map) and open the view (navigate target=workbench tool=depth), but cannot set the look or save its picture.',
  },
  mcpOnly: {
    enqueue: 'The app window shows, starts, pauses and clears the image queue under activity, but has no control that adds a request to it; enqueue is the only way in.',
  },
}
/** The options of each tool, exactly the fields of its job in shared/image-jobs.ts. */
const TOOL_FIELDS: Record<ImageToolKind, { fields: Record<string, Schema>; required: string[] }> = {
  upscale: {
    fields: { resolution: choice(UPSCALE_RESOLUTIONS, 'Target tier. It must be above the tier of the source, and 8K needs a source of at least 2K.'), outputFormat: choice(model.outputFormats) },
    required: ['resolution'],
  },
  cutout: {
    fields: {
      objects: array(str('What to cut out, e.g. "the red car".'), MAX_CUTOUT_OBJECTS),
      placement: choice(CUTOUT_PLACEMENTS, 'original keeps each object at its position and size on a canvas the size of the source; centered crops to the object.'),
    },
    required: [],
  },
  layers: {
    fields: {
      layers: { ...array(str('What this layer holds.'), LAYER_COUNT.max), minItems: LAYER_COUNT.min, description: `Describe ${LAYER_COUNT.min} to ${LAYER_COUNT.max} layers, background first. Overrides numLayers.` },
      numLayers: { ...integer(LAYER_COUNT.min, LAYER_COUNT.max), description: 'Let the model decide what goes on each layer.' },
    },
    required: [],
  },
  map: {
    fields: {
      task: choice(MAP_TASKS, MAP_TASKS.map(task => `${task} = ${MAP_TASK_LABELS[task]}`).join(', ')),
      target: str('Object category for instance_segmentation, e.g. "person". Not allowed for the other tasks.'),
    },
    required: ['task'],
  },
}

interface ToolArgs { imageId: string; [option: string]: unknown }
const EDIT_FIELDS = ['instruction', 'pins', 'maskImage', 'replacement', 'markedImage', 'object', 'factor', 'aspectRatio'] as const
interface EditArgs { imageId: string; operation: ImageEdit['operation']; instruction?: string; pins?: Pin[]; maskImage?: string; replacement?: string; markedImage?: string; object?: string; factor?: number; aspectRatio?: string }
interface StackArgs { action: 'get' | 'place' | 'shift' | 'reset' | 'save'; setId?: string; imageId?: string; x?: number; y?: number; scale?: number; hue?: number; visible?: boolean; direction?: 'up' | 'down' }

function sourceImage(imageId: string): GalleryImage {
  const image = requireItem(useGalleryStore.getState().images, imageId, 'Image')
  if (image.isLoading || image.error || !image.filePath) throw new Error('A completed image is required. Wait for the job with wait_for_jobs or choose another image from list_images.')
  return image
}
/** Provider jobs upload the original file, so the image has to exist as one. */
function sourceFile(imageId: string): GalleryImage {
  const image = sourceImage(imageId)
  if (image.filePath.startsWith('data:')) throw new Error('This image exists only as embedded data. Export it with image_export and import the file with import_media.')
  return image
}
/** A mask or marked image as something the shared pipeline reads: a file path or a data URL. */
function markupSource(value: string): string {
  if (value.startsWith('data:')) {
    if (!/^data:image\/(png|jpe?g|webp);base64,/.test(value)) throw new Error('Markup must be a PNG, JPEG or WebP data URL, or a gallery image ID.')
    return value
  }
  return sourceFile(value).filePath
}

async function pixelSize(source: string): Promise<{ width: number; height: number }> {
  if (!source.startsWith('data:')) return window.api.inspectProcessingImage(source)
  const image = await loadEditingImage(source)
  return { width: image.naturalWidth, height: image.naturalHeight }
}

function toolDefaults() {
  const sample = { source: 'pending', sourceWidth: 1024, sourceHeight: 1024 }
  const upscale = normalizeJob<UpscaleJob>({ kind: 'upscale', resolution: UPSCALE_RESOLUTIONS[0], ...sample })
  const cutout = normalizeJob<CutoutJob>({ kind: 'cutout', ...sample })
  const layers = normalizeJob<LayersJob>({ kind: 'layers', ...sample })
  const map = normalizeJob<MapJob>({ kind: 'map', task: MAP_TASKS[0], ...sample })
  return {
    upscale: { outputFormat: upscale.outputFormat },
    cutout: { placement: cutout.placement, resolution: cutout.resolution, thinkingLevel: cutout.thinkingLevel, promptWithoutObjects: cutout.prompt },
    layers: { numLayers: layers.numLayers, resolution: layers.resolution, thinkingLevel: layers.thinkingLevel },
    map: { resolution: map.resolution, thinkingLevel: map.thinkingLevel },
  }
}
/** Every tool that works on an existing image, read from the shared job definitions. */
export function imageToolCatalog() {
  const defaults = toolDefaults()
  return {
    edit: {
      tool: 'image_edit', previewTool: 'preview_image_edit', endpoint: NB3_ENDPOINTS.edit, operations: EDIT_OPERATIONS,
      waysToEdit: {
        instruction: 'Describe the change in words; everything not mentioned is kept.',
        pins: 'Changes at places on the picture, several in one request.',
        maskImage: 'An area that is removed and closed, or with replacement filled with what you describe.',
        object: 'With instruction: change only the named object, for example the label of a layer after layer_stack save.',
        markedImage: 'With instruction: your own marked copy instead of pins.',
      },
      blend: 'operation=blend makes a hand-arranged picture (layer_stack save) read as one again: light, shadows and cut-out edges are matched, nothing moves.',
      zoomFactors: ZOOM_LEVELS, aspectRatios: EDIT_ASPECT_RATIOS, markup: MARKUP_CONVENTIONS,
      result: 'One new image next to the source (parentImageId). The source goes along in full resolution as the only reference.',
    },
    upscale: {
      tool: 'image_upscale', label: JOB_LABELS.upscale, endpoint: NB3_ENDPOINTS.upsample, resolutions: UPSCALE_RESOLUTIONS, outputFormats: model.outputFormats, defaults: defaults.upscale,
      result: 'One image at the target tier. No prompt.',
    },
    cutout: {
      tool: 'image_cutout', label: JOB_LABELS.cutout, endpoint: NB3_ENDPOINTS.segment, placements: CUTOUT_PLACEMENTS, maxObjects: MAX_CUTOUT_OBJECTS, defaults: defaults.cutout,
      result: 'One transparent PNG per named object; a single one of the main subject when no object is named.',
    },
    layers: {
      tool: 'image_layers', label: JOB_LABELS.layers, endpoint: NB3_ENDPOINTS.layerDecomposition, layerCount: LAYER_COUNT, defaults: defaults.layers,
      result: 'Registered full-canvas PNGs sharing one setId: a repainted background (index 0), then transparent foreground layers. Building blocks: arrange them with layer_stack.',
    },
    map: {
      tool: 'image_map', label: JOB_LABELS.map, endpoint: NB3_ENDPOINTS.densePerception, tasks: MAP_TASKS.map(task => ({ id: task, label: MAP_TASK_LABELS[task] })), defaults: defaults.map,
      result: 'One pixel-aligned map. A building block of its source image.',
    },
    previewTool: 'preview_image_tool',
    layerStack: {
      tool: 'layer_stack', actions: ['get', 'place', 'shift', 'reset', 'save'], defaultPlacement: DEFAULT_PLACEMENT, scale: LAYER_SCALE,
      placement: 'x and y move a layer by a fraction of the canvas width and height (0.1 = a tenth to the right/down). scale resizes it around the centre of its visible content. hue recolours it by rotating its colours, in degrees; values wrap into 0–359 and 0 keeps the colours. visible hides it from the saved result.',
    },
  }
}

function toolRequest(kind: ImageToolKind, source: GalleryImage, { imageId: _id, ...options }: ToolArgs): ToolRequest {
  const allowed = TOOL_FIELDS[kind]
  for (const key of Object.keys(options)) if (!Object.hasOwn(allowed.fields, key)) throw new Error(`${key} is not an option of ${kind}. Its options are: ${Object.keys(allowed.fields).join(', ')}.`)
  for (const key of allowed.required) if (options[key] === undefined) throw new Error(`${key} is required for ${kind}.`)
  if (kind === 'upscale' && options.outputFormat === 'jpeg' && source.hasAlpha) throw new Error('This image has transparency, which JPEG cannot store. Choose outputFormat png or webp.')
  return { kind, ...options } as ToolRequest
}
function describeTool(prepared: PreparedTool) {
  const { job } = prepared
  const { endpoint, input } = buildJobInput(job, { source: 'upload://source' })
  return {
    imageId: prepared.source.id, tool: job.kind, label: JOB_LABELS[job.kind],
    source: { width: job.sourceWidth, height: job.sourceHeight, resolutionTier: resolutionTierOf(job.sourceWidth, job.sourceHeight) },
    outputs: prepared.outputs,
    request: { endpoint, input }, uploads: UPLOAD_NOTE,
    ...listPriceEstimate(prepared.estimatedCost),
  }
}
function started(jobIds: string[], details: Record<string, unknown>) {
  if (!jobIds.length) throw new Error('The job did not start.')
  const setId = useGalleryStore.getState().images.find(image => image.id === jobIds[0])?.derivation?.setId
  return { jobIds, ...(setId ? { setId } : {}), status: 'running', ...details, next: 'Poll get_status or wait_for_jobs; read_image shows a finished result. The source image is kept.' }
}

async function requestedEdit(source: GalleryImage, args: EditArgs): Promise<ImageEdit> {
  const given = EDIT_FIELDS.filter(key => args[key] !== undefined)
  const only = (allowed: readonly (typeof EDIT_FIELDS)[number][], context: string): void => {
    const extra = given.filter(key => !allowed.includes(key))
    if (extra.length) throw new Error(`${extra.join(', ')} ${extra.length === 1 ? 'does' : 'do'} not apply ${context}.`)
  }
  if (args.operation === 'blend') {
    only([], 'to operation=blend; it takes imageId alone')
    return { operation: 'blend' }
  }
  if (args.operation === 'zoom_out') {
    only(['factor'], 'to operation=zoom_out')
    if (args.factor === undefined) throw new Error(`factor is required for operation=zoom_out: ${ZOOM_LEVELS.join(', ')}.`)
    return { operation: 'zoom_out', factor: args.factor }
  }
  if (args.operation === 'aspect_ratio') {
    only(['aspectRatio'], 'to operation=aspect_ratio')
    if (args.aspectRatio === undefined) throw new Error(`aspectRatio is required for operation=aspect_ratio: ${EDIT_ASPECT_RATIOS.join(', ')}.`)
    const info = await inspectSource(source)
    if (aspectRatioForSource(info.width, info.height) === args.aspectRatio) throw new Error(`The image already is ${args.aspectRatio}. Choose another aspect ratio.`)
    return { operation: 'aspect_ratio', aspectRatio: args.aspectRatio }
  }
  only(['instruction', 'pins', 'maskImage', 'replacement', 'markedImage', 'object'], 'to operation=edit')
  if (args.pins !== undefined) {
    only(['pins'], 'together with pins; every pin carries its own note')
    if (args.pins.some(pin => !pin.note.trim())) throw new Error('Every pin needs a note: what should change at that place.')
    return pinEdit(toDisplayUrl(source.filePath), args.pins)
  }
  if (args.maskImage !== undefined) {
    only(['maskImage', 'replacement'], 'together with maskImage; pass replacement to say what goes into the masked area, or nothing to remove what is there')
    const maskImage = markupSource(args.maskImage)
    const [image, mask] = await Promise.all([inspectSource(source), pixelSize(maskImage)])
    if (mask.width !== image.width || mask.height !== image.height) throw new Error(`maskImage is ${mask.width} × ${mask.height} px but the image is ${image.width} × ${image.height} px. A mask must have exactly the size of the image.`)
    return maskEdit(source, maskImage, args.replacement)
  }
  if (args.replacement !== undefined) throw new Error('replacement needs maskImage: the area it goes into.')
  if (!args.instruction?.trim()) throw new Error('operation=edit needs one of: instruction (what should change), pins (changes at places on the picture) or maskImage (an area to remove or replace).')
  if (args.object !== undefined) {
    only(['instruction', 'object'], 'together with object')
    if (!args.object.trim()) throw new Error('object names the element to change, for example the label of a layer.')
    return objectEdit(args.object.trim(), args.instruction)
  }
  return { operation: 'edit', instruction: args.instruction, markedImage: args.markedImage === undefined ? undefined : markupSource(args.markedImage) }
}
async function editOptions(args: EditArgs) {
  const source = sourceFile(args.imageId)
  return prepareImageEdit(source, await requestedEdit(source, args))
}

function layerSet(args: StackArgs): { setId: string; layer?: GalleryImage } {
  const images = useGalleryStore.getState().images
  const layer = args.imageId === undefined ? undefined : requireItem(images, args.imageId, 'Layer')
  if (layer && layer.derivation?.kind !== 'layer') throw new Error('imageId must be a layer made by image_layers. Find layers with list_images derivedFrom=<source image ID>.')
  const setId = args.setId ?? layer?.derivation?.setId
  if (!setId) throw new Error('Pass setId or the imageId of one of its layers.')
  if (layer && layer.derivation!.setId !== setId) throw new Error('This layer belongs to a different layer set than setId.')
  const layers = layersOfSet(images, setId)
  if (!layers.length) throw new Error('This layer set has no finished layers. Wait for image_layers with wait_for_jobs, or check setId with list_images derivedFrom.')
  if (layer && !layers.some(item => item.id === layer.id)) throw new Error('This layer is not finished yet. Wait for it with wait_for_jobs.')
  return { setId, layer }
}
function stackState(setId: string) {
  const arrangement = useLayerStackStore.getState().arrangements[setId]
  const stack = resolveStack(useGalleryStore.getState().images, setId, arrangement)
  const base = stack[0].image
  return {
    setId, sourceImageId: base.parentImageId, arranged: !!arrangement,
    canvas: { width: base.width, height: base.height },
    order: 'bottom to top',
    layers: stack.map(({ image, placement }, position) => ({
      position, imageId: image.id, label: image.derivation!.label, originalIndex: image.derivation!.index,
      filePath: image.filePath, previewPath: image.previewPath, mimeType: image.mimeType, hasAlpha: !!image.hasAlpha, placement,
    })),
  }
}

async function saveDerived(dataUrl: string, extension: string): Promise<string> {
  const result = await window.api.saveImage(dataUrl, `edit-${crypto.randomUUID()}.${extension}`)
  if (!result.success || !result.filePath) throw new Error(result.error || 'Failed to save prepared image')
  return result.filePath
}

export function registerImageEditingTools(register: RegisterTool, context: Pick<AutomationContext, 'generate' | 'runTool'>): void {
  register<{ imageId: string }>('image_edit_options', 'Read-only: measure a completed image (real pixels, alpha, resolution tier, nearest aspect-ratio preset) and list what can be done with it: edit operations, which upscale targets are possible and why not, every image tool with its options and defaults, its existing layer sets, crop and export options. No upload, no charge.', object({ imageId: imageIdSchema }, ['imageId']), async ({ imageId }) => {
    const source = sourceFile(imageId)
    const info = await inspectSource(source)
    const aspectRatio = aspectRatioForSource(info.width, info.height)
    const upscaleTargets = UPSCALE_RESOLUTIONS.map(resolution => {
      try {
        normalizeJob<UpscaleJob>({ kind: 'upscale', resolution, source: source.filePath, sourceWidth: info.width, sourceHeight: info.height })
        return { resolution, available: true }
      } catch (error) {
        return { resolution, available: false, reason: error instanceof Error ? error.message : 'Not available for this image.' }
      }
    })
    const catalog = imageToolCatalog()
    const layerSets = [...new Set(useGalleryStore.getState().images.filter(image => image.parentImageId === source.id && image.derivation?.kind === 'layer').map(image => image.derivation!.setId))]
    return {
      imageId, ...info, resolutionTier: resolutionTierOf(info.width, info.height), aspectRatio,
      tools: { ...catalog, edit: { ...catalog.edit, aspectRatios: EDIT_ASPECT_RATIOS.filter(ratio => ratio !== aspectRatio) }, upscale: { ...catalog.upscale, targets: upscaleTargets } },
      layerSets,
      crop: { coordinates: 'source pixels', maxOutputDimension: 1000, format: 'jpeg', quality: 75 },
      export: { formats: model.outputFormats, qualityRange: [10, 100], defaultQuality: 92, metadataEnabled: !useSettingsStore.getState().antiDetection, svg: source.svgPath ? 'export_media file=svg' : null },
      thumbnailExport: { ...THUMBNAIL_EXPORT_SIZE, format: 'jpeg', targetMaxBytes: EXPORT_MAX_BYTES },
    }
  }, true)

  const editSchema = object({
    imageId: imageIdSchema, operation: choice(EDIT_OPERATIONS),
    instruction: str('operation=edit: what should change. Everything not mentioned stays as it is. Not used with pins or maskImage.'),
    pins: { ...array(object({ x: fraction, y: fraction, note: { ...str('What should change at this place.'), minLength: 1 } }, ['x', 'y', 'note']), 100), minItems: 1, description: `operation=edit, instead of instruction. ${MARKUP_CONVENTIONS.pins}` },
    maskImage: { ...markupSchema, description: `operation=edit, instead of instruction. ${MARKUP_CONVENTIONS.maskImage} ${markupSchema.description}` },
    replacement: str('With maskImage: what to put into the masked area, e.g. "a bunch of tulips". Omitted or empty removes what is there, including its shadow and reflection, and closes the area.'),
    object: str('operation=edit with instruction: change only this element, named as it appears in the picture, e.g. the label of a layer from layer_stack get.'),
    markedImage: { ...markupSchema, description: `operation=edit with instruction, optional. ${MARKUP_CONVENTIONS.markedImage} ${markupSchema.description}` },
    factor: { type: 'number', enum: ZOOM_LEVELS, description: 'operation=zoom_out: the existing picture ends up at about 1/factor of the frame, centred.' },
    aspectRatio: choice(EDIT_ASPECT_RATIOS, 'operation=aspect_ratio: the new frame; the scene is extended, not stretched or cropped.'),
  }, ['imageId', 'operation'])
  register<EditArgs>('preview_image_edit', 'Read-only preview of an image_edit call with the same arguments: the exact provider endpoint and payload (the source, mask and marked image appear as upload:// placeholders), the instruction the app composes from pins, a mask or an object, the resolution it runs at and the list-price estimate with its assumptions. No upload, no charge.', editSchema, async args => {
    const { attachments, labeledAttachments, maskImage, ...options } = await editOptions(args)
    return { imageId: args.imageId, operation: args.operation, options, ...await describeRequest({ ...options, attachments, labeledAttachments, maskImage }) }
  }, true)
  register<EditArgs>('image_edit', 'PAID: change an existing image with Nano Banana 3 through the same request builders as the editor in the app. operation=edit takes exactly one way of saying what changes: instruction (describe it; add object to change only one named element, or markedImage for your own marked copy), pins (changes written at places on the picture, several in one request) or maskImage (the masked area is removed and closed, or filled with replacement). operation=zoom_out shows the scene from further away. operation=aspect_ratio re-frames it to another preset. operation=blend evens out light, shadows and edges of a picture arranged with layer_stack save. Returns the gallery job ID of one new image immediately; the source is kept and linked as parentImageId. Check preview_image_edit first.', editSchema, async args => {
    requireKey()
    const options = await editOptions(args)
    return started(context.generate(options), { operation: args.operation, ...estimateGeneration(options) })
  })

  const toolDescriptions: Record<ImageToolKind, string> = {
    upscale: 'PAID: upscale a completed image to 2K, 4K or 8K with Nano Banana 3. No prompt. The target must be above the current tier of the image (image_edit_options lists the possible targets), and 8K needs a source of at least 2K.',
    cutout: `PAID: cut subjects out of a completed image onto real transparency. Name up to ${MAX_CUTOUT_OBJECTS} objects for one transparent PNG each, or none to extract the main subject.`,
    layers: `PAID: split a completed image into ${LAYER_COUNT.min}–${LAYER_COUNT.max} registered full-canvas layers: a repainted background, then transparent foreground layers. Describe the layers (background first) or give numLayers. The layers share one setId and are building blocks of the image: hidden from galleries, listed by list_images derivedFrom, arranged with layer_stack place/shift and written as a new image with layer_stack save.`,
    map: 'PAID: compute a pixel-aligned map of a completed image: metric_depth, surface_normals, or instance_segmentation of a target category. Depth and normals together feed the depth and light view of the editor (navigate target=workbench tool=depth). Maps are building blocks: hidden from galleries, listed by list_images derivedFrom.',
  }
  for (const kind of TOOL_KINDS) {
    const { fields, required } = TOOL_FIELDS[kind]
    register<ToolArgs>(`image_${kind}`, `${toolDescriptions[kind]} Uploads the original file and starts one provider request; returns the gallery job IDs immediately, one per expected file. Results keep the folder, project and mode of the source. Check preview_image_tool first for outputs and the list-price estimate.`, object({ imageId: imageIdSchema, ...fields }, ['imageId', ...required]), async args => {
      requireKey()
      const source = sourceFile(args.imageId)
      const prepared = await prepareImageTool(source, toolRequest(kind, source, args))
      const { request, uploads, ...details } = describeTool(prepared)
      return started(context.runTool(prepared), details)
    })
  }
  register<ToolArgs & { tool: ImageToolKind }>('preview_image_tool', 'Read-only preview of image_upscale, image_cutout, image_layers or image_map: validates the options against the real pixels of the image and returns the files to expect, the exact provider endpoint and payload (the source appears as an upload:// placeholder) and the list-price estimate with its assumptions. Takes tool plus the options of that tool. No upload, no charge.', object({
    imageId: imageIdSchema, tool: choice(TOOL_KINDS),
    ...Object.assign({}, ...TOOL_KINDS.map(kind => TOOL_FIELDS[kind].fields)),
  }, ['imageId', 'tool']), async ({ tool, ...args }) => {
    const source = sourceFile(args.imageId)
    return describeTool(await prepareImageTool(source, toolRequest(tool, source, args)))
  }, true)

  register<{ imageId: string }>('preview_image_vectorize', 'Read-only preview of image_vectorize: the exact provider endpoint and payload (the source appears as an upload:// placeholder), the instruction the app sends and the list-price estimate with its assumptions. No upload, no charge.', object({ imageId: imageIdSchema }, ['imageId']), async ({ imageId }) => {
    const { attachments, labeledAttachments, ...options } = await prepareVectorize(sourceFile(imageId))
    return { imageId, options, ...await describeRequest({ ...options, attachments, labeledAttachments }) }
  }, true)
  register<{ imageId: string }>('image_vectorize', `PAID: rebuild a completed flat image as a layered SVG with live, editable text, through the same request as the editor tool "${WORKBENCH_TOOL_LABELS.vector}". The model reconstructs the design; it is not a pixel trace, and proprietary typefaces become the closest standard one. Returns the gallery job ID of one new image immediately; the result has svgPath (the editable file) plus a PNG preview and can then be changed with vector_text. To create new vector artwork from a prompt use generate with result=vector instead.`, object({ imageId: imageIdSchema }, ['imageId']), async ({ imageId }) => {
    requireKey()
    const options = await prepareVectorize(sourceFile(imageId))
    return started(context.generate(options), estimateGeneration(options))
  })
  register<{ action: 'get' | 'save'; imageId: string; edits?: VectorTextEdit[] }>('vector_text', `Read or change the live text of a vector result (an image with svgPath, from generate result=vector or image_vectorize), exactly like the editor tool "${WORKBENCH_TOOL_LABELS.vector}". get lists every text element with its index, wording, fill colour, font family and font size. save applies edits (each names a text by index and sets text, fill and/or fontFamily) and stores the result as a new image with its own SVG and a freshly rendered preview; the original is kept. Local and free: no provider request.`, object({
    action: choice(['get', 'save']), imageId: imageIdSchema,
    edits: { ...array(object({ index: integer(0, 10000), text: str('New wording.'), fill: str('Any CSS colour, e.g. #1626C7.'), fontFamily: str('Font family name.') }, ['index']), 200), minItems: 1, description: 'action=save: the changes to apply.' },
  }, ['action', 'imageId']), async ({ action, imageId, edits }) => {
    const source = sourceFile(imageId)
    if (!source.svgPath) throw new Error('This image has no vector file. Use generate with result=vector for new artwork or image_vectorize to rebuild an existing image.')
    if (action === 'get') {
      if (edits) throw new Error('edits only apply to action=save.')
      return { imageId, svgPath: source.svgPath, texts: await readVectorTexts(source) }
    }
    if (!edits?.length) throw new Error('edits is required for action=save.')
    const saved = await saveVectorEdits(source, edits)
    return { saved: imageSummary(saved), texts: await readVectorTexts(saved), charge: 'None. The SVG was edited locally.' }
  })

  register<StackArgs>('layer_stack', 'Arrange the layers of one image_layers result, on the same saved arrangement the editor tool "Auswählen" shows. Identify the set by setId or by the imageId of any of its layers. get returns the stack bottom to top with each layer\'s label, file path and placement (x, y, scale, hue, visible). place sets x, y, scale, hue and/or visible of the layer imageId: x and y move it by a fraction of the canvas width and height, scale resizes it around the centre of its visible content, hue recolours it by rotating its colours in degrees; out-of-range values are clamped and hue wraps into 0–359, read the returned placement. shift moves the layer imageId one step up or down. reset restores the original order and placements. save renders the arrangement and adds it to the gallery as a new image: local and free, nothing is sent to the provider. To change one object by description, save and then call image_edit on the saved image with object=<its label> and instruction; image_edit operation=blend evens out light and edges of the saved image. Both are paid. Typical chain: generate → image_layers → layer_stack place/shift → layer_stack save.', object({
    action: choice(['get', 'place', 'shift', 'reset', 'save']),
    setId: str('Layer set ID: derivation.setId of its layers, returned by image_layers and list_images derivedFrom.'),
    imageId: str('Gallery ID of a layer. Identifies the set when setId is omitted; for place and shift it is the layer to change.'),
    x: number, y: number, scale: { ...number, description: `Clamped to ${LAYER_SCALE.min}–${LAYER_SCALE.max}.` }, hue: { ...number, description: 'Recolour the layer: hue rotation in degrees. Wraps into 0–359; 0 keeps its colours.' }, visible: bool,
    direction: choice(['up', 'down'], 'shift: up brings the layer one step toward the front.'),
  }, ['action']), async args => {
    const { setId, layer } = layerSet(args)
    const placement = Object.fromEntries((['x', 'y', 'scale', 'hue', 'visible'] as const).filter(key => args[key] !== undefined).map(key => [key, args[key]])) as Partial<LayerPlacement>
    if (args.action !== 'place' && Object.keys(placement).length) throw new Error('x, y, scale, hue and visible only apply to action=place.')
    if (args.action !== 'shift' && args.direction !== undefined) throw new Error('direction only applies to action=shift.')
    const store = useLayerStackStore.getState()
    if (args.action === 'place' || args.action === 'shift') {
      if (!layer) throw new Error(`imageId is required for action=${args.action}: the layer to change.`)
      if (args.action === 'place') {
        if (!Object.keys(placement).length) throw new Error('Pass at least one of x, y, scale, hue, visible.')
        store.place(setId, layer.id, placement)
      } else {
        if (!args.direction) throw new Error('direction is required for action=shift: up or down.')
        store.shift(setId, layer.id, args.direction === 'up' ? 1 : -1)
      }
    }
    if (args.action === 'reset') store.reset(setId)
    if (args.action === 'save') {
      const state = stackState(setId)
      if (!state.layers.some(item => item.placement.visible)) throw new Error('Every layer is hidden. Make at least one visible with action=place before saving.')
      if (!state.canvas.width || !state.canvas.height) throw new Error('The pixel size of the layers is unknown; open the set once in the app or re-run image_layers.')
      const saved = await saveArrangedStack(setId)
      return { ...state, saved: imageSummary(saved), charge: 'None. The image was composed locally.' }
    }
    return stackState(setId)
  })

  register<{ imageId: string; x: number; y: number; width: number; height: number; useAsReference?: boolean }>('image_crop', 'Crop in original image pixels using the app\'s Crop as Reference implementation (JPEG 75%, longest side up to 1000px). Returns the crop as native MCP image plus a saved path; optionally attaches it to the UI prompt. To use its saved path in a new automated generation, import_media first and use that ID as a reference. Local and free.', object({ imageId: imageIdSchema, x: coordinate, y: coordinate, width: positiveDimension, height: positiveDimension, useAsReference: bool }, ['imageId', 'x', 'y', 'width', 'height']), async args => {
    const source = sourceImage(args.imageId)
    const image = await loadEditingImage(await readEditingImage(source.filePath))
    const dataUrl = cropReference(image, args)
    const filePath = await saveDerived(dataUrl, 'jpg')
    if (args.useAsReference) useCropStore.getState().addPendingRef(dataUrl, source.id)
    return mcpImage(dataUrl, { sourceImageId: source.id, filePath, attachedToPrompt: !!args.useAsReference, mimeType: 'image/jpeg' })
  })

  register<{ imageId: string; format?: ExportFormat; quality?: number; embedMetadata?: boolean; thumbnail?: boolean; destination?: string; overwrite?: boolean }>('image_export', `Export an image with the same PNG/JPEG/WebP conversion, JPEG white background, quality and metadata controls as the UI. thumbnail=true uses the exact ${THUMBNAIL_EXPORT_SIZE.width}×${THUMBNAIL_EXPORT_SIZE.height} YouTube render and adaptive quality. With destination saves there; without it returns a prepared file path for later export_media/read_media. Anti-detection disables metadata just as in the UI. A vector result exports its flat preview here; copy its editable SVG with export_media file=svg. Local and free.`, object({ imageId: imageIdSchema, format: choice(model.outputFormats), quality: integer(10, 100), embedMetadata: bool, thumbnail: bool, destination: str('Absolute output file path with extension matching selected format'), overwrite: bool }, ['imageId']), async args => {
    const source = sourceImage(args.imageId)
    const format = args.thumbnail ? 'jpeg' : args.format ?? 'png'
    if (args.thumbnail && (args.format || args.quality !== undefined || args.embedMetadata)) throw new Error('Thumbnail export uses its own JPEG quality and no metadata; omit format, quality and embedMetadata')
    const native = !args.thumbnail && !source.filePath.startsWith('data:')
      ? await window.api.prepareImageFileExport({ filePath: source.filePath, format, quality: args.quality ?? 92 }) : null
    const original = native ? undefined : await readEditingImage(source.filePath)
    const rendered = args.thumbnail ? await renderThumbnailExport(original!) : null
    const converted = native ? null : rendered ? { dataUrl: rendered.dataUrl, sizeBytes: rendered.bytes } : await convertImage(original!, format, args.quality ?? 92)
    const extension = format === 'jpeg' ? 'jpg' : format
    if (args.destination) {
      const supplied = args.destination.split('.').pop()?.toLowerCase()
      if (!(format === 'jpeg' ? ['jpg', 'jpeg'] : [format]).includes(supplied ?? '')) throw new Error(`Destination extension must match ${format}`)
    }
    const filePath = native?.filePath ?? await saveDerived(converted!.dataUrl, extension)
    const metadata = !args.thumbnail && args.embedMetadata !== false && !useSettingsStore.getState().antiDetection ? {
      prompt: source.prompt, model: source.model, aspectRatio: source.aspectRatio, resolution: source.resolution,
      ...(source.seed != null ? { seed: String(source.seed) } : {}), ...(source.negativePrompt ? { negativePrompt: source.negativePrompt } : {}), timestamp: new Date(source.timestamp).toISOString(),
    } : undefined
    const exported = args.destination ? await window.api.automationExportMedia({ filePath, destination: args.destination, overwrite: args.overwrite, metadata }) : undefined
    return { filePath: exported?.filePath ?? filePath, sizeBytes: exported?.size ?? native?.sizeBytes ?? converted!.sizeBytes, format, mimeType: `image/${format}`, metadata: metadata ?? null, metadataEmbedded: !!exported && !!metadata && format === 'png', ...(rendered ? { ...THUMBNAIL_EXPORT_SIZE, sourceWidth: rendered.sourceWidth, sourceHeight: rendered.sourceHeight, withinTargetSize: rendered.bytes <= EXPORT_MAX_BYTES } : {}), ...(!args.destination && metadata ? { note: 'Requested metadata has not been embedded by this export preparation. Pass the returned metadata to export_media when writing the destination (PNG only, matching the UI).' } : {}) }
  })
}
