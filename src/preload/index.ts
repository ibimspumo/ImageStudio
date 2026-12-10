import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { createHistoryClient } from '../shared/history-transport'
import type { AutomationRequest, AutomationReply } from '../shared/automation'

const api = {
  refreshBilling: (requests: import('../shared/billing').BillingRequest[]) => ipcRenderer.invoke('billing:refresh', requests),
  getAutomationStatus: () => ipcRenderer.invoke('automation:get-status'),
  configureAutomation: (config: { enabled?: boolean; port?: number }) => ipcRenderer.invoke('automation:configure', config),
  rotateAutomationToken: () => ipcRenderer.invoke('automation:rotate-token'),
  onAutomationRequest: (callback: (request: AutomationRequest) => void) => {
    const handler = (_event: unknown, request: AutomationRequest): void => callback(request)
    ipcRenderer.on('automation:request', handler)
    return () => { ipcRenderer.removeListener('automation:request', handler) }
  },
  automationReply: (reply: AutomationReply) => ipcRenderer.send('automation:reply', reply),
  automationReady: () => ipcRenderer.send('automation:ready'),
  automationImportMedia: (options: { source: string; name?: string }) => ipcRenderer.invoke('automation:import-media', options),
  automationExportMedia: (options: { filePath: string; destination: string; overwrite?: boolean; metadata?: Record<string, string> }) => ipcRenderer.invoke('automation:export-media', options),
  automationReadMedia: (options: { filePath: string }) => ipcRenderer.invoke('automation:read-media', options),

  prepareImageFileExport: (request: { filePath: string; format: 'png' | 'jpeg' | 'webp'; quality: number }) => ipcRenderer.invoke('image:prepare-file-export', request),
  exportImageFile: (filePath: string, defaultName: string, metadata?: Record<string, string>) => ipcRenderer.invoke('image:export-file', { filePath, defaultName, metadata }),
  inspectProcessingImage: (filePath: string) => ipcRenderer.invoke('image:inspect-processing', filePath),
  runImageJob: (request: import('../shared/image-jobs').RunJobRequest) => ipcRenderer.invoke('image:generate', request),

  cancelImageGeneration: (requestId: string) =>
    ipcRenderer.invoke('image:generate-cancel', { requestId }),

  onGenerateProgress: (callback: (data: unknown) => void) => {
    const handler = (_event: unknown, data: unknown): void => callback(data)
    ipcRenderer.on('image:generate-progress', handler)
    return () => {
      ipcRenderer.removeListener('image:generate-progress', handler)
    }
  },

  retainGenerationReferences: (input: { attachments?: string[]; labeledAttachments?: { label: string; images: string[] }[] }) =>
    ipcRenderer.invoke('image:retain-generation-references', input),

  saveImage: (base64DataUrl: string, filename: string) =>
    ipcRenderer.invoke('image:save', { base64DataUrl, filename }),

  exportImage: (base64DataUrl: string, defaultName: string) =>
    ipcRenderer.invoke('image:export', { base64DataUrl, defaultName }),

  startDrag: (filePath: string) => ipcRenderer.send('image:start-drag', filePath),
  /** Absolute path of a file the user picked or dropped; empty for files without one. */
  getPathForFile: (file: File) => webUtils.getPathForFile(file),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSetting: (key: string, value: unknown) =>
    ipcRenderer.invoke('settings:set', { key, value }),

  ...createHistoryClient(request => ipcRenderer.invoke('history:transfer', request)),
  deleteHistory: (id: string) => ipcRenderer.invoke('history:delete', { id }),

  readImage: (filePath: string) => ipcRenderer.invoke('image:read', { filePath }),
  deleteImage: (filePath: string) => ipcRenderer.invoke('image:delete', { filePath }),
  migrate: () => ipcRenderer.invoke('migrate:run'),

  exportImageWithMetadata: (base64DataUrl: string, defaultName: string, metadata?: Record<string, string>) =>
    ipcRenderer.invoke('image:export-metadata', { base64DataUrl, defaultName, metadata }),

  // Updates (GitHub Releases)
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  revealUpdate: () => ipcRenderer.invoke('update:reveal'),
  getUpdateStatus: () => ipcRenderer.invoke('update:status'),

  /** The main process asks for this before the window closes; it closes once `save` has settled. */
  onSaveBeforeClose: (save: () => Promise<void>) => {
    ipcRenderer.on('window:save', () => { void save().finally(() => ipcRenderer.send('window:saved')) })
  },

  onUpdateStatus: (callback: (status: unknown) => void) => {
    const handler = (_event: unknown, status: unknown): void => callback(status)
    ipcRenderer.on('update:status', handler)
    return () => {
      ipcRenderer.removeListener('update:status', handler)
    }
  },
}

contextBridge.exposeInMainWorld('api', api)
