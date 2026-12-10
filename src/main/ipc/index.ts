import { PRINT_FORMATS, PRINT_STYLES, DEFAULT_PRINT_FORMAT, DEFAULT_PRINT_STYLE, type PrintFormat, type PrintStyle } from '../../shared/print-prompt'
import { fetchBillingCosts } from '../services/fal-billing'
import { ipcMain, app, BrowserWindow } from 'electron'
import { saveWindow } from '../services/save-before-close'
import { join } from 'path'
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { createHistoryTransport } from '../services/history-transport'
import { IPC_CHANNELS } from '../lib/constants'
import { registerImageGenerationHandlers } from './image-generation'
import { registerFileOperationHandlers } from './file-operations'
import { deleteSession } from '../services/image-store'
import { clearUploadCache } from '../services/image-upload'
import { fileUploads } from '../services/fal-image'
import { checkForUpdates, downloadUpdate, installUpdate, getUpdateStatus, revealUpdate } from '../services/updater'
import { THINKING_LEVELS, resolveAspectRatio, resolveResolution, type ThinkingLevel } from '../../shared/image-models'
import { THUMBNAIL_FOLLOW_UPS, type ThumbnailFollowUp } from '../../shared/thumbnail-prompt'

/** Valid settings keys — rejects unknown keys from renderer */
const VALID_SETTINGS_KEYS = new Set([
  'falApiKey',
  'falBillingApiKey',
  'printPrompt',
  'defaultPrintFormat',
  'defaultPrintStyle',
  'thumbnailCompositing',
  'thumbnailFollowUp',
  'defaultAspectRatio',
  'defaultResolution',
  'defaultImageCount',
  'defaultThinkingLevel',
  'autoCheckUpdates',
  'antiDetection',
])

interface AppSettings {
  falApiKey: string
  falBillingApiKey: string
  printPrompt: string
  defaultPrintFormat: PrintFormat
  thumbnailCompositing: boolean
  thumbnailFollowUp: ThumbnailFollowUp
  defaultPrintStyle: PrintStyle
  defaultAspectRatio: string
  defaultResolution: string
  defaultImageCount: number
  defaultThinkingLevel: ThinkingLevel
  autoCheckUpdates: boolean
  antiDetection: boolean
}

const DEFAULTS: AppSettings = {
  falApiKey: '',
  falBillingApiKey: '',
  printPrompt: '',
  defaultPrintFormat: DEFAULT_PRINT_FORMAT,
  defaultPrintStyle: DEFAULT_PRINT_STYLE,
  thumbnailCompositing: true,
  thumbnailFollowUp: 'none',
  defaultAspectRatio: '1:1',
  defaultResolution: '2K',
  defaultImageCount: 1,
  defaultThinkingLevel: 'medium',
  autoCheckUpdates: true,
  antiDetection: true,
}

function getSettingsPath(): string {
  return join(app.getPath('userData'), 'imagestudio-settings.json')
}

function loadSettings(): AppSettings {
  const path = getSettingsPath()
  if (!existsSync(path)) return { ...DEFAULTS }

  try {
    const raw = JSON.parse(readFileSync(path, 'utf-8'))
    // Values saved for earlier models are mapped onto what Nano Banana 3 offers.
    return {
      thumbnailCompositing: typeof raw.thumbnailCompositing === 'boolean' ? raw.thumbnailCompositing : true,
      thumbnailFollowUp: THUMBNAIL_FOLLOW_UPS.some(item => item.id === raw.thumbnailFollowUp) ? raw.thumbnailFollowUp : DEFAULTS.thumbnailFollowUp,
      printPrompt: typeof raw.printPrompt === 'string' ? raw.printPrompt : '',
      defaultPrintFormat: PRINT_FORMATS.some(item => item.id === raw.defaultPrintFormat) ? raw.defaultPrintFormat : DEFAULT_PRINT_FORMAT,
      defaultPrintStyle: PRINT_STYLES.some(item => item.id === raw.defaultPrintStyle) ? raw.defaultPrintStyle : DEFAULT_PRINT_STYLE,
      falBillingApiKey: typeof raw.falBillingApiKey === 'string' ? raw.falBillingApiKey : '',
      falApiKey: typeof raw.falApiKey === 'string' ? raw.falApiKey : DEFAULTS.falApiKey,
      defaultAspectRatio: typeof raw.defaultAspectRatio === 'string' ? resolveAspectRatio(raw.defaultAspectRatio) : DEFAULTS.defaultAspectRatio,
      defaultResolution: resolveResolution(raw.defaultResolution),
      defaultImageCount: typeof raw.defaultImageCount === 'number' ? Math.min(4, Math.max(1, Math.round(raw.defaultImageCount))) : DEFAULTS.defaultImageCount,
      defaultThinkingLevel: THINKING_LEVELS.includes(raw.defaultThinkingLevel) ? raw.defaultThinkingLevel : DEFAULTS.defaultThinkingLevel,
      autoCheckUpdates: typeof raw.autoCheckUpdates === 'boolean' ? raw.autoCheckUpdates : DEFAULTS.autoCheckUpdates,
      antiDetection: typeof raw.antiDetection === 'boolean' ? raw.antiDetection : DEFAULTS.antiDetection,
    }
  } catch {
    console.error('[Settings] Failed to parse settings file, using defaults')
    return { ...DEFAULTS }
  }
}

