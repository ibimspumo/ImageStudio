import { fal } from '@fal-ai/client'
import { openAsBlob } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, isAbsolute } from 'node:path'
import { AVAILABLE_MODELS } from '../../shared/image-models'
import { buildJobInput, normalizeJob, type ImageJob, type JobUsage, type ResolvedJobUrls } from '../../shared/image-jobs'
import { uploadImageToUrl } from './image-upload'

export interface JobOutput {
  url: string
  /** `svg` is the editable vector file that belongs to the image before it. */
  type: 'image' | 'svg'
}

export interface JobResult {
  requestId: string
  outputs: JobOutput[]
  description?: string
  /** List-price total fal.ai computed from the request's token usage, in USD. */
  cost?: number
  usage?: JobUsage
  generationRequest: { endpoint: string; input: Record<string, unknown> }
}

const FILE_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.pdf': 'application/pdf',
}

function abortIfNeeded(signal?: AbortSignal): void {
  if (!signal?.aborted) return
  const error = new Error('Cancelled')
  error.name = 'AbortError'
  throw error
}

/** fal errors carry the useful detail in `body.detail`, not in `message`. */
function describeFalError(err: unknown): string {
  const detail = (err as { body?: { detail?: unknown } } | null)?.body?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item: { msg?: string; loc?: unknown[] }) => {
        const field = Array.isArray(item.loc) ? item.loc.slice(1).join('.') : ''
        return field ? `${field}: ${item.msg}` : item.msg
      })
      .filter(Boolean)
    if (messages.length) return messages.join('; ')
  }
  return err instanceof Error ? err.message : String(err)
}

/** Uploads by path and file state, so a source used by several jobs, or by the parallel requests of one, is transferred once. */
export const fileUploads = new Map<string, { url: Promise<string>; uploadedAt: number }>()
const FILE_UPLOAD_TTL_MS = 30 * 60 * 1000

