import type { AutomationStatus, AutomationRequest, AutomationReply } from '../shared/automation'

import type { JobOutputResult, RunJobRequest } from '../shared/image-jobs'

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error'

export type InstallMode = 'restart' | 'replace-app' | 'open-installer' | 'none'

export interface UpdateStatus {
  state: UpdateState
  currentVersion: string
  version?: string
  releaseNotes?: string
  releaseUrl?: string
  progress?: number
  bytesPerSecond?: number
  transferred?: number
  total?: number
  error?: string
  canInstall: boolean
  installMode: InstallMode
  downloadPath?: string
  installReason?: string
}

export interface ElectronAPI {
  getAutomationStatus(): Promise<AutomationStatus>
  configureAutomation(config: { enabled?: boolean; port?: number }): Promise<AutomationStatus>
  rotateAutomationToken(): Promise<AutomationStatus>
  onAutomationRequest(callback: (request: AutomationRequest) => void): () => void
  automationReply(reply: AutomationReply): void
  automationReady(): void
  automationImportMedia(options: { source: string; name?: string }): Promise<{ success: true; filePath: string; mimeType: string; size: number; width?: number; height?: number; name: string }>
  automationExportMedia(options: { filePath: string; destination: string; overwrite?: boolean; metadata?: Record<string, string> }): Promise<{ success: true; filePath: string; size: number }>
  automationReadMedia(options: { filePath: string }): Promise<{ success: true; filePath: string; uri: string; mimeType: string; size: number }>

  refreshBilling(requests: import('../shared/billing').BillingRequest[]): Promise<import('../shared/billing').BillingResult>
  prepareImageFileExport(request: { filePath: string; format: 'png' | 'jpeg' | 'webp'; quality: number }): Promise<{ filePath: string; sizeBytes: number; format: 'png' | 'jpeg' | 'webp'; mimeType: string }>
  exportImageFile(filePath: string, defaultName: string, metadata?: Record<string, string>): Promise<{ success: boolean; cancelled?: boolean; filePath?: string; error?: string }>
  inspectProcessingImage(filePath: string): Promise<{ width: number; height: number; hasAlpha: boolean; mimeType: string; sizeBytes: number }>
  /** Runs one Nano Banana 3 job; results are already saved to disk, in order. */
  runImageJob(request: RunJobRequest): Promise<{
    success: boolean
    results?: Array<{ status: 'complete' | 'error' | 'cancelled'; result?: JobOutputResult; error?: string }>
    error?: string
  }>

  cancelImageGeneration(requestId: string): Promise<{ success: boolean; cancelled?: number }>

  /** `index` is the run within the request; a tool job has a single run. */
  onGenerateProgress(callback: (data: { requestId: string; index: number; falRequestId?: string; status: 'progress'; message?: string }) => void): () => void

  retainGenerationReferences(input: { attachments?: string[]; labeledAttachments?: { label: string; images: string[] }[] }): Promise<{ success: boolean; attachments?: string[]; labeledAttachments?: { label: string; images: string[] }[]; error?: string }>
  saveImage(base64DataUrl: string, filename: string): Promise<{ success: boolean; filePath?: string; error?: string }>
  exportImage(base64DataUrl: string, defaultName: string): Promise<{ success: boolean; filePath?: string; cancelled?: boolean; error?: string }>
  startDrag(filePath: string): void
  /** Absolute path of a file the user picked or dropped; empty for files without one. */
  getPathForFile(file: File): string
  compressImage(base64DataUrl: string, maxWidth?: number): Promise<{ success: boolean; base64DataUrl?: string; error?: string }>

  getSettings(): Promise<Record<string, unknown>>
  setSetting(key: string, value: unknown): Promise<{ success: boolean }>

  listHistory(id?: string): Promise<{ success: boolean; sessions?: Array<{ id: string; data: string }>; error?: string }>
  saveHistory(id: string, data: string): Promise<{ success: boolean; error?: string }>
  deleteHistory(id: string): Promise<{ success: boolean; error?: string }>

  readImage(filePath: string): Promise<{ success: boolean; base64DataUrl?: string; error?: string }>
  deleteImage(filePath: string): Promise<{ success: boolean; error?: string }>
  migrate(): Promise<{ success: boolean; error?: string }>

  exportImageWithMetadata(base64DataUrl: string, defaultName: string, metadata?: Record<string, string>): Promise<{ success: boolean; filePath?: string; cancelled?: boolean; error?: string }>

  // Updates (GitHub Releases)
  checkForUpdates(): Promise<UpdateStatus>
  downloadUpdate(): Promise<UpdateStatus>
  installUpdate(): Promise<{ success: boolean; error?: string }>
  revealUpdate(): Promise<{ success: boolean; error?: string }>
  getUpdateStatus(): Promise<UpdateStatus>
  onSaveBeforeClose(save: () => Promise<void>): void
  onUpdateStatus(callback: (status: UpdateStatus) => void): () => void
}

declare global {
  interface Window {
    api: ElectronAPI
  }
}
