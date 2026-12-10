import { useRef, useState } from 'react'
import { AtSign, Brush, FileText, Film, ImagePlus, Plus, X } from 'lucide-react'
import { AVAILABLE_MODELS } from '../../types/api'
import { ComposerPopover } from './ComposerPopover'
import { useDismissOnEscape } from './useDismissOnEscape'
import { isContextSource } from './composer'

const LIMIT = AVAILABLE_MODELS[0].maxContextFileBytes
const LIMIT_MB = Math.round(LIMIT / (1024 * 1024))
const isPdf = (source: string): boolean => /\.pdf($|[?#])/i.test(source)

interface Props {
  onPickImages: () => void
  onCollections?: () => void
  onCanvas?: () => void
  /** Video and PDF context; omitted where the request cannot carry any. */
  context?: { videoUrl: string; pdfUrl: string; onChange: (patch: { videoUrl?: string; pdfUrl?: string }) => void }
}

/**
 * Everything that can be added to a prompt lives behind the one plus: pictures,
 * a collection, a sketch, or a video or PDF for the model to look at.
 */
export function AttachMenu({ onPickImages, onCollections, onCanvas, context }: Props) {
  const [open, setOpen] = useState(false)
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  useDismissOnEscape(open, () => setOpen(false))
  const close = (): void => { setOpen(false); setLink(''); setError('') }

  const attach = (source: string): void => {
    if (!isContextSource(source)) { setError('Das ist weder ein Link noch eine Datei.'); return }
    context?.onChange(isPdf(source) ? { pdfUrl: source } : { videoUrl: source })
    close()
  }
  const pickFile = (file: File | undefined): void => {
    if (!file) return
    if (file.size > LIMIT) { setError(`„${file.name}“ ist größer als ${LIMIT_MB} MB.`); return }
    const path = window.api.getPathForFile(file)
    if (path) attach(path)
    else setError('Diese Datei hat keinen lokalen Pfad.')
  }
  const row = (label: string, Icon: typeof Plus, action: () => void) => <button type="button" role="menuitem" className="option w-full !justify-start !min-h-[40px] gap-3" onClick={() => { close(); action() }}><Icon className="h-4 w-4" />{label}</button>

  return <div className="relative shrink-0">
    <button type="button" className="round-btn no-drag -ml-1 bg-white/[0.08]" aria-label="Hinzufügen" aria-haspopup="menu" aria-expanded={open} title="Bilder, Sammlung, Skizze, Video oder PDF hinzufügen" onClick={() => setOpen(!open)}>
      <Plus className="h-[18px] w-[18px] transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]" style={{ transform: open ? 'rotate(45deg)' : undefined }} />
    </button>
    <ComposerPopover open={open} onDismiss={close} className="popover w-[300px]">
      <div role="menu" aria-label="Hinzufügen" className="stagger flex flex-col">
        {row('Bilder als Referenz', ImagePlus, onPickImages)}
        {onCollections && row('Sammlung', AtSign, onCollections)}
        {onCanvas && row('Skizze zeichnen', Brush, onCanvas)}
        {context && <form className="mt-1 flex items-center gap-1 rounded-full bg-white/[0.07] py-1 pl-4 pr-1" onSubmit={event => { event.preventDefault(); if (link.trim()) attach(link.trim()) }}>
          <input aria-label="Link zu einem Video oder PDF" value={link} onChange={event => { setLink(event.target.value); setError('') }} placeholder="Video- oder PDF-Link" className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" />
          <button type="button" className="icon-btn" aria-label="Video- oder PDF-Datei wählen" title={`Datei wählen, bis ${LIMIT_MB} MB`} onClick={() => picker.current?.click()}><Film className="h-4 w-4" /></button>
          <input ref={picker} type="file" accept="video/*,application/pdf,.pdf" className="hidden" onChange={event => { pickFile(event.target.files?.[0]); event.target.value = '' }} />
        </form>}
        {error && <p role="alert" className="px-3 pt-2 text-[12px] text-danger">{error}</p>}
      </div>
    </ComposerPopover>
  </div>
}

/** A video or PDF the model looks at, shown next to the reference pictures. */
export function ContextToken({ source, onRemove }: { source: string; onRemove: () => void }) {
  const Icon = isPdf(source) ? FileText : Film
  const name = /^https?:/i.test(source) ? source.replace(/^https?:\/\/(www\.)?/i, '') : source.split(/[/\\]/).pop() ?? source
  return <span className="token max-w-[260px]" title={source}>
    <Icon className="h-3.5 w-3.5 flex-none" /><span className="truncate">{name}</span>
    <button type="button" aria-label={`${isPdf(source) ? 'PDF' : 'Video'} entfernen`} onClick={onRemove}><X className="h-3 w-3" /></button>
  </span>
}
