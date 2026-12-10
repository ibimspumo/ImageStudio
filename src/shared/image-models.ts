/**
 * Nano Banana 3 — the one model the whole app is built on.
 *
 * Every field mirrors what fal.ai actually accepts, verified against the live
 * OpenAPI schemas at
 * `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=google/nano-banana-3[/…]`.
 * The UI and the request builder both read these values; do not add an option
 * the endpoint does not have.
 *
 * Shared by main and renderer — keep it free of Node and DOM APIs.
 */

export const NANO_BANANA_3 = 'google/nano-banana-3'

export const ASPECT_RATIOS = [
  'auto', '21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16',
  '4:1', '1:4', '8:1', '1:8',
] as const
export type FalAspectRatio = (typeof ASPECT_RATIOS)[number]

export const RESOLUTIONS = ['1K', '2K', '4K', '8K'] as const
export type FalResolution = (typeof RESOLUTIONS)[number]

export const OUTPUT_FORMATS = ['png', 'jpeg', 'webp'] as const
export type OutputFormat = (typeof OUTPUT_FORMATS)[number]

/** `transparent` returns a true RGBA PNG and is rejected for any other format. */
export const BACKGROUNDS = ['auto', 'transparent', 'opaque'] as const
export type FalBackground = (typeof BACKGROUNDS)[number]

export const THINKING_LEVELS = ['minimal', 'medium', 'high'] as const
export type ThinkingLevel = (typeof THINKING_LEVELS)[number]

export const SAFETY_TOLERANCES = ['1', '2', '3', '4', '5', '6'] as const
export type SafetyTolerance = (typeof SAFETY_TOLERANCES)[number]

/**
 * The fal.ai endpoints the app calls, by the job they do. `edit` also takes a
 * video or PDF as context, which is why `video-to-image` is not listed.
 */
export const NB3_ENDPOINTS = {
  generate: 'google/nano-banana-3',
  edit: 'google/nano-banana-3/edit',
  upsample: 'google/nano-banana-3/upsample',
  svgLayering: 'google/nano-banana-3/svg-layering',
  layerDecomposition: 'google/nano-banana-3/layer-decomposition',
  segment: 'google/nano-banana-3/segment',
  densePerception: 'google/nano-banana-3/dense-perception',
} as const

/**
 * fal.ai bills this model by token and returns the list-price total of every
 * request as `usage.cost`. The rates below only feed the estimate shown before
 * a request is sent; `thinkingTokens`, `inputImageTokens` and `svgTextTokens`
 * are assumptions, since those counts are only known afterwards. They are set to
 * what real requests reported: 210–294 text tokens at `minimal`, 381–2,299 at
 * `medium`, 7,160–8,085 at `high`, about 1,170 per input image, 5,216 for an SVG.
 */
export const NB3_PRICING = {
  inputPerMillion: 1.764,
  outputTextPerMillion: 8.823,
  outputImagePerMillion: 35.294,
  imageTokens: { '1K': 1120, '2K': 1680, '4K': 3780, '8K': 11340 } as Record<FalResolution, number>,
  thinkingTokens: { minimal: 250, medium: 700, high: 7500 } as Record<ThinkingLevel, number>,
  inputImageTokens: 1120,
  svgTextTokens: 5000,
  sources: [
    'https://fal.ai/models/google/nano-banana-3',
    'https://aistudio.google.com/docs/models/gemini-nano-banana-3',
  ],
  checkedAt: '2026-12-10',
  note: 'fal.ai list prices per 1M tokens: $1.764 input, $8.823 text/thinking output, $35.294 image output. An image is 1,120 / 1,680 / 3,780 / 11,340 output tokens at 1K / 2K / 4K / 8K. Thinking, reference and SVG text tokens are assumed until the request reports its usage.',
} as const

export interface ImageModelOption {
  id: string
  name: string
  provider: string
  description: string
  endpoint: string
  editEndpoint: string
  aspectRatios: readonly FalAspectRatio[]
  resolutions: readonly FalResolution[]
  outputFormats: readonly OutputFormat[]
  backgrounds: readonly FalBackground[]
  thinkingLevels: readonly ThinkingLevel[]
  maxReferenceImages: number
  maxImagesPerRequest: number
  /** Local video or PDF context is sent inline by fal.ai and capped there. */
  maxContextFileBytes: number
  defaultAspectRatio: FalAspectRatio
  defaultResolution: FalResolution
  defaultThinkingLevel: ThinkingLevel
  pricing: typeof NB3_PRICING
}

export const AVAILABLE_MODELS: ImageModelOption[] = [
  {
    id: NANO_BANANA_3,
    name: 'Nano Banana 3',
    provider: 'Google',
    description: 'Generates and edits images, cuts subjects out onto real transparency, splits an image into aligned layers, returns depth, normal and segment maps, builds layered SVGs with editable text and upscales to 8K.',
    endpoint: NB3_ENDPOINTS.generate,
    editEndpoint: NB3_ENDPOINTS.edit,
    aspectRatios: ASPECT_RATIOS,
    resolutions: RESOLUTIONS,
    outputFormats: OUTPUT_FORMATS,
    backgrounds: BACKGROUNDS,
    thinkingLevels: THINKING_LEVELS,
    maxReferenceImages: 14,
    maxImagesPerRequest: 4,
    maxContextFileBytes: 15 * 1024 * 1024,
    defaultAspectRatio: '1:1',
    defaultResolution: '2K',
    defaultThinkingLevel: 'medium',
    pricing: NB3_PRICING,
  },
]

export const DEFAULT_MODEL = NANO_BANANA_3

