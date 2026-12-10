import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { ComposerPopover } from '../input/ComposerPopover'
import { useDismissOnEscape } from '../input/useDismissOnEscape'
import { useThumbnailMetaPromptsStore } from '../../stores/thumbnail-meta-prompts-store'

const ROW = 'option w-full !min-h-[38px] !justify-start'

/**
 * Saved rule blocks for thumbnail mode, for example one per channel format.
 * The chosen one goes out below the built-in rules and above the prompt, so it
 * wins. Creating, editing and deleting happen inside the popup.
 */
export function MetaPromptSelector() {
  const [open, setOpen] = useState(false)
  /** null = the list, 'new' = a new block, otherwise the id being edited. */
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState({ name: '', text: '' })
  const { prompts, activeId, setActive, addPrompt, updatePrompt, removePrompt } = useThumbnailMetaPromptsStore()
  const active = prompts.find(prompt => prompt.id === activeId)
  const close = (): void => { setOpen(false); setEditing(null) }
  useDismissOnEscape(open, close)

  const startEdit = (id: string | 'new'): void => {
    const prompt = prompts.find(item => item.id === id)
    setDraft({ name: prompt?.name ?? '', text: prompt?.text ?? '' })
    setEditing(id)
  }
  const complete = !!draft.name.trim() && !!draft.text.trim()
  const save = (): void => {
    if (!complete || !editing) return
    if (editing === 'new') addPrompt(draft.name.trim(), draft.text.trim())
    else updatePrompt(editing, { name: draft.name.trim(), text: draft.text.trim() })
    setEditing(null)
  }
  const choose = (id: string | null): void => { setActive(id); close() }

  return (
    <div className="relative shrink-0">
      <button type="button" className={`chip no-drag max-w-[220px] ${active ? 'is-selected' : ''}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => (open ? close() : setOpen(true))}
        title="Eigene Regeln für deinen Kanal. Sie gelten vor den eingebauten Regeln.">
        <span className="truncate">{active ? active.name : 'Eigene Regeln'}</span>
      </button>

      <ComposerPopover open={open} onDismiss={close} className="popover w-[320px]">
        {editing !== null
          ? <form className="flex flex-col gap-2 p-1" onSubmit={event => { event.preventDefault(); save() }}>
            <input autoFocus aria-label="Name der Regeln" className="field" value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} placeholder="Name, z. B. „Hauptkanal“" />
            <textarea aria-label="Regeln" rows={7} className="field resize-none leading-relaxed" value={draft.text} onChange={event => setDraft({ ...draft, text: event.target.value })} placeholder="Was für jedes Thumbnail dieses Kanals gilt …" />
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-quiet" onClick={() => setEditing(null)}>Abbrechen</button>
              <button type="submit" className="send-btn !px-5" disabled={!complete}>Speichern</button>
            </div>
          </form>
          : <div role="group" aria-label="Eigene Regeln" className="flex flex-col gap-0.5">
            <button type="button" className={ROW} aria-pressed={!active} onClick={() => choose(null)}>Keine</button>
            {prompts.map(prompt => <div key={prompt.id} className="group flex items-center gap-0.5">
              <button type="button" className={`${ROW} min-w-0 flex-1`} aria-pressed={prompt.id === activeId} title={prompt.text.replace(/\s+/g, ' ').slice(0, 240)} onClick={() => choose(prompt.id)}><span className="truncate">{prompt.name}</span></button>
              <span className="flex opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100">
                <button type="button" className="icon-btn" aria-label={`${prompt.name} bearbeiten`} onClick={() => startEdit(prompt.id)}><Pencil className="h-3.5 w-3.5" /></button>
                <button type="button" className="icon-btn" aria-label={`${prompt.name} löschen`} onClick={() => removePrompt(prompt.id)}><Trash2 className="h-3.5 w-3.5" /></button>
              </span>
            </div>)}
            <button type="button" className={`${ROW} gap-2`} onClick={() => startEdit('new')}><Plus className="h-4 w-4" />Neue Regeln</button>
          </div>}
      </ComposerPopover>
    </div>
  )
}
