import { useState } from 'react'
import { createPortal } from 'react-dom'
import { getPrintFormatOptions, type PrintFormat } from '../../../../shared/print-prompt'
import { useSettingsStore } from '../../stores/settings-store'
import { importMediaToGallery } from '../../lib/media-actions'

/** The import dialog. It has no trigger of its own; whoever offers importing opens it. */
export function MediaImport({ open, onClose, onImported, importMode }: { open: boolean; onClose: () => void; onImported: (section: 'image' | 'print') => void; importMode?: 'print' }) {
  const [printFormat, setPrintFormat] = useState<PrintFormat>(useSettingsStore.getState().defaultPrintFormat)
  const [source, setSource] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const media = await importMediaToGallery({ source, importMode, printFormat: importMode === 'print' ? printFormat : undefined })
      onImported(media.isPrint ? 'print' : 'image')
      setSource('')
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally { setBusy(false) }
  }

  if (!open) return null
  return createPortal(<div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-5 backdrop-blur-xl animate-overlay-in" onClick={() => !busy && onClose()}>
    <form role="dialog" aria-modal="true" aria-label="Bild importieren" onClick={event => event.stopPropagation()} onSubmit={submit} className="surface flex w-full max-w-md flex-col gap-4 rounded-[30px] p-6 animate-scale-in">
      <h2 className="text-[22px] font-semibold tracking-tight">{importMode === 'print' ? 'Print-Design importieren' : 'Bild importieren'}</h2>
      <input id="media-import-source" autoFocus aria-label="Bild-URL oder Dateipfad" value={source} onChange={event => setSource(event.target.value)} placeholder="Bildlink oder Dateipfad" className="field select-text" />
      {importMode === 'print' && <select aria-label="Print-Importformat" value={printFormat} onChange={event => setPrintFormat(event.target.value as PrintFormat)} className="field">
        {getPrintFormatOptions(printFormat).map(format => <option key={format.id} value={format.id}>{format.name}{format.widthMm ? ` · ${format.widthMm} × ${format.heightMm} mm` : ''}</option>)}
      </select>}
      {error && <p role="alert" className="notice">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-quiet" onClick={onClose}>Abbrechen</button>
        <button type="submit" className="send-btn !px-5" disabled={busy || !source.trim()}>{busy ? 'Importiert …' : 'Hinzufügen'}</button>
      </div>
    </form>
  </div>, document.body)
}
