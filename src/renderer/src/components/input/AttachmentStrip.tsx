import { Plus, X } from 'lucide-react'
import type { ImageRef } from '../../types/api'
import { toDisplayUrl } from '../../stores/gallery-store'

export interface CollectionRef {
  id: string
  collectionId: string
  name: string
  thumbnail: string
  images: string[]
}

interface AttachmentStripProps {
  imageRefs: ImageRef[]
  collectionRefs: CollectionRef[]
  onRemoveImage: (id: string) => void
  onRemoveCollection: (id: string) => void
  onAddMore: () => void
}

/** What is attached to the prompt: collections as tokens, single pictures as small tiles. */
export function AttachmentStrip({ imageRefs, collectionRefs, onRemoveImage, onRemoveCollection, onAddMore }: AttachmentStripProps) {
  if (!imageRefs.length && !collectionRefs.length) return null
  return (
    <div className="flex items-center gap-2 overflow-x-auto px-5 pb-3 pt-1">
      {collectionRefs.map(collection => <span key={collection.id} className="token shrink-0 !pl-1.5" title={`${collection.images.length} Bilder`}>
        {collection.thumbnail && <img src={toDisplayUrl(collection.thumbnail)} alt="" className="h-5 w-5 rounded-full object-cover" />}
        <span className="pl-1">@{collection.name}</span>
        <button type="button" aria-label={`Sammlung ${collection.name} entfernen`} onClick={() => onRemoveCollection(collection.id)}><X className="h-3 w-3" /></button>
      </span>)}
      {imageRefs.map(reference => <div key={reference.id} className="group/tile relative shrink-0 animate-scale-in" title={reference.name}>
        <img src={reference.base64} alt={reference.name} className="h-12 w-12 rounded-[14px] object-cover shadow-[0_6px_16px_-6px_rgb(0_0_0/70%)]" />
        <button type="button" className="round-btn on-picture !absolute -right-1.5 -top-1.5 !h-5 !w-5 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/tile:opacity-100" aria-label={`Referenz ${reference.name} entfernen`}
          onClick={() => onRemoveImage(reference.id)}><X className="h-3 w-3" /></button>
      </div>)}
      {imageRefs.length > 0 && <button type="button" className="control no-drag h-12 w-12 shrink-0 !rounded-[14px]" aria-label="Weitere Referenzbilder hinzufügen" title="Weitere Referenzbilder hinzufügen" onClick={onAddMore}><Plus className="h-4 w-4" /></button>}
    </div>
  )
}
