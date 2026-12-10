import { useRef, useState, type DragEvent } from 'react'
import { Plus, Search, Trash2, X } from 'lucide-react'
import { useCollectionsStore, type AssetCollection } from '../../stores/collections-store'
import { compressImage } from '../../lib/image-utils'
import { logger } from '../../lib/logger'
import { toDisplayUrl } from '../../stores/gallery-store'
import { EmptyLine, Modal, ModalActions, SheetPage } from '../shared/sheet'

interface CollectionsDialogProps {
  onUseCollection?: (id: string) => void
}

/** `id` is set while an existing collection is edited. */
interface Draft { id?: string; name: string; images: string[] }

function readCompressed(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error('Die Datei konnte nicht gelesen werden.'))
    reader.readAsDataURL(file)
  }).then(compressImage)
}

/** How the three pictures of a stack lie on top of one another; the top one comes last. */
const STACK = ['-rotate-[7deg] -translate-x-[9%] scale-[.9]', 'rotate-[5deg] translate-x-[9%] scale-[.94]', '']
const STACK_FANNED = ['group-hover:-rotate-[13deg] group-hover:-translate-x-[20%]', 'group-hover:rotate-[11deg] group-hover:translate-x-[20%]', 'group-hover:-translate-y-[4%]']

function CollectionStack({ collection, onUse, onEdit, onDelete }: { collection: AssetCollection; onUse?: () => void; onEdit: () => void; onDelete: () => void }) {
  const pictures = collection.images.slice(0, 3).reverse()
  return <article className="group relative flex flex-col items-center gap-4 rounded-[26px] px-4 pb-4 pt-7 transition-colors duration-300 hover:bg-white/[0.05] focus-within:bg-white/[0.05]">
    <div className="relative aspect-square w-[62%]">
      {pictures.map((image, index) => {
        const layer = index + (3 - pictures.length)
        return <img key={image} src={toDisplayUrl(image)} alt="" loading="lazy" draggable={false}
          className={`absolute inset-0 h-full w-full rounded-[18px] object-cover shadow-[0_18px_40px_-18px_rgb(0_0_0/90%)] transition-transform duration-500 ease-[var(--ease-out)] ${STACK[layer]} ${STACK_FANNED[layer]}`} />
      })}
    </div>
    <h3 className="max-w-full truncate text-[14px] font-semibold">@{collection.name}</h3>
    <button type="button" className="absolute inset-0 rounded-[inherit]" aria-label={`Sammlung ${collection.name} bearbeiten`} onClick={onEdit} />
    {/* The count gives way to the actions while the pointer or the focus is on the card. */}
    <div className="relative -mt-3 flex h-9 w-full items-center justify-center">
      <p className="text-[12px] text-text-muted transition-opacity duration-200 group-focus-within:opacity-0 group-hover:opacity-0">{collection.images.length === 1 ? '1 Bild' : `${collection.images.length} Bilder`}</p>
      <div className="absolute inset-0 flex items-center justify-center gap-1 opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100">
        {onUse && <button type="button" className="chip !h-9" title="Im Prompt als Referenz verwenden" onClick={onUse}>Verwenden</button>}
        <button type="button" className="round-btn !h-9 !w-9" aria-label={`Sammlung ${collection.name} löschen`} onClick={onDelete}><Trash2 className="h-4 w-4" /></button>
      </div>
    </div>
  </article>
}