function persistSettings(settings: AppSettings): void {
  writeFileSync(getSettingsPath(), JSON.stringify(settings, null, 2), 'utf-8')
}

export function registerAllHandlers(): void {
  registerImageGenerationHandlers()
  registerFileOperationHandlers()

  let settings = loadSettings()

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => {
    return settings
  })

  ipcMain.handle(IPC_CHANNELS.SETTINGS_SET, (_event, { key, value }: { key: string; value: unknown }) => {
    if (!VALID_SETTINGS_KEYS.has(key)) {
      return { success: false, error: `Unknown setting: ${key}` }
    }
    if (key === 'defaultPrintFormat' && !PRINT_FORMATS.some(item => item.id === value)) return { success: false, error: 'Unknown print format.' }
    if (key === 'defaultPrintStyle' && !PRINT_STYLES.some(item => item.id === value)) return { success: false, error: 'Unknown print style.' }
    if (key === 'thumbnailCompositing' && typeof value !== 'boolean') return { success: false, error: 'thumbnailCompositing must be true or false.' }
    if (key === 'printPrompt' && typeof value !== 'string') return { success: false, error: 'Print meta prompt must be text.' }
    if (key === 'thumbnailFollowUp' && !THUMBNAIL_FOLLOW_UPS.some(item => item.id === value)) return { success: false, error: 'Unknown thumbnail follow-up.' }
    if (key === 'defaultThinkingLevel' && !THINKING_LEVELS.includes(value as ThinkingLevel)) return { success: false, error: 'Unknown thinking level.' }
    // This handler is synchronous: read-modify-persist completes before another
    // IPC mutation can run. Publish only after disk succeeds, so a failed write
    // cannot leak into the next unrelated setting update.
    const nextSettings = { ...settings, [key]: value } as AppSettings
    persistSettings(nextSettings)
    // Uploaded references live under the old key's account — drop them.
    if (key === 'falApiKey' && value !== settings.falApiKey) { clearUploadCache(); fileUploads.clear() }
    settings = nextSettings
    return { success: true }
  })

  ipcMain.handle('billing:refresh', (_event, requests) => fetchBillingCosts(settings.falBillingApiKey || settings.falApiKey, requests))

  // Each request/response carries at most one bounded chunk, never the gallery.
  const history = createHistoryTransport(() => join(app.getPath('userData'), 'ImageStudio', 'history'))
  const historyOwners = new Set<number>()
  ipcMain.handle('history:transfer', (event, request) => {
    const owner = event.sender.id
    if (!historyOwners.has(owner)) {
      historyOwners.add(owner)
      event.sender.once('destroyed', () => {
        historyOwners.delete(owner)
        void history.closeOwner(owner).catch(() => {})
      })
    }
    return history.invoke(owner, request)
  })

  ipcMain.handle(IPC_CHANNELS.HISTORY_DELETE, async (_event, { id }: { id: string }) => {
    try {
      await deleteSession(id)
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to delete' }
    }
  })

  // Updates (GitHub Releases)
  ipcMain.handle(IPC_CHANNELS.UPDATE_CHECK, async () => checkForUpdates())
  ipcMain.handle(IPC_CHANNELS.UPDATE_DOWNLOAD, async () => downloadUpdate())
  ipcMain.handle(IPC_CHANNELS.UPDATE_INSTALL, async event => {
    // The native updater closes the windows itself; what a held close would do to it is not ours to rely on.
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window) await saveWindow(window)
    return installUpdate()
  })
  ipcMain.handle(IPC_CHANNELS.UPDATE_REVEAL, () => revealUpdate())
  ipcMain.handle(IPC_CHANNELS.UPDATE_STATUS, () => getUpdateStatus())

  return
}

/** Whether the app should check for updates without being asked. */
export function shouldAutoCheckUpdates(): boolean {
  return loadSettings().autoCheckUpdates
}
