import { useCallback } from 'react'
import { buildPrintSystemPrompt, buildPrintArtworkPrompt, preparePrintFormat, DEFAULT_PRINT_FORMAT, DEFAULT_PRINT_STYLE, type PrintFormat, type PrintStyle } from '../../../shared/print-prompt'
import { THUMBNAIL_LAYER_PLAN, type ThumbnailFollowUp } from '../../../shared/thumbnail-prompt'
import { estimateJobCost, normalizeJob, type GenerateJob, type ImageJob, type LabeledAttachment, type VectorJob } from '../../../shared/image-jobs'
import { AVAILABLE_MODELS, NANO_BANANA_3, resolutionTierOf, type FalBackground, type OutputFormat, type ThinkingLevel } from '../../../shared/image-models'
import { useGalleryStore, type Derivation, type GalleryImage } from '../stores/gallery-store'
import { useSettingsStore } from '../stores/settings-store'
import { useWorkspaceStore } from '../stores/workspace-store'
import { logger } from '../lib/logger'
import { prepareForStorage } from '../lib/anti-detection'
import { readEditingImage } from '../lib/image-editing'
import { packReferencesForModel } from '../lib/reference-packing'
import { prepareImageTool, type PreparedTool } from '../lib/image-tools'

/** A prompt-driven request from the composer, the workbench or MCP. */
export interface GenerateOptions {
  prompt: string
  /** Sent to the model instead of `prompt` when the app rewrites the brief. */
  apiPrompt?: string
  /** Rules from the app (thumbnail, logo, print), delivered as `system_prompt`. */
  systemPrompt?: string
  /** `vector` returns a layered SVG with editable text plus its flat preview. */
  output?: 'image' | 'vector'
  aspectRatio: string
  resolution: string
  imageCount: number
  /** Explicit destination for automation; null means unfiled. */
  workspaceId?: string | null
  attachments?: string[]
  labeledAttachments?: LabeledAttachment[]
  /** Binary PNG matching the first reference: white may change, black is kept. */
  maskImage?: string
  /** YouTube link, video URL or local file (15 MB) the model watches as context. */
  videoUrl?: string
  /** PDF URL or local file (15 MB) the model reads as context. */
  pdfUrl?: string
  seed?: number
  thinkingLevel?: ThinkingLevel
  webSearch?: boolean
  imageSearch?: boolean
  background?: FalBackground
  outputFormat?: OutputFormat
  parentImageId?: string
  derivation?: Derivation
  canvasSketchPath?: string
  projectId?: string
  thumbnailCompositing?: boolean
  thumbnailStyle?: string
  faceFidelity?: boolean
  /** Runs on every finished image of this request; a second, separately billed job. */
  followUp?: ThumbnailFollowUp
  /**
   * An edit of existing print artwork: the result stays filed under Print, but
   * the request keeps its own instruction instead of the print design rules.
   */
  editOf?: 'print'
  isPrint?: boolean
  printFormat?: PrintFormat
  printStyle?: PrintStyle
  printMetaPrompt?: string
  isLogo?: boolean
  logoStyle?: string
}

/** The provider job a composer request becomes. Previews and estimates use the same mapping. */
export function promptJob(options: GenerateOptions, references?: LabeledAttachment[]): GenerateJob | VectorJob {
  const shared = {
    prompt: options.apiPrompt || options.prompt, systemPrompt: options.systemPrompt,
    aspectRatio: options.aspectRatio, resolution: options.resolution, seed: options.seed,
    thinkingLevel: options.thinkingLevel ?? useSettingsStore.getState().defaultThinkingLevel, references,
  }
  if (options.output === 'vector') return { kind: 'vector', ...shared }
  return { kind: 'generate', ...shared, background: options.background, outputFormat: options.outputFormat, webSearch: options.webSearch, imageSearch: options.imageSearch, maskImage: options.maskImage, videoUrl: options.videoUrl, pdfUrl: options.pdfUrl }
}

/** The scrub decodes the whole image in a canvas; beyond this it would exhaust the renderer. */
const MAX_SCRUB_PIXELS = 20_000_000

// Shared between the gallery Cancel button and MCP. Cancelling a request
// affects every still-active entry that belongs to it.
const activeRequests = new Map<string, { cancelled: boolean; submitted: boolean }>()

