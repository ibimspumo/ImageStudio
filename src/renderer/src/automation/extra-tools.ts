import { logger } from '../lib/logger'
import { PRINT_FORMATS, type PrintFormat } from '../../../shared/print-prompt'
import { AVAILABLE_MODELS, type FalAspectRatio, type FalResolution, type ThinkingLevel } from '../../../shared/image-models'
import { useGalleryFilterStore } from '../stores/gallery-filter-store'
import { useGalleryStore } from '../stores/gallery-store'
import { useCanvasStore, type CanvasTool } from '../stores/canvas-store'
import { importMediaToGallery } from '../lib/media-actions'
import { canvasRenderTools, executeCanvasRenderCommand, getCanvasRenderer } from '../lib/canvas-automation'
import { buildCanvasExpertRequest, prepareCanvasSketch, buildCanvasPrompt, CANVAS_SKETCH_REFERENCE_LABEL } from '../lib/canvas-generation'
import { object, str, bool, choice, integer, array } from './schema'
import { type RegisterTool, type AutomationContext, requireItem, requireKey, prepareGeneration, estimateGeneration, imageSummary } from './tools'

const model = AVAILABLE_MODELS[0]
const MEDIA_FILES = ['image', 'svg'] as const
const DATE_RANGES = ['today', 'week', 'month', 'all'] as const
type DateRange = (typeof DATE_RANGES)[number]
type MediaFile = (typeof MEDIA_FILES)[number]

/** The file of a gallery entry to hand out: the image itself or the editable SVG of a vector result. */
function mediaFile(id: string, file: MediaFile = 'image'): { id: string; prompt: string; filePath: string } {
  const item = requireItem(useGalleryStore.getState().images, id, 'Media')
  if (!item.filePath || item.isLoading) throw new Error('Media is not complete')
  if (file === 'image') return { id: item.id, prompt: item.prompt, filePath: item.filePath }
  if (!item.svgPath) throw new Error('This image has no SVG. Only vector results have one (svgPath in list_images).')
  return { id: item.id, prompt: item.prompt, filePath: item.svgPath }
}

