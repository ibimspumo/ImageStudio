/**
 * Every request the app sends to Nano Banana 3, as one validated shape per job.
 *
 * The composer, the image workbench and the MCP tools all build these jobs and
 * the main process turns them into provider input with `buildJobInput`, so the
 * three can never disagree about a field, a limit or a default.
 */
import {
  AVAILABLE_MODELS,
  BACKGROUNDS,
  NB3_ENDPOINTS,
  NB3_PRICING,
  OUTPUT_FORMATS,
  RESOLUTIONS,
  SAFETY_TOLERANCES,
  THINKING_LEVELS,
  aspectRatioForSource,
  estimateImageCost,
  resolutionTierOf,
  resolveAspectRatio,
  type FalBackground,
  type FalResolution,
  type OutputFormat,
  type SafetyTolerance,
  type ThinkingLevel,
} from './image-models'

export interface LabeledAttachment {
  label: string
  images: string[]
}

export const MAP_TASKS = ['metric_depth', 'surface_normals', 'instance_segmentation'] as const
export type MapTask = (typeof MAP_TASKS)[number]

export const CUTOUT_PLACEMENTS = ['original', 'centered'] as const
export type CutoutPlacement = (typeof CUTOUT_PLACEMENTS)[number]

export const UPSCALE_RESOLUTIONS = ['2K', '4K', '8K'] as const
export type UpscaleResolution = (typeof UPSCALE_RESOLUTIONS)[number]

export const LAYER_COUNT = { min: 3, max: 6, default: 4 } as const
export const MAX_CUTOUT_OBJECTS = 10

/** An existing image a tool works on: its original file and measured pixels. */
export interface JobSource {
  /** Absolute file path or data URL of the original, never a compressed reference. */
  source: string
  sourceWidth: number
  sourceHeight: number
}

interface PromptedJob {
  prompt: string
  systemPrompt?: string
  aspectRatio: string
  resolution: string
  references?: LabeledAttachment[]
  seed?: number
  thinkingLevel?: ThinkingLevel
}

export interface GenerateJob extends PromptedJob {
  kind: 'generate'
  /** Binary PNG in the size of the first reference; white areas may change. */
  maskImage?: string
  /** YouTube link, http(s) video URL or a local file of at most 15 MB. */
  videoUrl?: string
  /** http(s) PDF URL or a local file of at most 15 MB. */
  pdfUrl?: string
  background?: FalBackground
  outputFormat?: OutputFormat
  webSearch?: boolean
  imageSearch?: boolean
  safetyTolerance?: SafetyTolerance
}

/** A layered SVG with live text, plus the flat preview the provider renders of it. */
export interface VectorJob extends PromptedJob {
  kind: 'vector'
}

export interface UpscaleJob extends JobSource {
  kind: 'upscale'
  resolution: UpscaleResolution
  outputFormat?: OutputFormat
}

interface ToolJob extends JobSource {
  /** Extra instruction in plain language. */
  prompt?: string
  resolution?: FalResolution
  thinkingLevel?: ThinkingLevel
  seed?: number
}

/** One transparent PNG per named object. */
export interface CutoutJob extends ToolJob {
  kind: 'cutout'
  objects?: string[]
  /** A copy of the source with a bold mark around the target. */
  markedImage?: string
  placement?: CutoutPlacement
}

/** Three to six registered full-canvas PNGs: a repainted background, then foreground layers. */
export interface LayersJob extends ToolJob {
  kind: 'layers'
  /** What each layer holds, background first. Overrides `numLayers`. */
  layers?: string[]
  numLayers?: number
}

/** A pixel-aligned depth, normal or segment map. */
export interface MapJob extends ToolJob {
  kind: 'map'
  task: MapTask
  /** Object category for `instance_segmentation`, e.g. "person". */
  target?: string
}

export type ImageJob = GenerateJob | VectorJob | UpscaleJob | CutoutJob | LayersJob | MapJob
export type ImageJobKind = ImageJob['kind']
export type ImageToolKind = Exclude<ImageJobKind, 'generate' | 'vector'>

export const JOB_LABELS: Record<ImageJobKind, string> = {
  generate: 'Bild',
  vector: 'Vektorgrafik',
  upscale: 'Upscale',
  cutout: 'Freisteller',
  layers: 'Ebenen',
  map: 'Karte',
}