export async function cancelImageJob(id: string): Promise<{ requestId: string; affectedIds: string[]; cancellationRequested: boolean }> {
  const store = useGalleryStore.getState()
  const image = store.images.find(item => item.id === id)
  if (!image) throw new Error(`Image job not found: ${id}`)
  if (!image.requestId) throw new Error('This job has no cancellable request.')
  const requestId = image.requestId
  const affectedIds = store.images.filter(item => item.requestId === requestId && item.isLoading).map(item => item.id)
  if (!affectedIds.length) return { requestId, affectedIds, cancellationRequested: false }
  const active = activeRequests.get(requestId)
  if (!active) throw new Error('This request is no longer active in the current app session.')
  active.cancelled = true
  for (const imageId of affectedIds) {
    store.updateMetadata(imageId, { cancelRequested: true })
    store.updateStatus(imageId, 'Abbruch angefordert …')
  }
  if (!active.submitted) {
    for (const imageId of affectedIds) store.failImage(imageId, 'Cancelled')
  } else {
    // Do not mark failed here: a completed response may already be in flight.
    // The provider response decides which entries were cancelled.
    try {
      const result = await window.api.cancelImageGeneration(requestId)
      if (!result.success) throw new Error('Could not request cancellation; poll the job for its final status.')
    } catch (error) {
      active.cancelled = false
      for (const imageId of affectedIds) {
        store.updateMetadata(imageId, { cancelRequested: false })
        store.updateStatus(imageId, 'Abbruch fehlgeschlagen, der Auftrag läuft weiter …')
      }
      throw error
    }
  }
  return { requestId, affectedIds, cancellationRequested: true }
}

const STATUS_TEXT: Record<string, string> = {
  'Uploading…': 'Wird hochgeladen …',
  'Queued…': 'In der Warteschlange …',
  'Working…': 'Nano Banana 3 arbeitet …',
  'Saving…': 'Wird gespeichert …',
}

interface RunPlan {
  job: ImageJob
  /** Independent requests; each fills `perRun` placeholders. */
  runs: number
  placeholderIds: string[]
  requestId: string
  /** Called with each finished gallery entry. */
  onComplete?: (image: GalleryImage) => void
  /** Flat generated images go through the storage post-processing; tool results never do. */
  postProcess?: boolean
}

