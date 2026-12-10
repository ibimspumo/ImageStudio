import { ComposerPopover } from './ComposerPopover'
import type { AssetCollection } from '../../stores/collections-store'
import type { ImageRef } from '../../types/api'
import { toDisplayUrl } from '../../stores/gallery-store'

export type MentionItem =
  | { type: 'image'; ref: ImageRef }
  | { type: 'collection'; collection: AssetCollection }

interface MentionPopupProps {
  items: MentionItem[]
  onSelectImage: (ref: ImageRef) => void
  onSelectCollection: (collection: AssetCollection) => void
}

const ROW = 'option w-full !min-h-[42px] !justify-start gap-2.5 !pl-1.5'
const THUMB = 'h-8 w-8 shrink-0 rounded-[10px] bg-white/[0.08] object-cover'

/** What an @ in the prompt can stand for: attached pictures and saved collections. */
export function MentionPopup({ items, onSelectImage, onSelectCollection }: MentionPopupProps) {
  if (items.length === 0) return null
  // Choosing happens on mouse-down, so the prompt keeps its caret.
  return (
    <ComposerPopover className="popover stagger flex w-[280px] flex-col gap-0.5">
      {items.map(item => item.type === 'image'
        ? <button key={`image-${item.ref.id}`} type="button" className={ROW} onMouseDown={event => { event.preventDefault(); onSelectImage(item.ref) }}>
          <img src={item.ref.base64} className={THUMB} alt="" />
          <span className="truncate">{item.ref.name}</span>
        </button>
        : <button key={`collection-${item.collection.id}`} type="button" className={ROW} onMouseDown={event => { event.preventDefault(); onSelectCollection(item.collection) }}>
          {item.collection.images[0] ? <img src={toDisplayUrl(item.collection.images[0])} className={THUMB} alt="" /> : <span className={THUMB} />}
          <span className="truncate">@{item.collection.name}</span>
          <span className="ml-auto pl-3 font-normal tabular-nums text-text-muted">{item.collection.images.length}</span>
        </button>)}
    </ComposerPopover>
  )
}
