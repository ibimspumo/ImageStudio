import { getPrintFormat, type PrintFormat } from '../../../shared/print-prompt'
import { useSettingsStore } from '../stores/settings-store'
import { nanoid } from 'nanoid'
import { useGalleryStore, type GalleryImage } from '../stores/gallery-store'
import { useWorkspaceStore } from '../stores/workspace-store'
import { useThumbnailProjectsStore } from '../stores/thumbnail-projects-store'
import { resolutionTierOf } from '../../../shared/image-models'

function aspectRatio(width: number, height: number): string {
  if (!width || !height) return '1:1'
  const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a
  const divisor = gcd(width, height)
  return `${width / divisor}:${height / divisor}`
}

/** The single import action for the app and MCP. Imported originals are preserved. */
export async function importMediaToGallery(options: {
  source: string; name?: string; workspaceId?: string; projectId?: string; importMode?: 'print'; printFormat?: PrintFormat
}): Promise<GalleryImage> {
  if (options.importMode !== undefined && options.importMode !== 'print') throw new Error('Import mode must be print or omitted for ordinary media.')
  if (options.printFormat !== undefined && options.importMode !== 'print') throw new Error('printFormat requires importMode: print.')
  const printFormat = options.importMode === 'print' ? options.printFormat ?? useSettingsStore.getState().defaultPrintFormat : undefined
  if (printFormat) getPrintFormat(printFormat)
  const source = options.source.trim()
  if (!source) throw new Error('Enter a local media path or an HTTP(S) media URL.')
  const workspaceId = options.workspaceId === undefined ? useWorkspaceStore.getState().activeWorkspaceId ?? undefined : options.workspaceId || undefined
  const projectId = options.projectId || undefined
  if (workspaceId && !useWorkspaceStore.getState().workspaces.some(item => item.id === workspaceId)) throw new Error('Workspace not found')
  if (projectId && !useThumbnailProjectsStore.getState().projects.some(item => item.id === projectId)) throw new Error('Thumbnail project not found')
  const imported = await window.api.automationImportMedia({ source, name: options.name })
  const width = imported.width ?? 0
  const height = imported.height ?? 0
  const image: GalleryImage = {
    id: nanoid(), filePath: imported.filePath, prompt: options.name?.trim() || imported.name,
    model: 'imported', timestamp: Date.now(), workspaceId, projectId,
    width: width || undefined, height: height || undefined, mimeType: imported.mimeType,
    ...(options.importMode === 'print' ? { isPrint: true, printFormat } : {}),
    aspectRatio: aspectRatio(width, height),
    resolution: width && height ? resolutionTierOf(width, height) : 'Original',
  }
  useGalleryStore.setState(state => ({ images: [image, ...state.images] }))
  await useGalleryStore.getState().persistToDisk()
  return image
}
