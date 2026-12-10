import { estimateJobCost, type LabeledAttachment } from '../../../../shared/image-jobs'
import {
  AVAILABLE_MODELS,
  RESOLUTIONS,
  resolveAspectRatio,
  resolveResolution,
  type FalAspectRatio,
  type FalBackground,
  type FalResolution,
  type ThinkingLevel,
} from '../../../../shared/image-models'
import { LOGO_DEFAULT_ASPECT_RATIO } from '../../../../shared/logo-prompt'
import { DEFAULT_PRINT_FORMAT, preparePrintFormat } from '../../../../shared/print-prompt'
import { THUMBNAIL_EXPORT_SIZE, THUMBNAIL_LAYER_PLAN } from '../../../../shared/thumbnail-prompt'
import { useSettingsStore } from '../../stores/settings-store'
import type { DraftMode, DraftPatch } from '../../automation/live-drafts'

/** What a request returns: a picture, a picture on real transparency, or a layered SVG with live text. */
export const RESULTS = ['image', 'transparent', 'vector'] as const
export type ResultKind = (typeof RESULTS)[number]

/** Everything the composer decides per request, in one value. */
export interface ComposerSettings {
  aspectRatio: FalAspectRatio
  resolution: FalResolution
  imageCount: number
  thinkingLevel: ThinkingLevel
  result: ResultKind
  webSearch: boolean
  imageSearch: boolean
  seed?: number
  /** Empty means no context file. */
  videoUrl: string
  pdfUrl: string
}

/**
 * What each editor lets the user decide. The visible controls, `update_draft`
 * and `generate` all read this table, so they offer the same choices.
 */
export const MODE_FIELDS: Record<DraftMode, { format: boolean; results: readonly ResultKind[]; defaultResult: ResultKind }> = {
  image: { format: true, results: RESULTS, defaultResult: 'image' },
  canvas: { format: true, results: RESULTS, defaultResult: 'image' },
  print: { format: true, results: RESULTS, defaultResult: 'image' },
  // 16:9 at 2K on an opaque ground is what the 1920 × 1080 export needs.
  thumbnail: { format: false, results: ['image', 'vector'], defaultResult: 'image' },
  // A mark has to sit on any ground, so a logo starts on transparency.
  logo: { format: true, results: RESULTS, defaultResult: 'transparent' },
}

/** The request fields behind a result. A plain picture gets the ground of its mode: opaque for a logo, the model's choice elsewhere. */
export function resultRequest(mode: DraftMode, result: ResultKind): { output: 'image' | 'vector'; background?: FalBackground } {
  if (result === 'vector') return { output: 'vector' }
  return { output: 'image', background: result === 'transparent' ? 'transparent' : mode === 'logo' ? 'opaque' : 'auto' }
}

/** The result a stored request stood for; one the mode does not offer becomes its default. */
export function resultOfRequest(mode: DraftMode, request: { output?: 'image' | 'vector'; background?: FalBackground }): ResultKind {
  const { results, defaultResult } = MODE_FIELDS[mode]
  const result = request.output === 'vector' ? 'vector' : request.background === 'transparent' ? 'transparent' : request.background === undefined ? defaultResult : 'image'
  return results.includes(result) ? result : defaultResult
}

/** What a fresh composer starts with: the saved defaults, shaped by the mode. */
export function initialComposerSettings(mode: DraftMode): ComposerSettings {
  const saved = useSettingsStore.getState()
  return {
    aspectRatio: mode === 'logo' ? LOGO_DEFAULT_ASPECT_RATIO : resolveAspectRatio(saved.defaultAspectRatio),
    // A logo is drawn large and simple, so the smallest tier is enough; print starts at its own default.
    resolution: mode === 'logo' ? RESOLUTIONS[0] : mode === 'print' ? preparePrintFormat(saved.defaultPrintFormat ?? DEFAULT_PRINT_FORMAT).resolution : resolveResolution(saved.defaultResolution),
    imageCount: Math.min(Math.max(1, saved.defaultImageCount), AVAILABLE_MODELS[0].maxImagesPerRequest),
    thinkingLevel: saved.defaultThinkingLevel,
    result: MODE_FIELDS[mode].defaultResult,
    webSearch: false,
    imageSearch: false,
    videoUrl: '',
    pdfUrl: '',
  }
}

const MODE_DRAFT_FIELDS: Record<DraftMode, (keyof DraftPatch)[]> = {
  image: [],
  canvas: [],
  print: ['printFormat', 'printStyle', 'printMetaPrompt'],
  thumbnail: ['thumbnailStyle', 'thumbnailCompositing', 'thumbnailFollowUp'],
  logo: ['logoStyle'],
}

/** The draft fields an editor accepts; a layered SVG takes no search and no context file. */
export function draftFieldsFor(mode: DraftMode, vector: boolean): (keyof DraftPatch)[] {
  return [
    'prompt', 'imageCount', 'thinkingLevel', 'result', 'seed', 'clearSeed', 'references', 'collectionIds',
    ...(MODE_FIELDS[mode].format ? ['aspectRatio', 'resolution'] as const : []),
    ...(vector ? [] : ['webSearch', 'imageSearch', 'videoUrl', 'pdfUrl'] as const),
    ...MODE_DRAFT_FIELDS[mode],
  ]
}

function referencePlaceholders(count: number): LabeledAttachment[] | undefined {
  const sent = Math.min(count, AVAILABLE_MODELS[0].maxReferenceImages)
  return sent > 0 ? [{ label: 'references', images: Array.from({ length: sent }, () => '') }] : undefined
}

/** List-price estimate in USD for everything one click on Generate sends. */
export function estimateComposerCost(
  settings: Pick<ComposerSettings, 'result' | 'resolution' | 'thinkingLevel' | 'imageCount'>,
  referenceCount: number,
): number {
  const perImage = estimateJobCost({
    kind: settings.result === 'vector' ? 'vector' : 'generate',
    prompt: 'estimate',
    aspectRatio: 'auto',
    resolution: settings.resolution,
    thinkingLevel: settings.thinkingLevel,
    references: referencePlaceholders(referenceCount),
  })
  return perImage * settings.imageCount
}

/** List-price estimate in USD for splitting every finished thumbnail into its three layers. */
export function estimateLayersFollowUpCost(imageCount: number): number {
  return imageCount * estimateJobCost({
    kind: 'layers',
    source: 'thumbnail',
    sourceWidth: THUMBNAIL_EXPORT_SIZE.width,
    sourceHeight: THUMBNAIL_EXPORT_SIZE.height,
    layers: [...THUMBNAIL_LAYER_PLAN],
  })
}

const CONTEXT_SOURCE = /^(https?:\/\/\S+|\/.+|[A-Za-z]:[\\/].+)$/

/** A context file is an http(s) link or an absolute local path. */
export function isContextSource(value: string): boolean {
  return CONTEXT_SOURCE.test(value)
}
