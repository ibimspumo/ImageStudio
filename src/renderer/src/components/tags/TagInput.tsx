import { useState } from 'react'
import { X } from 'lucide-react'

interface TagInputProps {
  tags: string[]
  onTagsChange: (tags: string[]) => void
  suggestions: string[]
}

/** Tags as tokens, with a field that suggests the ones already in use. */
export function TagInput({ tags, onTagsChange, suggestions }: TagInputProps) {
  const [input, setInput] = useState('')
  const [focused, setFocused] = useState(false)
  const query = input.trim().toLowerCase()
  const matches = query ? suggestions.filter(suggestion => suggestion.toLowerCase().includes(query) && !tags.includes(suggestion)).slice(0, 6) : []
  const add = (value: string): void => {
    const tag = value.trim().toLowerCase().replace(/[,\s]+/g, '-')
    if (tag && !tags.includes(tag)) onTagsChange([...tags, tag])
    setInput('')
  }
  return (
    <div className="relative flex flex-wrap items-center gap-1.5">
      {tags.map(tag => <span key={tag} className="token">#{tag}
        <button type="button" aria-label={`Schlagwort ${tag} entfernen`} onClick={() => onTagsChange(tags.filter(item => item !== tag))}><X className="h-3 w-3" /></button>
      </span>)}
      <input aria-label="Schlagwort hinzufügen" value={input} placeholder={tags.length ? 'Weiteres …' : 'Schlagwort hinzufügen …'} className="field !w-auto min-w-[120px] flex-1 !rounded-full !px-3.5 !py-1.5 !text-[12.5px]"
        onChange={event => setInput(event.target.value)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onKeyDown={event => {
          if ((event.key === 'Enter' || event.key === ',') && input) { event.preventDefault(); add(matches[0] ?? input) }
          if (event.key === 'Backspace' && !input && tags.length) onTagsChange(tags.slice(0, -1))
          if (event.key === 'Escape' && input) { event.stopPropagation(); setInput('') }
        }} />
      {focused && matches.length > 0 && <div className="popover animate-scale-in absolute inset-x-0 top-full z-30 mt-1.5 flex flex-wrap gap-1">
        {/* Chosen on mouse-down, before the field loses focus and the list closes. */}
        {matches.map(match => <button key={match} type="button" className="option is-chip" onMouseDown={event => { event.preventDefault(); add(match) }}>#{match}</button>)}
      </div>}
    </div>
  )
}