export function registerExtraTools(add: RegisterTool, context: AutomationContext): void {
  add<{ query?: string; dateRange?: DateRange; sortBy?: 'newest' | 'oldest'; favoritesOnly?: boolean; tags?: string[]; clear?: boolean }>('gallery_filters', 'Read or update the search and filters of the top bar, which narrow the pictures shown in every overview: search text (query), favourites only, sort order, date range and tags (a picture must carry one of them). Omitted fields remain unchanged; an empty tags array clears the tag filter; clear resets search, filters and sort order first, like the reset button of the search field. Returns the filters as they are now.', object({ query: str('Matches prompt text and tags.'), dateRange: choice(DATE_RANGES, 'all removes the date filter.'), sortBy: choice(['newest', 'oldest']), favoritesOnly: bool, tags: array(str(), 100), clear: bool }), args => {
    const filters = useGalleryFilterStore.getState()
    if (args.clear) filters.clearFilters()
    if (args.query !== undefined) filters.setSearchQuery(args.query)
    if (args.dateRange) filters.setFilterDateRange(args.dateRange === 'all' ? null : args.dateRange)
    if (args.sortBy) filters.setSortBy(args.sortBy)
    if (args.favoritesOnly !== undefined) filters.setFavoritesOnly(args.favoritesOnly)
    if (args.tags) filters.setFilterTags(args.tags)
    const now = useGalleryFilterStore.getState()
    return { query: now.searchQuery, dateRange: now.filterDateRange ?? 'all', sortBy: now.sortBy, favoritesOnly: now.favoritesOnly, tags: now.filterTags }
  })
  add<{ action: string }>('app_updates', 'Inspect/check/download/install/reveal app updates using the same updater and live status as Settings. status is read-only; check contacts the release service; download starts transferring the available update without provider charges and returns immediately; poll action=status for downloading, downloaded or error. Only one updater operation runs at a time. Status includes state, versions, progress (percent), transferred/total bytes, bytesPerSecond, errors, downloadPath, canInstall, installMode and optional installReason (manual fallback explanation). replace-app stages and replaces a writable macOS app; installing means the helper is waiting for the app to quit. Check first, download when available, then inspect status; install requires a downloaded update with canInstall=true. install may quit/restart ImageStudio and disconnect MCP, or open an installer depending on installMode; reconnect after relaunch. Only install when the user has requested installation. reveal opens the downloaded artifact in the file manager. Failed install/reveal returns an actionable tool error.', object({ action: choice(['status', 'check', 'download', 'install', 'reveal']) }, ['action']), async ({ action }) => {
    if (action === 'status') return window.api.getUpdateStatus()
    if (action === 'check') return window.api.checkForUpdates()
    if (action === 'download') {
      // The shared main-process updater catches provider/network failures into
      // its live status. Do not hold the MCP transport open for the transfer.
      void window.api.downloadUpdate().catch(error => logger.error('Updater', 'Download IPC failed; inspect updater status or reconnect', error))
      return { ...await window.api.getUpdateStatus(), operation: 'download', poll: 'app_updates action=status' }
    }
    const result = action === 'install' ? await window.api.installUpdate() : await window.api.revealUpdate()
    if (!result.success) throw new Error(result.error || `Update ${action} failed. Inspect app_updates action=status and retry when ready.`)
    return result
  })
  add<{ source: string; name?: string; workspaceId?: string; projectId?: string; importMode?: 'print'; printFormat?: PrintFormat }>('import_media', 'Import an image (PNG, JPEG, GIF or WebP) from an absolute local file path or HTTP(S) URL into the live gallery. Returns a stable gallery ID usable as a generation reference and as the source of image_edit, image_cutout, image_layers, image_map and image_upscale. The file is copied into app storage. importMode=print classifies it as Print artwork; printFormat optionally sets its intended trim format, otherwise the saved Print format applies. Actual dimensions and MIME type are inspected; nothing is resized. Local and free.', object({ source: { ...str(), maxLength: 30000000 }, name: str(), workspaceId: str(), projectId: str(), importMode: choice(['print']), printFormat: choice(PRINT_FORMATS.map(format => format.id)) }, ['source']), async args => imageSummary(await importMediaToGallery(args)))
  add<{ id: string; destination: string; overwrite?: boolean; file?: MediaFile }>('export_media', 'Copy a gallery file to an explicit absolute destination path without opening a dialog. Preserves the original bytes. file=svg copies the editable layered SVG of a vector result instead of its flat preview; the destination should then end in .svg. Use image_export for resized/formatted image exports.', object({ id: str(), destination: str(), overwrite: bool, file: choice(MEDIA_FILES) }, ['id', 'destination']), async args => {
    const media = mediaFile(args.id, args.file)
    return window.api.automationExportMedia({ filePath: media.filePath, destination: args.destination, overwrite: args.overwrite })
  })
  add<{ id: string; file?: MediaFile }>('read_media', 'Return a completed gallery file as a native MCP resource link with local file URI, MIME type, path and size. file=svg links the editable layered SVG of a vector result (image/svg+xml). Display support depends on the client; read_image embeds image pixels instead.', object({ id: str(), file: choice(MEDIA_FILES) }, ['id']), async args => {
    const item = mediaFile(args.id, args.file)
    const media = await window.api.automationReadMedia({ filePath: item.filePath })
    return { content: [{ type: 'text', text: JSON.stringify({ id: item.id, ...media }) }, { type: 'resource_link', uri: media.uri, name: item.filePath.split(/[/\\]/).pop() ?? item.id, mimeType: media.mimeType, size: media.size, description: item.prompt }] }
  }, true)
  add<{ ids: string[]; timeoutMs?: number }>('wait_for_jobs', 'Wait up to 20 seconds for all selected gallery jobs to stop running, returning current metadata even on timeout. Use repeated calls for long jobs. Does not cancel or retry jobs. A tool job that returned fewer files than announced removes its surplus entries; their IDs come back in dropped.', object({ ids: { ...array(str(), 64), minItems: 1 }, timeoutMs: integer(0, 20000) }, ['ids']), async args => {
    for (const id of args.ids) requireItem(useGalleryStore.getState().images, id, 'Job')
    const running = () => useGalleryStore.getState().images.some(image => args.ids.includes(image.id) && image.isLoading)
    const timeoutMs = args.timeoutMs ?? 10000
    if (running() && timeoutMs > 0) {
      await new Promise<void>(resolve => {
        const finish = () => { clearTimeout(timer); unsubscribe(); resolve() }
        const unsubscribe = useGalleryStore.subscribe(() => { if (!running()) finish() })
        const timer = setTimeout(finish, timeoutMs)
      })
    }
    const images = useGalleryStore.getState().images
    const jobs = images.filter(image => args.ids.includes(image.id)).map(imageSummary)
    return { completed: jobs.every(job => job.status !== 'running'), jobs, dropped: args.ids.filter(id => !images.some(image => image.id === id)) }
  }, true)

  for (const tool of canvasRenderTools) add(tool.name, tool.description, tool.inputSchema, (args: Record<string, unknown>) => executeCanvasRenderCommand(tool.name, args), tool.readOnly ?? tool.name === 'canvas_export')
  add('get_canvas', 'Inspect live canvas size, layers, tools, expert prompts and reference counts. Canvas pixels are available through canvas_export.', object({}), () => {
    const state = useCanvasStore.getState()
    return Object.fromEntries(Object.entries(state).filter(([, value]) => typeof value !== 'function').map(([key, value]) => {
      if (key === 'generalAttachments') return [key, { count: state.generalAttachments.length }]
      if (key === 'colorMappings') return [key, state.colorMappings.map(({ attachments, ...mapping }) => ({ ...mapping, attachmentCount: attachments.length }))]
      if (key === 'collectionsByField') return [key, Object.fromEntries(Object.entries(state.collectionsByField).map(([field, collections]) => [field, collections.map(({ images, ...c }) => ({ ...c, imageCount: images.length }))]))]
      return [key, value]
    }))
  }, true)
  add<{ mode?: 'simple' | 'expert'; aspectRatio?: FalAspectRatio; tool?: CanvasTool; brushColor?: string; brushSize?: number; eraserSize?: number; shapeFill?: boolean; generalPrompt?: string; resolution?: FalResolution; imageCount?: number }>('update_canvas', 'Update actual canvas tools, dimensions, mode, general prompt and expert generation defaults. aspectRatio is one of the model presets and resizes the sketch canvas; auto keeps a square canvas and lets the model choose the frame of the result.', object({ mode: choice(['simple', 'expert']), aspectRatio: choice(model.aspectRatios), tool: choice(['brush', 'eraser', 'rectangle', 'circle', 'line']), brushColor: str(), brushSize: integer(1, 100), eraserSize: integer(1, 100), shapeFill: bool, generalPrompt: str(), resolution: choice(model.resolutions), imageCount: integer(1, model.maxImagesPerRequest) }), args => {
    const state = useCanvasStore.getState()
    if (args.brushColor && !CSS.supports('color', args.brushColor)) throw new Error('Invalid CSS color')
    if (args.mode) state.setMode(args.mode)
    if (args.aspectRatio) state.setAspectRatio(args.aspectRatio)
    if (args.tool) state.setTool(args.tool)
    if (args.brushColor) state.setBrushColor(args.brushColor)
    if (args.brushSize !== undefined) state.setBrushSize(args.brushSize)
    if (args.eraserSize !== undefined) state.setEraserSize(args.eraserSize)
    if (args.shapeFill !== undefined) state.setShapeFill(args.shapeFill)
    if (args.generalPrompt !== undefined) state.setGeneralPrompt(args.generalPrompt)
    if (args.resolution) state.setExpertResolution(args.resolution)
    if (args.imageCount) state.setExpertImageCount(args.imageCount)
    return { updated: Object.keys(args) }
  })
  add<{ action: string; id?: string; name?: string; opacity?: number; fromIndex?: number; toIndex?: number }>('canvas_layers', 'Add/remove/rename/select/show/hide/reorder the layers of the sketch canvas, or set their opacity. At least one and at most eight layers are retained. These are drawing layers of the canvas; the layers of an image_layers result are arranged with layer_stack.', object({ action: choice(['add', 'remove', 'rename', 'select', 'toggle_visibility', 'opacity', 'reorder']), id: str(), name: str(), opacity: { type: 'number', minimum: 0, maximum: 1 }, fromIndex: integer(0, 7), toIndex: integer(0, 7) }, ['action']), args => {
    const state = useCanvasStore.getState()
    if (args.action === 'add') { if (state.layers.length >= 8) throw new Error('Maximum of 8 canvas layers'); state.addLayer() }
    else if (args.action === 'reorder') {
      if (args.fromIndex === undefined || args.toIndex === undefined || !state.layers[args.fromIndex] || !state.layers[args.toIndex]) throw new Error('fromIndex and toIndex must identify existing layers')
      state.reorderLayers(args.fromIndex, args.toIndex)
    } else {
      const layer = requireItem(state.layers, args.id, 'Layer')
      if (args.action === 'remove') { if (state.layers.length === 1) throw new Error('Cannot remove the final layer'); state.removeLayer(layer.id) }
      if (args.action === 'rename') { if (!args.name?.trim()) throw new Error('name is required'); state.renameLayer(layer.id, args.name) }
      if (args.action === 'select') state.setActiveLayer(layer.id)
      if (args.action === 'toggle_visibility') state.toggleLayerVisibility(layer.id)
      if (args.action === 'opacity') { if (args.opacity === undefined) throw new Error('opacity is required'); state.setLayerOpacity(layer.id, args.opacity) }
    }
    return { layers: useCanvasStore.getState().layers, activeLayerId: useCanvasStore.getState().activeLayerId }
  })
  add<{ prompt?: string; resolution?: FalResolution; imageCount?: number; thinkingLevel?: ThinkingLevel }>('canvas_generate', 'PAID: generate from the actual live canvas using the shared simple/expert composers; the sketch goes along as the first reference. Expert mode uses the configured colour mappings and references; simple mode needs prompt. Returns gallery job IDs immediately with a list-price estimate.', object({ prompt: str(), resolution: choice(model.resolutions), imageCount: integer(1, model.maxImagesPerRequest), thinkingLevel: choice(model.thinkingLevels) }), async args => {
    requireKey()
    const renderer = await getCanvasRenderer(), state = useCanvasStore.getState()
    const canvasBase64 = renderer.exportComposite()
    if (!canvasBase64) throw new Error('Canvas cannot be exported')
    if (state.mode === 'expert') {
      const options = { ...await buildCanvasExpertRequest({ canvasBase64, colorMappings: state.colorMappings, generalPrompt: args.prompt ?? state.generalPrompt, generalAttachments: state.generalAttachments, collectionsByField: state.collectionsByField, aspectRatio: state.aspectRatio, resolution: args.resolution ?? state.expertResolution, imageCount: args.imageCount ?? state.expertImageCount }), thinkingLevel: args.thinkingLevel }
      return { jobIds: context.generate(options), status: 'running', ...estimateGeneration(options) }
    }
    if (!args.prompt?.trim()) throw new Error('prompt is required in simple mode; use generate_draft for the visible canvas prompt')
    const options = await prepareGeneration({ ...args, prompt: args.prompt, aspectRatio: state.aspectRatio })
    const sketch = await prepareCanvasSketch(canvasBase64)
    options.apiPrompt = buildCanvasPrompt(options.prompt, false)
    options.prompt = `Canvas: ${args.prompt}`
    options.attachments = [sketch.compressedCanvas]
    options.labeledAttachments = [{ label: CANVAS_SKETCH_REFERENCE_LABEL, images: [sketch.compressedCanvas] }]
    options.canvasSketchPath = sketch.canvasSketchPath
    return { jobIds: context.generate(options), status: 'running', ...estimateGeneration(options) }
  })
}
