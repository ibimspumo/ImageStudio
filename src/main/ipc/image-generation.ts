import { assertSeparateExportDestination } from '../services/media-export'
import { ipcMain, BrowserWindow, dialog } from 'electron'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { embedPngTextChunks } from '../services/png-metadata'
import { extname, basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import { IPC_CHANNELS } from '../lib/constants'
import { runImageJob } from '../services/fal-image'
import { inspectProcessingFile, persistJobOutput, persistSvgOutput, prepareImageFileExport, type ImageFileExportRequest } from '../services/image-processing-files'
import type { JobOutputResult, RunJobRequest } from '../../shared/image-jobs'

const activeControllers = new Map<string, AbortController>()

type ItemResult =
  | { status: 'complete'; result: JobOutputResult }
  | { status: 'error'; error: string }
  | { status: 'cancelled'; error: string }

/**
 * The schema promises the repainted background as the first layer; real responses have put it last.
 * It is the one layer without transparency, so that is what places it, whatever the order.
 */
function backgroundFirst(items: ItemResult[]): ItemResult[] {
  const background = items.findIndex(item => item.status === 'complete' && !item.result.hasAlpha)
  return background > 0 ? [items[background], ...items.slice(0, background), ...items.slice(background + 1)] : items
}

export function registerImageGenerationHandlers(): void {
  ipcMain.handle('image:prepare-file-export', (_event, request: ImageFileExportRequest) => prepareImageFileExport(request))
  ipcMain.handle('image:export-file', async (event, { filePath, defaultName, metadata }: { filePath: string; defaultName: string; metadata?: Record<string, string> }) => {
    try {
      const extension = extname(filePath).slice(1).toLowerCase()
      if (!['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(extension)) throw new Error('Unsupported export format.')
      const options = { defaultPath: `${basename(defaultName).replace(/\.[^.]+$/, '')}.${extension}`, filters: [{ name: extension === 'svg' ? 'SVG' : 'Images', extensions: [extension] }] }
      const window = BrowserWindow.fromWebContents(event.sender)
      const chosen = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
      if (chosen.canceled || !chosen.filePath) return { success: false, cancelled: true }
      await assertSeparateExportDestination(filePath, chosen.filePath)
      if (metadata && extension === 'png') {
        await writeFile(chosen.filePath, embedPngTextChunks(await readFile(filePath), metadata))
      } else await copyFile(filePath, chosen.filePath)
      return { success: true, filePath: chosen.filePath }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Export failed' }
    }
  })
  ipcMain.handle('image:inspect-processing', (_event, filePath: string) => inspectProcessingFile(filePath))

  ipcMain.handle(IPC_CHANNELS.IMAGE_GENERATE, async (event, request: RunJobRequest) => {
    const { job, count, requestId, apiKey } = request
    const window = BrowserWindow.fromWebContents(event.sender)
    const send = (index: number, payload: Record<string, unknown>): void => {
      window?.webContents.send(IPC_CHANNELS.IMAGE_GENERATE_PROGRESS, { requestId, index, ...payload })
    }

    try {
      if (!Number.isInteger(count) || count < 1) throw new Error('count must be a positive integer.')
      if (count > 1 && job.kind !== 'generate' && job.kind !== 'vector') throw new Error('This job returns all of its files from one request; use count 1.')
      // Independent requests rather than num_images: each result is its own
      // gallery entry with its own progress, cost and cancellation.
      const runs = Array.from({ length: count }, async (_, run): Promise<ItemResult[]> => {
        const controller = new AbortController()
        const itemId = `${requestId}-${run}`
        activeControllers.set(itemId, controller)
        try {
          const result = await runImageJob(job, apiKey, controller.signal, (message, falRequestId) => {
            send(run, { status: 'progress', message, falRequestId })
          })
          send(run, { status: 'progress', message: 'Saving…', falRequestId: result.requestId })
          const images = result.outputs.filter(output => output.type === 'image')
          const svg = result.outputs.find(output => output.type === 'svg')
          const share = result.cost !== undefined ? result.cost / images.length : undefined
          const files = await Promise.all(images.map(async (output, index): Promise<ItemResult> => {
            try {
              const name = `${job.kind}-${randomUUID()}`
              const saved = await persistJobOutput(output.url, name)
              const svgPath = svg && index === 0 ? await persistSvgOutput(svg.url, name) : undefined
              return { status: 'complete', result: { ...saved, ...(svgPath ? { svgPath } : {}), id: result.requestId, cost: share, usage: result.usage, description: result.description, generationRequest: result.generationRequest } }
            } catch (error) {
              return { status: 'error', error: error instanceof Error ? error.message : 'Could not save the result' }
            }
          }))
          return job.kind === 'layers' ? backgroundFirst(files) : files
        } catch (error) {
          const err = error as Error
          if (err.name === 'AbortError' || controller.signal.aborted) return [{ status: 'cancelled', error: 'Cancelled' }]
          return [{ status: 'error', error: err.message }]
        } finally {
          activeControllers.delete(itemId)
        }
      })
      return { success: true, results: (await Promise.all(runs)).flat() }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  ipcMain.handle(IPC_CHANNELS.IMAGE_GENERATE_CANCEL, (_event, { requestId }: { requestId: string }) => {
    let cancelled = 0
    for (const [id, controller] of activeControllers) {
      if (id.startsWith(`${requestId}-`)) {
        controller.abort()
        activeControllers.delete(id)
        cancelled++
      }
    }
    return { success: true, cancelled }
  })
}