export const MAP_TASK_LABELS: Record<MapTask, string> = {
  metric_depth: 'Tiefenkarte',
  surface_normals: 'Normalenkarte',
  instance_segmentation: 'Segmentkarte',
}

/** Provider defaults for the tools, which differ from plain generation. */
const TOOL_DEFAULTS: Record<Exclude<ImageToolKind, 'upscale'>, { resolution: FalResolution; thinkingLevel: ThinkingLevel }> = {
  cutout: { resolution: '2K', thinkingLevel: 'medium' },
  layers: { resolution: '2K', thinkingLevel: 'high' },
  map: { resolution: '2K', thinkingLevel: 'high' },
}

const DEFAULT_CUTOUT_PROMPT = 'Extract the main subject onto a transparent background with crisp edges and no cast shadow.'

function fail(message: string): never {
  throw new Error(message)
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], name: string): T {
  if (!(allowed as readonly unknown[]).includes(value)) fail(`${name} must be one of: ${allowed.join(', ')}.`)
  return value as T
}

function text(value: unknown, name: string): string {
  if (typeof value !== 'string') fail(`${name} must be text.`)
  return (value as string).trim()
}

function checkSource(job: JobSource): void {
  if (typeof job.source !== 'string' || !job.source) fail('source must be the original image file.')
  for (const key of ['sourceWidth', 'sourceHeight'] as const) {
    if (!Number.isSafeInteger(job[key]) || job[key] < 1) fail(`${key} must be the measured pixel size of the original image.`)
  }
}

function checkSeed(seed: unknown): void {
  if (seed !== undefined && !Number.isSafeInteger(seed)) fail('seed must be an integer.')
}

function countReferences(groups: LabeledAttachment[] | undefined): number {
  return (groups ?? []).reduce((total, group) => total + group.images.length, 0)
}

