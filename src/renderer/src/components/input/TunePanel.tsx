import { createPortal } from 'react-dom'
import { useDismissOnEscape } from './useDismissOnEscape'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { cn } from '../../lib/utils'

/** Shared timing of every selectable control in the composer. */
export const TUNE_MOTION = 'duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]'

/**
 * The one door to everything secondary in the prompt bar. The bar itself keeps
 * only the per-generation decisions (format, resolution, count, generate);
 * every other option lives in this drawer, which opens inside the prompt card
 * so the glass grows instead of a menu covering the wall. The badge counts
 * settings that deviate from their defaults.
 */
export function TuneMenu({
  badge,
  children,
}: {
  badge: number
  /** Render prop — `close` lets tool rows shut the drawer after acting. */
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [drawer, setDrawer] = useState<HTMLElement | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  useDismissOnEscape(open, () => setOpen(false))
  const close = () => setOpen(false)
  // The drawer sits above the prompt text, outside this row; the card provides the slot.
  useLayoutEffect(() => { setDrawer(button.current?.closest('.prompt-card')?.querySelector<HTMLElement>('[data-tune-slot]') ?? null) }, [])

  return (
    <div className="relative shrink-0">
      <button
        ref={button}
        onClick={() => setOpen(!open)}
        className="chip no-drag"
        aria-expanded={open}
        title="Alle weiteren Einstellungen"
      >
        <SlidersHorizontal className={cn('w-3.5 h-3.5 transition-transform', TUNE_MOTION, open && 'rotate-90')} />
        <span>Optionen</span>
        {badge > 0 && <span key={badge} className="animate-scale-in min-w-4 h-4 px-1 rounded-full bg-white text-black text-[11px] font-semibold flex items-center justify-center tabular-nums">{badge}</span>}
      </button>
      {drawer && createPortal(
        <div className="tune-drawer" data-open={open} inert={!open} role="region" aria-label="Alle weiteren Einstellungen">
          <div><div className="tune-grid">{children(close)}</div></div>
        </div>,
        drawer,
      )}
    </div>
  )
}

/** One setting in the drawer: its name on the left, its choices on the right. */
export function TuneGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="tune-row">
      <div className="tune-label">{label}</div>
      <div className="flex min-w-0 flex-wrap items-center gap-1">{children}</div>
    </div>
  )
}

/** One quiet explanatory line under the options of a group. */
export function TuneHint({ children }: { children: ReactNode }) {
  return <p className="w-full px-0.5 pt-1 text-[12px] leading-snug text-text-muted">{children}</p>
}

/** One selectable chip inside a group. */
export function TuneOption({
  selected,
  onClick,
  disabled,
  title,
  children,
}: {
  selected?: boolean
  onClick?: () => void
  disabled?: boolean
  title?: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      title={title}
      className={cn(
        'option',
        TUNE_MOTION,
        disabled
          ? 'opacity-40 cursor-not-allowed'
          : selected
            ? 'is-selected'
            : 'is-chip'
      )}
    >
      {children}
    </button>
  )
}

/** The moving part of a switch; the surrounding control carries role and state. */
export function SwitchTrack({ checked }: { checked: boolean }) {
  return (
    <span aria-hidden="true" className={cn('relative shrink-0 w-7 h-4 rounded-full transition-colors', TUNE_MOTION, checked ? 'bg-accent-main' : 'bg-white/15')}>
      <span className={cn('absolute top-0.5 left-0.5 w-3 h-3 rounded-full transition-transform', TUNE_MOTION, checked ? 'translate-x-3 bg-black' : 'bg-text-secondary')} />
    </span>
  )
}

/** An on/off setting with its one-line explanation. */
export function TuneSwitch({
  checked,
  onChange,
  label,
  hint,
  trailing,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  hint?: ReactNode
  trailing?: ReactNode
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn('w-full flex items-start gap-3 px-3 py-2 rounded-2xl text-left hover:bg-white/[0.07] transition-colors', TUNE_MOTION)}
    >
      <span className="flex-1 min-w-0">
        <span className="block text-[13px] font-medium text-text-primary">{label}</span>
        {hint && <span className="block mt-0.5 text-[12px] leading-snug text-text-muted">{hint}</span>}
      </span>
      {trailing && <span className="shrink-0 text-[12px] tabular-nums text-text-secondary">{trailing}</span>}
      <span className="pt-0.5"><SwitchTrack checked={checked} /></span>
    </button>
  )
}

/** A full-width action row — for tools that open something else. */
export function TuneRow({
  icon,
  onClick,
  children,
  trailing,
}: {
  icon?: ReactNode
  onClick?: () => void
  children: ReactNode
  trailing?: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('w-full flex items-center gap-3 px-3 py-2 rounded-2xl text-[13px] font-medium text-text-secondary hover:bg-white/[0.07] hover:text-text-primary transition-colors text-left', TUNE_MOTION)}
    >
      {icon && <span className="shrink-0 opacity-80 flex items-center">{icon}</span>}
      <span className="flex-1 min-w-0 truncate">{children}</span>
      {trailing && <span className="shrink-0 text-text-muted">{trailing}</span>}
    </button>
  )
}

/** Miniature rectangle in the proportions of an aspect ratio. */
export function RatioBox({ ratio, size = 14, active }: { ratio: string; size?: number; active?: boolean }) {
  const [w, h] = ratio.split(':').map(Number)
  const maxDim = Math.max(w || 1, h || 1)
  return (
    <div
      className={cn(
        'rounded-[3px] border-[1.5px] transition-colors shrink-0',
        TUNE_MOTION,
        active ? 'border-current bg-current/15' : 'border-current opacity-60'
      )}
      style={{
        width: Math.max(3, Math.round(((w || 1) / maxDim) * size)),
        height: Math.max(3, Math.round(((h || 1) / maxDim) * size)),
      }}
    />
  )
}
