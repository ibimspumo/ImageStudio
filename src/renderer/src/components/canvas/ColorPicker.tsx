import { useState, useRef, useEffect } from 'react'
import { cn } from '../../lib/utils'
import { useDismissOnEscape } from '../input/useDismissOnEscape'

const PALETTE = [
  '#FF0000', '#FF6600', '#FFCC00', '#00CC00', '#0066FF', '#9933FF',
  '#FF3399', '#FFFFFF', '#CCCCCC', '#999999', '#666666', '#333333',
  '#000000', '#804000', '#FF9999', '#FFCC99', '#FFFFCC', '#CCFFCC',
  '#CCCCFF', '#FF99CC', '#00CCCC', '#FF6666', '#66CC66', '#6699FF',
]

interface ColorPickerProps {
  value: string
  onChange: (color: string) => void
}

export function ColorPicker({ value, onChange }: ColorPickerProps) {
  const [open, setOpen] = useState(false)
  const [hexInput, setHexInput] = useState(value)
  const panelRef = useRef<HTMLDivElement>(null)
  useDismissOnEscape(open, () => setOpen(false))

  useEffect(() => {
    setHexInput(value)
  }, [value])

  useEffect(() => {
    if (!open) return
    const handleClick = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [open])

  const handleHexChange = (hex: string) => {
    setHexInput(hex)
    if (/^#[0-9A-Fa-f]{6}$/.test(hex)) {
      onChange(hex)
    }
  }

  return (
    <div className="relative" ref={panelRef}>
      <button type="button" className="round-btn no-drag" aria-label="Farbe" aria-expanded={open} title="Farbe" onClick={() => setOpen(!open)}>
        <span className="h-6 w-6 rounded-full shadow-[inset_0_0_0_1px_rgb(255_255_255/30%)]" style={{ backgroundColor: value }} />
      </button>

      {open && (
        <div className="popover animate-scale-in absolute left-0 top-full z-30 mt-2 flex w-[232px] flex-col gap-3 !p-3" style={{ transformOrigin: 'top left' }}>
          <div className="grid grid-cols-6 gap-2">
            {PALETTE.map((color) => (
              <button key={color} type="button" aria-label={color} aria-pressed={value === color} onClick={() => { onChange(color); setOpen(false) }}
                className={cn('h-7 w-7 rounded-full transition-transform duration-200 ease-[var(--ease-out)] hover:scale-110', value === color ? 'scale-110 shadow-[0_0_0_2px_var(--color-surface-0),0_0_0_4px_var(--color-text-primary)]' : 'shadow-[inset_0_0_0_1px_rgb(255_255_255/18%)]')}
                style={{ backgroundColor: color }} />
            ))}
          </div>
          <input type="text" aria-label="Farbe als HEX" value={hexInput} onChange={(e) => handleHexChange(e.target.value)} placeholder="#FF0000" className="field font-mono !text-[13px]" />
        </div>
      )}
    </div>
  )
}
