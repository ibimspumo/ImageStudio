import { useId } from 'react'

export interface DepthOption<T extends string> {
  value: T
  label: string
  disabled?: boolean
  /** Shown as tooltip, for example why the option is unavailable. */
  title?: string
}

/** A labelled slider; the value is read out to assistive technology and shown as tooltip. */
export function DepthSlider({ label, value, min, max, step, format, onChange }: {
  label: string
  value: number
  min: number
  max: number
  step: number
  format: (value: number) => string
  onChange: (value: number) => void
}) {
  const id = useId()
  const readout = format(value)
  return (
    <div className="flex w-[168px] items-center gap-2.5 animate-fade-up" title={`${label}: ${readout}`}>
      <label htmlFor={id} className="shrink-0 text-[12.5px] text-text-secondary">{label}</label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={readout} onChange={event => onChange(Number(event.target.value))} className="h-4 min-w-0 flex-1 cursor-pointer" />
    </div>
  )
}

export interface DepthSwatch { value: string; label: string }

const SWATCH = 'h-6 w-6 rounded-full transition-transform duration-200 ease-[var(--ease-out)] hover:scale-110'
const CHOSEN = 'scale-110 shadow-[0_0_0_2px_var(--color-surface-0),0_0_0_4px_var(--color-text-primary)]'

/** Light colours to pick from, plus a free colour input. */
export function DepthColorPicker({ label, swatches, value, onChange }: {
  label: string
  swatches: readonly DepthSwatch[]
  value: string
  onChange: (value: string) => void
}) {
  const custom = !swatches.some(swatch => swatch.value === value)
  return (
    <div role="group" aria-label={label} className="flex shrink-0 items-center gap-2 animate-fade-up">
      {swatches.map(swatch => (
        <button key={swatch.value} type="button" aria-label={`${label}: ${swatch.label}`} aria-pressed={swatch.value === value} title={swatch.label}
          onClick={() => onChange(swatch.value)} style={{ backgroundColor: swatch.value }} className={`${SWATCH} ${swatch.value === value ? CHOSEN : ''}`} />
      ))}
      {/* The native colour well, clipped to the same circle as the swatches. */}
      <span className={`${SWATCH} relative overflow-hidden ${custom ? CHOSEN : ''}`} style={{ background: custom ? value : 'var(--spectrum)' }}>
        <input type="color" aria-label={`${label}: eigene Farbe`} title="Eigene Farbe" value={value} onChange={event => onChange(event.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
      </span>
    </div>
  )
}