export function CollectionsDialog({ onUseCollection }: CollectionsDialogProps) {
  const { collections, addCollection, updateCollection, removeCollection } = useCollectionsStore()
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [dropping, setDropping] = useState(false)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const query = search.trim().toLocaleLowerCase('de')
  const shown = collections.filter(collection => collection.name.toLocaleLowerCase('de').includes(query))

  const addFiles = async (files: Iterable<File>): Promise<void> => {
    setError('')
    try {
      const images = await Promise.all([...files].filter(file => file.type.startsWith('image/')).map(readCompressed))
      setDraft(current => current && { ...current, images: [...current.images, ...images] })
    } catch (cause) {
      logger.error('CollectionsDialog', 'Reading reference images failed', cause)
      setError('Mindestens ein Bild konnte nicht gelesen werden.')
    }
  }
  const drag = (event: DragEvent, depth: number): void => {
    event.preventDefault()
    dragDepth.current = Math.max(0, dragDepth.current + depth)
    setDropping(dragDepth.current > 0)
  }
  const save = (): void => {
    if (!draft || !draft.name.trim()) return
    if (draft.id) updateCollection(draft.id, { name: draft.name.trim(), images: draft.images })
    else addCollection(draft.name.trim(), draft.images)
    setDraft(null)
  }
  const startCreate = (): void => { setError(''); setDraft({ name: '', images: [] }) }

  return <>
    <SheetPage title="Referenzen" actions={<>
      {collections.length > 0 && <label className="topbar-search" data-filled={!!search}>
        <Search className="h-[18px] w-[18px]" />
        <input aria-label="Sammlungen suchen" value={search} onChange={event => setSearch(event.target.value)} placeholder="Suchen" />
      </label>}
      <button type="button" className="send-btn !px-5" onClick={startCreate}><Plus className="h-4 w-4" />Neue Sammlung</button>
    </>}>
      {!collections.length && <EmptyLine>Sammle Bilder einer Person, eines Produkts oder einer Marke und rufe sie im Prompt mit @ auf.</EmptyLine>}
      {collections.length > 0 && !shown.length && <EmptyLine>Nichts gefunden.</EmptyLine>}
      <div className="stagger grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3">
        {shown.map(collection => <CollectionStack key={collection.id} collection={collection}
          onUse={onUseCollection && (() => onUseCollection(collection.id))}
          onEdit={() => { setError(''); setDraft({ id: collection.id, name: collection.name, images: [...collection.images] }) }}
          onDelete={() => removeCollection(collection.id)} />)}
      </div>
    </SheetPage>

    {draft && <Modal label={draft.id ? 'Sammlung bearbeiten' : 'Neue Sammlung'} onClose={() => setDraft(null)} onSubmit={event => { event.preventDefault(); save() }} className="!max-w-lg">
      <div className="flex items-center gap-2" onDragEnter={event => drag(event, 1)} onDragLeave={event => drag(event, -1)}>
        <span aria-hidden="true" className="text-[22px] font-semibold text-text-muted">@</span>
        <input autoFocus aria-label="Name" className="field !text-[16px]" value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value.replace(/\s/g, '-') })} placeholder="z. B. Axel" />
      </div>
      <div className={`grid grid-cols-5 gap-2 rounded-[22px] transition-shadow duration-200 ${dropping ? 'drop-active' : ''}`}
        onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' }} onDragEnter={event => drag(event, 1)} onDragLeave={event => drag(event, -1)}
        onDrop={event => { drag(event, -dragDepth.current); void addFiles(event.dataTransfer.files) }}>
        {draft.images.map((image, index) => <div key={`${index}-${image.slice(-24)}`} className="group/picture relative aspect-square animate-scale-in">
          <img src={toDisplayUrl(image)} alt="" className="h-full w-full rounded-[16px] object-cover" />
          <button type="button" className="round-btn on-picture !absolute right-1 top-1 !h-7 !w-7 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/picture:opacity-100" aria-label={`Bild ${index + 1} entfernen`}
            onClick={() => setDraft({ ...draft, images: draft.images.filter((_, position) => position !== index) })}><X className="h-3.5 w-3.5" /></button>
        </div>)}
        <button type="button" className="control aspect-square !rounded-[16px]" aria-label="Bilder hinzufügen" title="Bilder hinzufügen oder hierher ziehen" onClick={() => fileInput.current?.click()}><Plus className="h-5 w-5" /></button>
      </div>
      <input ref={fileInput} type="file" accept="image/*" multiple className="hidden" onChange={event => { if (event.target.files) void addFiles(event.target.files); event.target.value = '' }} />
      {error && <p role="alert" className="notice">{error}</p>}
      <ModalActions>
        <button type="button" className="btn-quiet" onClick={() => setDraft(null)}>Abbrechen</button>
        <button type="submit" className="send-btn !px-5" disabled={!draft.name.trim() || (!draft.id && !draft.images.length)}>Speichern</button>
      </ModalActions>
    </Modal>}
  </>
}