/** Validates a job and fills every default, so what is stored is what is sent. */
export function normalizeJob<T extends ImageJob>(input: T): T {
  const model = AVAILABLE_MODELS[0]
  if (!input || typeof input !== 'object') fail('An image job is required.')
  const job = { ...input } as ImageJob
  checkSeed((job as { seed?: unknown }).seed)

  if (job.kind === 'generate' || job.kind === 'vector') {
    job.prompt = text(job.prompt, 'prompt')
    if (!job.prompt) fail('prompt must not be empty.')
    if (job.systemPrompt !== undefined) job.systemPrompt = text(job.systemPrompt, 'systemPrompt')
    job.aspectRatio = resolveAspectRatio(job.aspectRatio ?? model.defaultAspectRatio)
    job.resolution = oneOf(job.resolution ?? model.defaultResolution, RESOLUTIONS, 'resolution')
    job.thinkingLevel = oneOf(job.thinkingLevel ?? model.defaultThinkingLevel, THINKING_LEVELS, 'thinkingLevel')
    const references = countReferences(job.references)
    if (references > model.maxReferenceImages) fail(`Nano Banana 3 accepts at most ${model.maxReferenceImages} reference images, got ${references}.`)
    if (job.kind === 'generate') {
      job.outputFormat = oneOf(job.outputFormat ?? 'png', OUTPUT_FORMATS, 'outputFormat')
      job.background = oneOf(job.background ?? 'auto', BACKGROUNDS, 'background')
      if (job.background === 'transparent' && job.outputFormat !== 'png') fail('A transparent background requires PNG output.')
      if (job.safetyTolerance !== undefined) oneOf(job.safetyTolerance, SAFETY_TOLERANCES, 'safetyTolerance')
      if (job.maskImage && references === 0) fail('A mask needs the image it belongs to as the first reference.')
    }
    return job as T
  }

  checkSource(job)
  if (job.kind === 'upscale') {
    job.resolution = oneOf(job.resolution, UPSCALE_RESOLUTIONS, 'resolution')
    job.outputFormat = oneOf(job.outputFormat ?? 'png', OUTPUT_FORMATS, 'outputFormat')
    const sourceTier = resolutionTierOf(job.sourceWidth, job.sourceHeight)
    if (RESOLUTIONS.indexOf(job.resolution) <= RESOLUTIONS.indexOf(sourceTier)) {
      fail(`The image already is ${sourceTier} (${job.sourceWidth} × ${job.sourceHeight} px). Choose a higher target than ${job.resolution}.`)
    }
    if (job.resolution === '8K' && sourceTier === '1K') fail('8K needs a source of at least 2K. Upscale to 2K or 4K first.')
    return job as T
  }

  const defaults = TOOL_DEFAULTS[job.kind]
  job.resolution = oneOf(job.resolution ?? defaults.resolution, RESOLUTIONS, 'resolution')
  job.thinkingLevel = oneOf(job.thinkingLevel ?? defaults.thinkingLevel, THINKING_LEVELS, 'thinkingLevel')
  if (job.prompt !== undefined) job.prompt = text(job.prompt, 'prompt')

  if (job.kind === 'cutout') {
    job.placement = oneOf(job.placement ?? 'original', CUTOUT_PLACEMENTS, 'placement')
    job.objects = (job.objects ?? []).map((item, index) => text(item, `objects[${index}]`)).filter(Boolean)
    if (job.objects.length > MAX_CUTOUT_OBJECTS) fail(`At most ${MAX_CUTOUT_OBJECTS} objects can be cut out in one request.`)
    if (!job.objects.length && !job.markedImage && !job.prompt) job.prompt = DEFAULT_CUTOUT_PROMPT
  } else if (job.kind === 'layers') {
    if (job.layers?.length) {
      job.layers = job.layers.map((item, index) => text(item, `layers[${index}]`))
      if (job.layers.some(item => !item)) fail('Every layer needs a description.')
      if (job.layers.length < LAYER_COUNT.min || job.layers.length > LAYER_COUNT.max) fail(`Describe ${LAYER_COUNT.min} to ${LAYER_COUNT.max} layers, background first.`)
      job.numLayers = job.layers.length
    } else {
      job.layers = undefined
      job.numLayers ??= LAYER_COUNT.default
      if (!Number.isInteger(job.numLayers) || job.numLayers < LAYER_COUNT.min || job.numLayers > LAYER_COUNT.max) fail(`numLayers must be ${LAYER_COUNT.min} to ${LAYER_COUNT.max}.`)
    }
  } else {
    oneOf(job.task, MAP_TASKS, 'task')
    if (job.target !== undefined) job.target = text(job.target, 'target')
    if (job.task === 'instance_segmentation' && !job.target) fail('instance_segmentation needs a target category, for example "person".')
    if (job.task !== 'instance_segmentation' && job.target) fail('target only applies to instance_segmentation.')
  }
  return job as T
}

/** How many files a job returns, which is also how many gallery entries it fills. */
export function jobOutputCount(input: ImageJob): number {
  const job = normalizeJob(input)
  if (job.kind === 'cutout') return Math.max(1, job.objects!.length)
  if (job.kind === 'layers') return job.numLayers!
  return 1
}

/** List-price estimate before sending. See `NB3_PRICING` for what is assumed. */
export function estimateJobCost(input: ImageJob): number {
  const job = normalizeJob(input)
  if (job.kind === 'generate' || job.kind === 'vector') {
    return estimateImageCost({
      resolution: job.resolution,
      thinkingLevel: job.thinkingLevel,
      inputImages: countReferences(job.references) + (job.kind === 'generate' && job.maskImage ? 1 : 0),
      textTokens: job.kind === 'vector' ? NB3_PRICING.svgTextTokens : 0,
    })
  }
  return estimateImageCost({
    resolution: job.resolution,
    count: jobOutputCount(job),
    thinkingLevel: job.kind === 'upscale' ? 'minimal' : job.thinkingLevel,
    inputImages: job.kind === 'cutout' && job.markedImage ? 2 : 1,
  })
}

export interface ResolvedJobUrls {
  /** `references` flattened in order, as provider URLs. */
  references?: string[]
  source?: string
  mask?: string
  marked?: string
  video?: string
  pdf?: string
}

/**
 * fal.ai takes one flat `image_urls` list, so labels are stated up front in the
 * order the URLs are sent. That is what lets `[Image 1]` and `[@Collection]` in
 * the prompt point at a specific picture.
 */
