import type { PrintFormat, PrintStyle } from '../../../shared/print-prompt'

export interface AppSettings {
  /** fal.ai API key — used for every request and upload */
  falApiKey: string
  /** Optional Admin key used only for read-only billing reconciliation. */
  falBillingApiKey: string
  printPrompt: string
  defaultPrintFormat: PrintFormat
  thumbnailCompositing: boolean
  defaultPrintStyle: PrintStyle
  defaultAspectRatio: string
  defaultResolution: string
  defaultImageCount: number
  defaultThinkingLevel: import('../../../shared/image-models').ThinkingLevel
  thumbnailFollowUp: import('../../../shared/thumbnail-prompt').ThumbnailFollowUp
  autoCheckUpdates: boolean
  /**
   * Run flat generated images through the anti-detection pipeline
   * (`lib/anti-detection.ts`) before they are written to disk. Tool results,
   * print artwork and vector files are stored as the provider returned them.
   */
  antiDetection: boolean
}
