import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Loader2 } from 'lucide-react'
import type { GalleryImage } from '../../stores/gallery-store'
import { formatCost, parseRatio } from '../../../../shared/image-models'
import { LiquidTabs } from '../shared/LiquidTabs'
import { prepareImageTool, type PreparedTool, type ToolRequest } from '../../lib/image-tools'

export function ratioOf(image: GalleryImage): number {
  if (image.width && image.height) return image.width / image.height
  return parseRatio(image.aspectRatio) ?? 1
}

/** Where a tool puts its parts: the panel beside the picture, layers over the picture, the bar below. */
export interface EditorSlots {
  panel: HTMLElement | null
  frame: HTMLElement | null
  stage: HTMLElement | null
  dock: HTMLElement | null
  /** Called with the gallery ids of a request that was just started. */
  onStarted: (ids: string[]) => void
  openImage: (imageId: string) => void
  /** Set while a tool that was opened from another panel is showing; returns there. */
  back?: () => void
}
export const EditorContext = createContext<EditorSlots | null>(null)
export function useEditor(): EditorSlots {
  const slots = useContext(EditorContext)
  if (!slots) throw new Error('Editor tools render inside the editor.')
  return slots
}

const into = (node: ReactNode, target: HTMLElement | null) => (target && node ? createPortal(node, target) : null)
/** The panel that slides in beside the picture. */
export function Panel({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  const { panel, back } = useEditor()
  return into(<div className="editor-panel-inner" key={title} role="region" aria-label={title}>
    <div className="flex items-center gap-2">
      {back && <button type="button" className="round-btn -ml-2" aria-label="Zurück" onClick={back}><ArrowLeft className="h-[18px] w-[18px]" /></button>}
      <h2>{title}</h2>
    </div>
    {lead && <p className="panel-lead">{lead}</p>}
    {children}
  </div>, panel)
}
/** Laid exactly over the pixels of the picture. */
export function OnPicture({ children }: { children: ReactNode }) { return into(children, useEditor().frame) }
/** Replaces the picture with something that fills the whole stage. */
export function OnStage({ children }: { children: ReactNode }) { return into(children, useEditor().stage) }
/** The action below the picture. */
export function Dock({ children }: { children: ReactNode }) { return into(children, useEditor().dock) }

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="block">
    <span className="field-label">{label}</span>
    {children}
    {hint && <span className="mt-2 block text-[12px] leading-relaxed text-text-muted">{hint}</span>}
  </label>
}

export function Segmented<T extends string | number>({ label, value, options, onChange }: {
  label: string
  value: T
  options: readonly { value: T; label: string; disabled?: boolean; title?: string }[]
  onChange: (value: T) => void
}) {
  return <div>
    <span className="field-label">{label}</span>
    <LiquidTabs label={label} value={value} onChange={onChange} tabs={options} />
  </div>
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'error'; children: ReactNode }) {
  return <p role={tone === 'error' ? 'alert' : undefined} className="notice">{children}</p>
}

/**
 * The one action of a tool that sends a billed request. The estimate sits on
 * the button, so the price is seen before the click and never after.
 */
export function PaidAction({ label, estimate, busy, disabled, onClick, icon, error }: { label: string; estimate?: number; busy?: boolean; disabled?: boolean; onClick: () => void; icon?: ReactNode; error?: string }) {
  return <div className="flex flex-col items-center gap-2 animate-fade-up">
    {error && <Notice tone="error">{error}</Notice>}
    <button type="button" className="btn-primary" disabled={disabled || busy} onClick={onClick} title="Schätzung zum Listenpreis. Abgerechnet wird nach tatsächlichem Token-Verbrauch.">
      {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" /> : icon}
      <span>{label}</span>
      {estimate !== undefined && <span className="font-normal tabular-nums opacity-65">ca. {formatCost(estimate)}</span>}
    </button>
  </div>
}

/** Runs an action with a busy flag and a readable error instead of an unhandled rejection. */
export function useAction(): { busy: boolean; error: string; run: (action: () => Promise<unknown> | unknown) => Promise<void> } {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (action: () => Promise<unknown> | unknown): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Das hat nicht geklappt. Bitte versuche es erneut.')
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

/** Validates a tool request against the real file and returns what it would produce and cost. */
export function useToolPreview(image: GalleryImage, request: ToolRequest | null): { prepared?: PreparedTool; error: string } {
  const [state, setState] = useState<{ prepared?: PreparedTool; error: string }>({ error: '' })
  const key = request ? JSON.stringify(request) : ''
  useEffect(() => {
    if (!request || image.isLoading || !image.filePath) { setState({ error: '' }); return }
    let active = true
    prepareImageTool(image, request)
      .then(prepared => { if (active) setState({ prepared, error: '' }) })
      .catch(cause => { if (active) setState({ error: cause instanceof Error ? cause.message : 'Diese Einstellungen sind nicht möglich.' }) })
    return () => { active = false }
  }, [image.id, image.filePath, image.isLoading, key])
  return state
}

/** `generate` and `runTool` return no ids when the request could not start. */
export function started(ids: string[]): string[] {
  if (!ids.length) throw new Error('Es ist kein fal.ai-Schlüssel hinterlegt. Trage ihn in den Einstellungen ein.')
  return ids
}
