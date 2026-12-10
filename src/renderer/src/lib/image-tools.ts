import type { GalleryImage, Derivation } from '../stores/gallery-store'
import { estimateJobCost, normalizeJob, JOB_LABELS, MAP_TASK_LABELS, type CutoutJob, type LayersJob, type MapJob, type UpscaleJob } from '../../../shared/image-jobs'

export type ToolJob = UpscaleJob | CutoutJob | LayersJob | MapJob
type WithoutSource<T> = T extends unknown ? Omit<T, 'source' | 'sourceWidth' | 'sourceHeight'> : never
/** What the caller chooses; the source file and its measured size are added here. */
export type ToolRequest = WithoutSource<ToolJob>

export interface PreparedTool {
  job: ToolJob
  source: GalleryImage
  aspectRatio: string
  estimatedCost: number
  /** One entry per file the job is expected to return. */
  outputs: { kind: Derivation['kind']; title: string; label?: string; hasAlpha: boolean }[]
  /** Organisation and mode metadata every result keeps from its source. */
  inherited: Partial<GalleryImage>
}

export interface SourceInfo { width: number; height: number; hasAlpha: boolean; mimeType: string }

/** Measures the original file natively; gallery metadata is never trusted for this. */
export async function inspectSource(image: GalleryImage): Promise<SourceInfo> {
  if (image.isLoading || image.error || !image.filePath) throw new Error('Wähle ein fertig erstelltes oder importiertes Bild.')
  if (image.filePath.startsWith('data:')) throw new Error('Dieses Bild liegt nur eingebettet vor. Exportiere es als PNG und importiere die Datei.')
  return window.api.inspectProcessingImage(image.filePath)
}

/**
 * UI and MCP share this read-only preparation: it validates the request against
 * the real pixels and says what will come back and roughly what it costs.
 * Nothing is uploaded or billed until `runImageTool` gets the result.
 */
export async function prepareImageTool(image: GalleryImage, request: ToolRequest): Promise<PreparedTool> {
  const info = await inspectSource(image)
  const job = normalizeJob({ ...request, source: image.filePath, sourceWidth: info.width, sourceHeight: info.height } as ToolJob)
  const name = image.prompt
  let outputs: PreparedTool['outputs']
  if (job.kind === 'upscale') {
    outputs = [{ kind: 'upscale', title: `Upscale ${job.resolution} · ${name}`, hasAlpha: info.hasAlpha && job.outputFormat !== 'jpeg' }]
  } else if (job.kind === 'cutout') {
    const objects = job.objects!.length ? job.objects! : [undefined]
    outputs = objects.map(object => ({ kind: 'cutout', title: `${object ?? JOB_LABELS.cutout} · ${name}`, label: object, hasAlpha: true }))
  } else if (job.kind === 'layers') {
    outputs = Array.from({ length: job.numLayers! }, (_, index) => {
      const label = job.layers?.[index] ?? (index === 0 ? 'Hintergrund' : `Ebene ${index}`)
      return { kind: 'layer', title: `${index === 0 ? 'Hintergrund' : `Ebene ${index}`} · ${name}`, label, hasAlpha: index > 0 }
    })
  } else {
    outputs = [{ kind: 'map', title: `${MAP_TASK_LABELS[job.task]} · ${name}`, label: job.task, hasAlpha: false }]
  }
  return {
    job, source: image, outputs,
    aspectRatio: image.aspectRatio,
    estimatedCost: estimateJobCost(job),
    inherited: {
      projectId: image.projectId, thumbnailStyle: image.thumbnailStyle, thumbnailCompositing: image.thumbnailCompositing, faceFidelity: image.faceFidelity,
      isLogo: image.isLogo, logoStyle: image.logoStyle,
      isPrint: image.isPrint, printFormat: image.printFormat, printStyle: image.printStyle, printMetaPrompt: image.printMetaPrompt,
    },
  }
}
