export { PRINT_FORMATS, PRINT_STYLES, DEFAULT_PRINT_FORMAT, DEFAULT_PRINT_STYLE, PRINT_OUTPUT_NOTICE, getPrintFormat, preparePrintFormat, buildPrintSystemPrompt, getPrintResolutionInfo } from '../../../shared/print-prompt'
export type { PrintFormat, PrintStyle, PrintFormatOption } from '../../../shared/print-prompt'

export {
  AVAILABLE_MODELS,
  DEFAULT_MODEL,
  NANO_BANANA_3,
  ASPECT_RATIOS,
  RESOLUTIONS,
  OUTPUT_FORMATS,
  BACKGROUNDS,
  THINKING_LEVELS,
  getModel,
  getModelName,
  normalizeModelId,
  resolveAspectRatio,
  resolveResolution,
  resolutionTierOf,
  parseRatio,
  estimateImageCost,
  formatCost,
} from '../../../shared/image-models'

export {
  LOGO_STYLES,
  LOGO_DEFAULT_ASPECT_RATIO,
  buildLogoSystemPrompt,
} from '../../../shared/logo-prompt'

export type { LogoStyle, LogoStyleOption } from '../../../shared/logo-prompt'

export {
  THUMBNAIL_STYLES,
  THUMBNAIL_ASPECT_RATIO,
  THUMBNAIL_RESOLUTION,
  THUMBNAIL_EXPORT_SIZE,
  THUMBNAIL_FOLLOW_UPS,
  THUMBNAIL_LAYER_PLAN,
  buildThumbnailSystemPrompt,
} from '../../../shared/thumbnail-prompt'

export type { ThumbnailStyle, ThumbnailStyleOption, ThumbnailFollowUp } from '../../../shared/thumbnail-prompt'

export type {
  ImageModelOption,
  CostEstimateInput,
  FalAspectRatio,
  FalResolution,
  OutputFormat,
  FalBackground,
  ThinkingLevel,
} from '../../../shared/image-models'

export type { LabeledAttachment } from '../../../shared/image-jobs'

/** What the composer offers; every value is a real Nano Banana 3 preset. */
export type AspectRatio = import('../../../shared/image-models').FalAspectRatio
export type Resolution = import('../../../shared/image-models').FalResolution

/** A reference image attached by the user (crop, file upload, drag-drop) */
export interface ImageRef {
  id: string
  name: string
  base64: string
}
