import { useState } from 'react'
import { Plus, Search, Trash2 } from 'lucide-react'
import { usePresetsStore, type StylePreset } from '../../stores/presets-store'
import { EmptyLine, Modal, ModalActions, SheetPage } from '../shared/sheet'

interface PresetsDialogProps {
  onUsePreset?: (id: string) => void
}

/** `id` is set while an existing style is edited. */
interface Draft { id?: string; name: string; suffix: string; icon: string }

function PresetRow({ preset, onUse, onEdit, onDelete }: { preset: StylePreset; onUse?: () => void; onEdit: () => void; onDelete?: () => void }) {
  return <article className="panel-row group relative" title={preset.suffix}>
    <span aria-hidden="true" className="panel-thumb flex items-center justify-center bg-white/[0.06] text-[22px]">{preset.icon || '✦'}</span>
    <span className="min-w-0 flex-1">
      <h3 className="truncate text-[14px] font-medium text-text-primary">{preset.name}</h3>
      <p className="truncate text-[12px] text-text-muted">{preset.suffix}</p>
    </span>
    <button type="button" className="absolute inset-0 rounded-[inherit]" aria-label={`Stil ${preset.name} bearbeiten`} onClick={onEdit} />
    <span className="relative flex items-center gap-1 opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100">
      {onUse && <button type="button" className="chip !h-8" title="Für das nächste Bild verwenden" onClick={onUse}>Verwenden</button>}
      {onDelete && <button type="button" className="icon-btn" aria-label={`Stil ${preset.name} löschen`} onClick={onDelete}><Trash2 className="h-4 w-4" /></button>}
    </span>
  </article>
}

export function PresetsDialog({ onUsePreset }: PresetsDialogProps) {
  const { presets, addPreset, updatePreset, removePreset } = usePresetsStore()
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const query = search.trim().toLocaleLowerCase('de')
  const shown = presets.filter(preset => preset.name.toLocaleLowerCase('de').includes(query))
  const complete = !!draft && !!draft.name.trim() && !!draft.suffix.trim()
  const save = (): void => {
    if (!draft || !complete) return
    if (draft.id) updatePreset(draft.id, { name: draft.name.trim(), suffix: draft.suffix.trim(), icon: draft.icon || undefined })
    else addPreset(draft.name.trim(), draft.suffix.trim(), draft.icon || undefined)
    setDraft(null)
  }

  return <>
    <SheetPage title="Stile" actions={<>
      {presets.length > 0 && <label className="topbar-search" data-filled={!!search}>
        <Search className="h-[18px] w-[18px]" />
        <input aria-label="Stile suchen" value={search} onChange={event => setSearch(event.target.value)} placeholder="Suchen" />
      </label>}
      <button type="button" className="send-btn !px-5" onClick={() => setDraft({ name: '', suffix: '', icon: '' })}><Plus className="h-4 w-4" />Neuer Stil</button>
    </>}>
      {!presets.length && <EmptyLine>Ein Stil ist ein Stück Beschreibung, das an deinen Prompt angehängt wird.</EmptyLine>}
      {presets.length > 0 && !shown.length && <EmptyLine>Nichts gefunden.</EmptyLine>}
      <div className="stagger grid grid-cols-1 gap-2 md:grid-cols-2">
        {shown.map(preset => <PresetRow key={preset.id} preset={preset}
          onUse={onUsePreset && (() => onUsePreset(preset.id))}
          onEdit={() => setDraft({ id: preset.id, name: preset.name, suffix: preset.suffix, icon: preset.icon ?? '' })}
          onDelete={preset.isBuiltIn ? undefined : () => removePreset(preset.id)} />)}
      </div>
    </SheetPage>

    {draft && <Modal label={draft.id ? 'Stil bearbeiten' : 'Neuer Stil'} onClose={() => setDraft(null)} onSubmit={event => { event.preventDefault(); save() }}>
      <div className="flex gap-2">
        <input aria-label="Symbol" title="Ein Emoji als Symbol" className="field !w-14 !px-0 text-center !text-[18px]" maxLength={4} value={draft.icon} onChange={event => setDraft({ ...draft, icon: event.target.value })} placeholder="✦" />
        <input autoFocus aria-label="Name" className="field !text-[16px]" value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} placeholder="Mein Stil" />
      </div>
      <textarea aria-label="Stilbeschreibung" title="Wird an deinen Prompt angehängt" rows={4} className="field resize-none" value={draft.suffix} onChange={event => setDraft({ ...draft, suffix: event.target.value })} placeholder="cinematic lighting, film grain, dramatic shadows..." />
      <ModalActions>
        <button type="button" className="btn-quiet" onClick={() => setDraft(null)}>Abbrechen</button>
        <button type="submit" className="send-btn !px-5" disabled={!complete}>Speichern</button>
      </ModalActions>
    </Modal>}
  </>
}
