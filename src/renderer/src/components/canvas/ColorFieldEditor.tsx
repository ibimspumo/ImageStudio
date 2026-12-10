import { useState, useRef, useCallback, useEffect } from 'react'
import { Plus, X } from 'lucide-react'
import { useCollectionsStore, type AssetCollection } from '../../stores/collections-store'
import { MentionPopup, type MentionItem } from '../input/MentionPopup'
import { compressImage } from '../../lib/image-utils'
import { toDisplayUrl } from '../../stores/gallery-store'

/** A referenced collection in a color field */
export interface CollectionMention {
  collectionId: string
  name: string
  images: string[]  // file paths
}

interface ColorFieldEditorProps {
  colorHex?: string
  placeholder?: string
  value: string
  onChange: (value: string) => void
  attachments: string[]
  onAttachmentsChange: (attachments: string[]) => void
  collectionMentions: CollectionMention[]
  /** Shared with automation so switching modes does not discard references. */
  onCollectionsChange: (collections: CollectionMention[]) => void
}

export function ColorFieldEditor({ colorHex, placeholder, value, onChange, attachments, onAttachmentsChange, collectionMentions, onCollectionsChange }: ColorFieldEditorProps) {
  const [showMentionPopup, setShowMentionPopup] = useState(false)
  const [mentionFilter, setMentionFilter] = useState('')
  const setCollectionMentions = useCallback((update: (previous: CollectionMention[]) => CollectionMention[]) => {
    const next = update(collectionMentions)
    if (next !== collectionMentions) onCollectionsChange(next)
  }, [collectionMentions, onCollectionsChange])
  const editorRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const collections = useCollectionsStore((s) => s.collections)

  // External edits and reopened panels must display the shared description.
  useEffect(() => {
    const editor = editorRef.current
    if (editor && editor.textContent?.trim() !== value.trim()) editor.textContent = value
  }, [value])

  const getTextContent = useCallback((): string => {
    const editor = editorRef.current
    if (!editor) return ''
    return editor.textContent?.trim() || ''
  }, [])

  const handleInput = useCallback(() => {
    const text = getTextContent()
    onChange(text)

    // Check for @mention trigger
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return
    const range = sel.getRangeAt(0)
    const textNode = range.startContainer
    if (textNode.nodeType !== Node.TEXT_NODE) {
      if (showMentionPopup) setShowMentionPopup(false)
      return
    }
    const nodeText = textNode.textContent || ''
    const cursorPos = range.startOffset
    const atIdx = nodeText.lastIndexOf('@', cursorPos - 1)
    if (atIdx >= 0 && collections.length > 0) {
      const charBefore = atIdx > 0 ? nodeText[atIdx - 1] : ' '
      if (charBefore === ' ' || charBefore === '\u00A0' || atIdx === 0) {
        setMentionFilter(nodeText.substring(atIdx + 1, cursorPos).toLowerCase())
        setShowMentionPopup(true)
        return
      }
    }
    if (showMentionPopup) setShowMentionPopup(false)
  }, [getTextContent, onChange, collections, showMentionPopup])

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (showMentionPopup && e.key === 'Escape') {
      e.preventDefault()
      setShowMentionPopup(false)
    }
  }, [showMentionPopup])

  const handleFileSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files) return
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue
      const raw = await new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.readAsDataURL(file)
      })
      const compressed = await compressImage(raw)
      onAttachmentsChange([...attachments, compressed])
    }
    e.target.value = ''
  }, [attachments, onAttachmentsChange])

  const removeAttachment = useCallback((index: number) => {
    onAttachmentsChange(attachments.filter((_, i) => i !== index))
  }, [attachments, onAttachmentsChange])

  const mentionItems: MentionItem[] = collections
    .filter((c) => c.name.toLowerCase().includes(mentionFilter.toLowerCase()))
    .map((collection): MentionItem => ({ type: 'collection', collection }))

  const insertCollectionMention = useCallback((collection: AssetCollection) => {
    const editor = editorRef.current
    if (!editor) return
    editor.focus()
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return
    const range = sel.getRangeAt(0)
    const textNode = range.startContainer

    // Remove the @filter text
    if (textNode.nodeType === Node.TEXT_NODE) {
      const text = textNode.textContent || ''
      const cursorPos = range.startOffset
      const atIdx = text.lastIndexOf('@', cursorPos - 1)
      if (atIdx >= 0) {
        const before = text.substring(0, atIdx)
        const after = text.substring(cursorPos)
        textNode.textContent = before + after
        range.setStart(textNode, atIdx)
        range.setEnd(textNode, atIdx)
      }
    }

    // Track the collection reference
    setCollectionMentions((prev) => {
      // Don't duplicate if same collection already mentioned in this field
      if (prev.some((m) => m.collectionId === collection.id)) return prev
      return [...prev, { collectionId: collection.id, name: collection.name, images: collection.images }]
    })

    // Create styled chip (same pattern as PromptBar)
    const chip = document.createElement('span')
    chip.contentEditable = 'false'
    chip.dataset.collectionId = collection.id
    chip.className = 'prompt-mention prompt-mention--collection mx-0.5 cursor-default select-none'
    const thumbnail = collection.images[0] || ''
    if (thumbnail) {
      const image = document.createElement('img')
      image.src = toDisplayUrl(thumbnail)
      image.className = 'mr-1 inline-block h-4 w-4 rounded-full object-cover align-middle'
      chip.appendChild(image)
    }
    const label = document.createElement('span')
    label.className = 'align-middle'
    label.textContent = `@${collection.name}`
    chip.appendChild(label)

    range.deleteContents()
    range.insertNode(chip)

    // Add space after chip and move cursor there
    const space = document.createTextNode('\u00A0')
    chip.after(space)
    range.setStartAfter(space)
    range.setEndAfter(space)
    sel.removeAllRanges()
    sel.addRange(range)

    onChange(getTextContent())
    setShowMentionPopup(false)
    setMentionFilter('')
  }, [getTextContent, onChange, setCollectionMentions])

  return (
    <div className="relative">
      <div className="field flex flex-col gap-2 !px-3 !py-2.5 focus-within:bg-[var(--hover)]">
        {(collectionMentions.length > 0 || attachments.length > 0) && <div className="flex flex-wrap items-center gap-1.5">
          {collectionMentions.map((mention) => <span key={mention.collectionId} className="token">@{mention.name}
            <button type="button" aria-label={`Sammlung ${mention.name} entfernen`} onClick={() => onCollectionsChange(collectionMentions.filter((item) => item.collectionId !== mention.collectionId))}><X className="h-3 w-3" /></button>
          </span>)}
          {attachments.map((attachment, index) => <span key={index} className="group/tile relative animate-scale-in">
            <img src={attachment} alt="" className="h-10 w-10 rounded-[12px] object-cover" />
            <button type="button" className="round-btn on-picture !absolute -right-1.5 -top-1.5 !h-5 !w-5 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/tile:opacity-100" aria-label={`Bild ${index + 1} entfernen`} onClick={() => removeAttachment(index)}><X className="h-3 w-3" /></button>
          </span>)}
        </div>}
        <div className="flex items-start gap-2">
          {colorHex && <span className="mt-0.5 h-6 w-6 shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgb(255_255_255/25%)]" style={{ backgroundColor: colorHex }} title={colorHex} />}
          <div
            ref={editorRef}
            contentEditable
            role="textbox"
            aria-multiline="true"
            aria-label={colorHex ? `Beschreibung für ${colorHex}` : 'Beschreibung der ganzen Szene'}
            suppressContentEditableWarning
            onInput={handleInput}
            onKeyDown={handleKeyDown}
            data-placeholder={placeholder}
            className="prompt-editor max-h-[72px] min-h-[26px] flex-1 overflow-y-auto text-[13.5px] leading-relaxed"
          />
          <button type="button" className="icon-btn -my-0.5 -mr-1 shrink-0" onClick={() => fileInputRef.current?.click()} title="Bild anhängen" aria-label="Bild anhängen"><Plus className="h-4 w-4" /></button>
        </div>
        <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden" onChange={handleFileSelect} />
      </div>

      {showMentionPopup && mentionItems.length > 0 && <MentionPopup items={mentionItems} onSelectImage={() => {}} onSelectCollection={insertCollectionMention} />}
    </div>
  )
}