/** Sends one prepared job and settles its placeholders. Never throws. */
async function runPlan(plan: RunPlan, apiKey: string, prepare?: () => Promise<ImageJob>): Promise<void> {
  const store = useGalleryStore.getState()
  const active = activeRequests.get(plan.requestId)!
  const startTime = Date.now()
  const perRun = plan.placeholderIds.length / plan.runs
  const unsubscribe = window.api.onGenerateProgress(data => {
    if (data.requestId !== plan.requestId || active.cancelled) return
    for (const id of plan.placeholderIds.slice(data.index * perRun, (data.index + 1) * perRun)) {
      if (data.falRequestId) store.updateMetadata(id, { falRequestId: data.falRequestId })
      if (data.message) store.updateStatus(id, STATUS_TEXT[data.message] ?? data.message)
    }
  })
  try {
    const job = prepare ? await prepare() : plan.job
    if (active.cancelled) return
    active.submitted = true
    const response = await window.api.runImageJob({ job, count: plan.runs, requestId: plan.requestId, apiKey })
    if (!response.success) throw new Error(response.error || 'Der Auftrag ist fehlgeschlagen.')
    const results = response.results ?? []
    const durationMs = Date.now() - startTime
    const template = useGalleryStore.getState().images.find(image => image.id === plan.placeholderIds[0])

    for (let index = 0; index < Math.max(results.length, plan.placeholderIds.length); index++) {
      const item = results[index]
      let id = plan.placeholderIds[index]
      if (!item) {
        // The model returned fewer files than announced (fewer layers or cutouts).
        store.dropPlaceholder(id)
        continue
      }
      if (item.status !== 'complete' || !item.result) {
        if (id) store.failImage(id, item.error || 'Kein Bild erhalten')
        continue
      }
      // More files than announced still belong in the gallery.
      if (!id && template) {
        const { id: _templateId, ...shared } = template
        id = store.addPlaceholder(template.prompt, template.aspectRatio, template.resolution, template.model, undefined, template.workspaceId, {
          ...shared, filePath: '', isLoading: true, error: undefined, statusText: undefined,
          derivation: template.derivation && { ...template.derivation, index },
        })
      }
      if (!id) continue
      const saved = item.result
      let { filePath, mimeType, hasAlpha } = saved
      if (plan.postProcess) ({ filePath, mimeType } = await postProcess(saved.filePath, id, saved))
      store.updateMetadata(id, {
        falRequestId: saved.id, generationRequest: saved.generationRequest,
        width: saved.width, height: saved.height, hasAlpha, mimeType,
        previewPath: saved.previewPath, svgPath: saved.svgPath,
        description: saved.description, usage: saved.usage,
        resolution: resolutionTierOf(saved.width, saved.height),
        ...(saved.cost !== undefined ? { costSource: 'usage-list-price' as const } : {}),
      })
      const estimate = useGalleryStore.getState().images.find(image => image.id === id)?.estimatedCost
      store.completeImage(id, filePath, durationMs, saved.cost ?? estimate)
      const finished = useGalleryStore.getState().images.find(image => image.id === id)
      if (finished) plan.onComplete?.(finished)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Der Auftrag ist fehlgeschlagen.'
    logger.error('useImageGeneration', `Job ${plan.job.kind} failed`, error)
    for (const id of plan.placeholderIds) store.failImage(id, active.cancelled ? 'Cancelled' : message)
  } finally {
    unsubscribe()
    activeRequests.delete(plan.requestId)
  }
}

/**
 * The optional storage post-processing of flat generated images. A failure
 * keeps the provider file: a generation is never lost over post-processing.
 */
async function postProcess(filePath: string, id: string, info: { width: number; height: number; hasAlpha: boolean; mimeType: string }): Promise<{ filePath: string; mimeType: string }> {
  if (info.width * info.height > MAX_SCRUB_PIXELS) return { filePath, mimeType: info.mimeType }
  try {
    const stored = await prepareForStorage(await readEditingImage(filePath), true, info.hasAlpha)
    const saved = await window.api.saveImage(stored.dataUrl, `${id}.${stored.extension}`)
    if (!saved.success || !saved.filePath) throw new Error(saved.error || 'Speichern fehlgeschlagen')
    if (saved.filePath !== filePath) await window.api.deleteImage(filePath)
    return { filePath: saved.filePath, mimeType: /^data:([^;]+)/.exec(stored.dataUrl)?.[1] ?? info.mimeType }
  } catch (error) {
    logger.warn('useImageGeneration', 'Post-processing failed; provider file kept', error)
    return { filePath, mimeType: info.mimeType }
  }
}

/** Starts a tool job on an existing image and returns its gallery entry ids. */
export function runImageTool(prepared: PreparedTool): string[] {
  const { falApiKey } = useSettingsStore.getState()
  if (!falApiKey) return []
  const store = useGalleryStore.getState()
  const requestId = crypto.randomUUID()
  activeRequests.set(requestId, { cancelled: false, submitted: false })
  const placeholderIds = prepared.outputs.map((output, index) =>
    store.addPlaceholder(output.title, prepared.aspectRatio, prepared.job.resolution!, NANO_BANANA_3, [prepared.source.filePath], prepared.source.workspaceId, {
      ...prepared.inherited,
      parentImageId: prepared.source.id,
      derivation: { kind: output.kind, setId: requestId, index, label: output.label },
      hasAlpha: output.hasAlpha,
      requestId,
      toolJob: prepared.job,
      estimatedCost: prepared.estimatedCost / prepared.outputs.length,
      cost: prepared.estimatedCost / prepared.outputs.length,
      costCurrency: 'USD',
      costSource: 'list-price-estimate',
    })
  )
  void runPlan({ job: prepared.job, runs: 1, placeholderIds, requestId }, falApiKey)
  return placeholderIds
}

export function useImageGeneration() {
  const generate = useCallback((inputOptions: GenerateOptions): string[] => {
    const settings = useSettingsStore.getState()
    if (!settings.falApiKey) return []
    const model = AVAILABLE_MODELS[0]
    const options: GenerateOptions = {
      ...inputOptions,
      attachments: inputOptions.attachments?.slice(),
      labeledAttachments: inputOptions.labeledAttachments?.map(group => ({ ...group, images: [...group.images] })),
    }
    const vector = options.output === 'vector'
    const hasReferences = !!(options.attachments?.length || options.labeledAttachments?.length)
    if (options.isPrint) {
      options.printFormat ??= settings.defaultPrintFormat ?? DEFAULT_PRINT_FORMAT
      options.printStyle ??= settings.defaultPrintStyle ?? DEFAULT_PRINT_STYLE
      options.printMetaPrompt ??= settings.printPrompt ?? ''
      Object.assign(options, preparePrintFormat(options.printFormat, options))
      options.systemPrompt = buildPrintSystemPrompt({ format: options.printFormat, style: options.printStyle, hasReferences, customMetaPrompt: options.printMetaPrompt, vector })
      options.apiPrompt = buildPrintArtworkPrompt(options.prompt)
    }
    if (!Number.isInteger(options.imageCount) || options.imageCount < 1 || options.imageCount > model.maxImagesPerRequest) {
      throw new Error(`Die Anzahl muss zwischen 1 und ${model.maxImagesPerRequest} liegen.`)
    }
    if (vector && (options.maskImage || options.videoUrl || options.pdfUrl || options.background === 'transparent')) {
      throw new Error('Vektorgrafiken unterstützen weder Maske noch Video-/PDF-Kontext oder transparenten Hintergrund.')
    }

    // Validated before anything is created, so an invalid request leaves no trace.
    // Stand-ins for the references: they are validated and priced by count before their files are read.
    const referenceCount = (options.labeledAttachments?.flatMap(group => group.images) ?? options.attachments ?? []).length
    const standIns = referenceCount ? [{ label: 'references', images: Array.from({ length: Math.min(referenceCount, model.maxReferenceImages) }, () => '') }] : undefined
    const job = normalizeJob(promptJob(options, standIns))
    options.aspectRatio = job.aspectRatio
    options.resolution = job.resolution

    const workspaceId = options.workspaceId === undefined
      ? useWorkspaceStore.getState().activeWorkspaceId ?? undefined
      : options.workspaceId ?? undefined
    const store = useGalleryStore.getState()
    const requestId = crypto.randomUUID()
    activeRequests.set(requestId, { cancelled: false, submitted: false })
    const estimatedCost = estimateJobCost(job)
    const placeholderIds = Array.from({ length: options.imageCount }, () =>
      store.addPlaceholder(options.prompt, options.aspectRatio, options.resolution, NANO_BANANA_3, undefined, workspaceId, {
        parentImageId: options.parentImageId,
        derivation: options.derivation ?? (vector ? { kind: 'vector', setId: requestId, index: 0 } : undefined),
        seed: options.seed, canvasSketchPath: options.canvasSketchPath, projectId: options.projectId,
        thumbnailStyle: options.thumbnailStyle, thumbnailCompositing: options.thumbnailCompositing, faceFidelity: options.faceFidelity,
        isLogo: options.isLogo, logoStyle: options.logoStyle,
        isPrint: options.isPrint || options.editOf === 'print' || undefined, printFormat: options.printFormat, printStyle: options.printStyle, printMetaPrompt: options.printMetaPrompt,
        hasAlpha: !vector && options.background === 'transparent',
        requestId,
        generationOptions: { ...options, attachments: undefined, labeledAttachments: undefined, maskImage: undefined },
        estimatedCost, cost: estimatedCost, costCurrency: 'USD', costSource: 'list-price-estimate',
      })
    )

    const prepare = async (): Promise<ImageJob> => {
      // Retain the references once; gallery metadata only ever holds file paths.
      const retained = await window.api.retainGenerationReferences({ attachments: options.attachments, labeledAttachments: options.labeledAttachments })
      if (!retained.success) throw new Error(retained.error || 'Referenzbilder konnten nicht gesichert werden.')
      options.attachments = retained.attachments
      options.labeledAttachments = retained.labeledAttachments
      const attachments = options.attachments ?? options.labeledAttachments?.flatMap(group => group.images)
      for (const id of placeholderIds) store.updateMetadata(id, { attachments, generationOptions: { ...options, maskImage: undefined } })
      let groups: LabeledAttachment[] = options.labeledAttachments?.length
        ? options.labeledAttachments
        : (options.attachments ?? []).map((image, index) => ({ label: `Image ${index + 1}`, images: [image] }))
      const total = groups.reduce((sum, group) => sum + group.images.length, 0)
      // Files go to the provider as they are; pixels are only needed here to merge surplus references into collages.
      if (total <= model.maxReferenceImages) return { ...job, references: groups }
      if (options.maskImage) throw new Error(`Mit Maske sind höchstens ${model.maxReferenceImages} Referenzbilder möglich.`)
      for (const id of placeholderIds) store.updateStatus(id, 'Referenzen werden vorbereitet …')
      const hydrated = new Map<string, string>()
      for (const source of groups.flatMap(group => group.images)) {
        if (!hydrated.has(source)) hydrated.set(source, /^(data:|https?:)/.test(source) ? source : await readEditingImage(source))
      }
      groups = groups.map(group => ({ ...group, images: group.images.map(source => hydrated.get(source)!) }))
      return { ...job, references: (await packReferencesForModel(groups, model.maxReferenceImages)).groups }
    }

    const onComplete = options.followUp === 'layers'
      ? (image: GalleryImage): void => {
          void prepareImageTool(image, { kind: 'layers', layers: [...THUMBNAIL_LAYER_PLAN] })
            .then(runImageTool)
            .catch(error => logger.error('useImageGeneration', 'Follow-up layers could not start', error))
        }
      : undefined
    const postProcess = !vector && settings.antiDetection && !options.isPrint && options.editOf !== 'print'
    void runPlan({ job, runs: options.imageCount, placeholderIds, requestId, onComplete, postProcess }, settings.falApiKey, prepare)
    return placeholderIds
  }, [])

  return { generate, runTool: runImageTool, cancel: cancelImageJob }
}