/** Media made before the move to Nano Banana 3 keep the name of what produced them. */
const HISTORICAL_MODEL_NAMES: Record<string, string> = {
  'openai/gpt-image-2.5/sunburst/text-to-image': 'GPT Image 2.5 Sunburst',
  'openai/gpt-image-2.5/flare/text-to-image': 'GPT Image 2.5 Flare',
  'openai/gpt-image-2': 'GPT Image 2',
  'fal-ai/gpt-image-1.5': 'GPT Image 1.5',
  'fal-ai/nano-banana-2': 'Nano Banana 2',
  'google/nano-banana-2-lite': 'Nano Banana 2 Lite',
  'fal-ai/nano-banana-pro': 'Nano Banana Pro',
  'topaz/upscale/image/precision': 'Topaz Precision',
  'topaz/upscale/image/transparent': 'Topaz Transparent',
  'fal-ai/bria/background/remove': 'BRIA RMBG 2.0',
  'fal-ai/kling-video/v3/standard/image-to-video': 'Kling v3 Standard',
  'fal-ai/kling-video/v3/pro/image-to-video': 'Kling v3 Pro',
  'fal-ai/bytedance/seedance/v1.5/pro/image-to-video': 'Seedance 1.5 Pro',
  imported: 'Importiert',
}

/** Every stored model id generates with Nano Banana 3 from now on. */
export function normalizeModelId(_modelId?: string | null): string {
  return NANO_BANANA_3
}

export function getModel(_modelId?: string | null): ImageModelOption {
  return AVAILABLE_MODELS[0]
}

export function getModelName(modelId: string): string {
  if (modelId === NANO_BANANA_3) return AVAILABLE_MODELS[0].name
  return HISTORICAL_MODEL_NAMES[modelId] ?? modelId
}

/** "16:9" → 1.777…; null for `auto` and unparseable input. */
export function parseRatio(ratio: string): number | null {
  if (!ratio || ratio === 'auto') return null
  const parts = ratio.split(':').map(Number)
  if (parts.length !== 2) return null
  const [w, h] = parts
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  return w / h
}

/** The preset closest to a requested ratio; `auto` when nothing parses. */
export function resolveAspectRatio(requested: string): FalAspectRatio {
  if ((ASPECT_RATIOS as readonly string[]).includes(requested)) return requested as FalAspectRatio
  const target = parseRatio(requested)
  if (target == null) return 'auto'
  let best: FalAspectRatio = '1:1'
  let bestDelta = Infinity
  for (const candidate of ASPECT_RATIOS) {
    const value = parseRatio(candidate)
    if (value == null) continue
    const delta = Math.abs(Math.log(value) - Math.log(target))
    if (delta < bestDelta) {
      bestDelta = delta
      best = candidate
    }
  }
  return best
}

/**
 * The preset an existing image should be sent with so the model keeps its
 * canvas. A source whose shape is not close to any preset goes out as `auto`,
 * because forcing the nearest preset would make the model re-frame it.
 */
export function aspectRatioForSource(width: number, height: number): FalAspectRatio {
  if (!(width > 0) || !(height > 0)) return 'auto'
  const nearest = resolveAspectRatio(`${width}:${height}`)
  const value = parseRatio(nearest)
  if (value == null) return 'auto'
  return Math.abs(Math.log(value) - Math.log(width / height)) < 0.03 ? nearest : 'auto'
}

/** Stored resolutions from older models map onto the nearest tier the model has. */
export function resolveResolution(requested: string | undefined | null): FalResolution {
  if ((RESOLUTIONS as readonly string[]).includes(requested ?? '')) return requested as FalResolution
  return requested === '0.5K' ? '1K' : AVAILABLE_MODELS[0].defaultResolution
}

const TIER_BOUNDARIES_MP: [FalResolution, number][] = [['8K', 33.5], ['4K', 8.4], ['2K', 2.1]]

/** Resolution tiers are defined by pixel area, not by the longer edge. */
export function resolutionTierOf(width: number, height: number): FalResolution {
  const megapixels = (width * height) / 1_000_000
  for (const [tier, minimum] of TIER_BOUNDARIES_MP) if (megapixels >= minimum) return tier
  return '1K'
}

export interface CostEstimateInput {
  resolution?: string
  /** Images returned by the request. */
  count?: number
  thinkingLevel?: string
  /** Images sent along: references, the source of a tool, a mask. */
  inputImages?: number
  /** Text the model writes besides images (a layered SVG). */
  textTokens?: number
}

/** List-price estimate in USD. The request's own `usage.cost` replaces it once known. */
export function estimateImageCost(input: CostEstimateInput = {}): number {
  const pricing = NB3_PRICING
  const tier = resolveResolution(input.resolution)
  const thinking = (THINKING_LEVELS as readonly string[]).includes(input.thinkingLevel ?? '')
    ? (input.thinkingLevel as ThinkingLevel)
    : AVAILABLE_MODELS[0].defaultThinkingLevel
  const imageTokens = pricing.imageTokens[tier] * (input.count ?? 1)
  const textTokens = pricing.thinkingTokens[thinking] + (input.textTokens ?? 0)
  const inputTokens = pricing.inputImageTokens * (input.inputImages ?? 0)
  return (
    (imageTokens * pricing.outputImagePerMillion +
      textTokens * pricing.outputTextPerMillion +
      inputTokens * pricing.inputPerMillion) /
    1_000_000
  )
}

/** "$0.0483" below a cent, "$0.158" above — enough digits to stay meaningful. */
export function formatCost(usd: number): string {
  if (usd <= 0) return '$0'
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(3)}`
}