export function buildReferencePreamble(groups: LabeledAttachment[]): string {
  if (groups.length === 0) return ''
  const lines: string[] = []
  let index = 1
  for (const group of groups) {
    if (group.images.length === 1) lines.push(`${index++}. ${group.label}`)
    else group.images.forEach((_, i) => lines.push(`${index++}. ${group.label} — image ${i + 1} of ${group.images.length}`))
  }
  return `Reference images attached, in order:\n${lines.join('\n')}\n\nWhen the instruction below refers to a reference by name (for example [Image 1] or [@Logos]), it means the matching entry in this list.\n\n`
}

/** The exact endpoint and payload for a job. Pure, so previews and tests share it. */
export function buildJobInput(input: ImageJob, urls: ResolvedJobUrls = {}): { endpoint: string; input: Record<string, unknown>; job: ImageJob } {
  const job = normalizeJob(input)
  const payload: Record<string, unknown> = {}
  const put = (key: string, value: unknown): void => {
    if (value !== undefined && value !== '') payload[key] = value
  }

  if (job.kind === 'generate' || job.kind === 'vector') {
    const references = urls.references ?? []
    payload.prompt = buildReferencePreamble(job.references ?? []) + job.prompt
    put('system_prompt', job.systemPrompt)
    payload.aspect_ratio = job.aspectRatio
    payload.resolution = job.resolution
    payload.thinking_level = job.thinkingLevel
    put('seed', job.seed)
    if (references.length) payload.image_urls = references
    if (job.kind === 'vector') return { endpoint: NB3_ENDPOINTS.svgLayering, input: payload, job }

    payload.num_images = 1
    payload.output_format = job.outputFormat
    payload.background = job.background
    put('safety_tolerance', job.safetyTolerance)
    if (job.webSearch) payload.enable_web_search = true
    if (job.imageSearch) payload.enable_image_search = true
    put('mask_url', urls.mask)
    put('video_url', urls.video)
    put('pdf_url', urls.pdf)
    const edits = references.length > 0 || !!urls.mask || !!urls.video || !!urls.pdf
    return { endpoint: edits ? NB3_ENDPOINTS.edit : NB3_ENDPOINTS.generate, input: payload, job }
  }

  if (!urls.source) fail('The original image has not been uploaded.')
  if (job.kind === 'upscale') {
    return { endpoint: NB3_ENDPOINTS.upsample, input: { image_urls: [urls.source], resolution: job.resolution, output_format: job.outputFormat }, job }
  }

  payload.image_url = urls.source
  payload.aspect_ratio = aspectRatioForSource(job.sourceWidth, job.sourceHeight)
  payload.resolution = job.resolution
  payload.thinking_level = job.thinkingLevel
  put('prompt', job.prompt)
  put('seed', job.seed)
  if (job.kind === 'cutout') {
    payload.placement = job.placement
    if (job.objects!.length) payload.objects = job.objects
    put('marked_image_url', urls.marked)
    return { endpoint: NB3_ENDPOINTS.segment, input: payload, job }
  }
  if (job.kind === 'layers') {
    if (job.layers) payload.layers = job.layers
    else payload.num_layers = job.numLayers
    return { endpoint: NB3_ENDPOINTS.layerDecomposition, input: payload, job }
  }
  payload.task = job.task
  put('target', job.target)
  return { endpoint: NB3_ENDPOINTS.densePerception, input: payload, job }
}

export interface JobUsage {
  inputTokens: number
  outputTextTokens: number
  outputImageTokens: number
}

/** One finished file of a job, already saved to disk by the main process. */
export interface JobOutputResult {
  /** Provider request id; several outputs of one request share it. */
  id: string
  filePath: string
  previewPath?: string
  /** Editable SVG that belongs to this image (layered vector jobs). */
  svgPath?: string
  width: number
  height: number
  hasAlpha: boolean
  mimeType: string
  sizeBytes: number
  /** This output's share of the request's list price, in USD. */
  cost?: number
  usage?: JobUsage
  description?: string
  generationRequest: { endpoint: string; input: Record<string, unknown> }
}

export interface RunJobRequest {
  job: ImageJob
  /** Independent requests to run. Tools that return several files use 1. */
  count: number
  requestId: string
  apiKey: string
}