/** Data URLs and local files go to fal storage; anything already on the web is passed on. */
async function toProviderUrl(value: string, apiKey: string, maxBytes?: number): Promise<string> {
  if (/^https?:\/\//i.test(value)) return value
  if (value.startsWith('data:')) return uploadImageToUrl(value, apiKey)
  if (!isAbsolute(value)) throw new Error('Expected an http(s) URL, a data URL or an absolute file path.')
  const type = FILE_TYPES[extname(value).toLowerCase()]
  if (!type) throw new Error(`Unsupported file type: ${extname(value) || value}`)
  const info = await stat(value)
  if (maxBytes && info.size > maxBytes) {
    throw new Error(`The file is ${(info.size / 1_048_576).toFixed(1)} MB; fal.ai accepts at most ${Math.round(maxBytes / 1_048_576)} MB here. Use a link or a shorter clip.`)
  }
  const key = `${apiKey.slice(-8)}:${value}:${info.size}:${info.mtimeMs}`
  const cached = fileUploads.get(key)
  if (cached && Date.now() - cached.uploadedAt < FILE_UPLOAD_TTL_MS) return cached.url
  const url = (async () => {
    const uploaded = await fal.storage.upload(await openAsBlob(value, { type }))
    if (!uploaded) throw new Error('fal.ai storage returned no URL.')
    return uploaded
  })()
  if (fileUploads.size >= 200) fileUploads.delete(fileUploads.keys().next().value!)
  fileUploads.set(key, { url, uploadedAt: Date.now() })
  // A failed upload is not handed to the next request.
  url.catch(() => { if (fileUploads.get(key)?.url === url) fileUploads.delete(key) })
  return url
}

function readOutputs(job: ImageJob, data: Record<string, unknown>): JobOutput[] {
  const url = (file: unknown): string | undefined => (file as { url?: string } | null | undefined)?.url
  const list = (files: unknown): JobOutput[] =>
    (Array.isArray(files) ? files : []).flatMap(file => (url(file) ? [{ url: url(file)!, type: 'image' as const }] : []))
  if (job.kind === 'layers') return list(data.layers)
  if (job.kind === 'map') return list([data.image])
  if (job.kind === 'vector') {
    const svg = url(data.svg)
    const preview = url(data.preview_image)
    if (!svg) return []
    if (!preview) throw new Error('The layered SVG came back without its preview image.')
    return [{ url: preview, type: 'image' }, { url: svg, type: 'svg' }]
  }
  return list(data.images)
}

/**
 * Runs one job: uploads what the endpoint needs as URLs, queues the request and
 * returns the provider files untouched.
 */
export async function runImageJob(
  input: ImageJob,
  apiKey: string,
  signal?: AbortSignal,
  onProgress?: (status: string, requestId?: string) => void
): Promise<JobResult> {
  if (!apiKey) throw new Error('No fal.ai API key configured')
  const job = normalizeJob(input)
  // Fail on invalid input before anything is uploaded.
  buildJobInput(job, { source: 'pending', references: [] })
  abortIfNeeded(signal)
  fal.config({ credentials: apiKey })

  const urls: ResolvedJobUrls = {}
  onProgress?.('Uploading…')
  if (job.kind === 'generate' || job.kind === 'vector') {
    urls.references = await Promise.all((job.references ?? []).flatMap(group => group.images).map(image => toProviderUrl(image, apiKey)))
    if (job.kind === 'generate') {
      const limit = AVAILABLE_MODELS[0].maxContextFileBytes
      if (job.maskImage) urls.mask = await toProviderUrl(job.maskImage, apiKey)
      if (job.videoUrl) urls.video = await toProviderUrl(job.videoUrl, apiKey, limit)
      if (job.pdfUrl) urls.pdf = await toProviderUrl(job.pdfUrl, apiKey, limit)
    }
  } else {
    urls.source = await toProviderUrl(job.source, apiKey)
    if (job.kind === 'cutout' && job.markedImage) urls.marked = await toProviderUrl(job.markedImage, apiKey)
  }
  abortIfNeeded(signal)

  const { endpoint, input: payload } = buildJobInput(job, urls)
  let providerRequestId: string | undefined
  // Aborting stops polling but not the queued job; ask the provider to drop it too.
  const cancel = (): void => {
    if (!providerRequestId) return
    void fal.queue.cancel(endpoint, { requestId: providerRequestId }).catch(() => {
      onProgress?.('Cancellation could not be confirmed; provider charges may still apply.', providerRequestId)
    })
  }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    const result = await fal.subscribe(endpoint, {
      input: payload,
      logs: false,
      abortSignal: signal,
      onEnqueue: id => {
        providerRequestId = id
        onProgress?.('Queued…', id)
        if (signal?.aborted) cancel()
      },
      onQueueUpdate: update => {
        if (update.status === 'IN_QUEUE') onProgress?.('Queued…', providerRequestId)
        else if (update.status === 'IN_PROGRESS') onProgress?.('Working…', providerRequestId)
      },
    })
    abortIfNeeded(signal)
    const data = (result.data ?? {}) as Record<string, unknown>
    const outputs = readOutputs(job, data)
    const description = typeof data.description === 'string' && data.description ? data.description : undefined
    if (!outputs.length) throw new Error(description || 'Nano Banana 3 returned no image. Rephrase the request or retry.')
    const usage = data.usage as { input_tokens?: number; output_text_tokens?: number; output_image_tokens?: number; cost?: number } | undefined
    return {
      requestId: result.requestId,
      outputs,
      description,
      cost: typeof usage?.cost === 'number' ? usage.cost : undefined,
      usage: usage && {
        inputTokens: usage.input_tokens ?? 0,
        outputTextTokens: usage.output_text_tokens ?? 0,
        outputImageTokens: usage.output_image_tokens ?? 0,
      },
      generationRequest: { endpoint, input: payload },
    }
  } catch (error) {
    abortIfNeeded(signal)
    throw new Error(describeFalError(error))
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}
