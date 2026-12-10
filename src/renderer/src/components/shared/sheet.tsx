import type { FormEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SwitchTrack } from '../input/TunePanel'
import { useDismissOnEscape } from '../input/useDismissOnEscape'
import { cn } from '../../lib/utils'

/** A support page inside the sheet: one scrolling column under a large title. `lead` turns the title into the page's one statement; `narrow` suits a page of settings rather than pictures. */
export function SheetPage({ title, lead, narrow, actions, children }: { title: string; lead?: boolean; narrow?: boolean; actions?: ReactNode; children: ReactNode }) {
  return <div className="h-full min-h-0 flex-1 overflow-y-auto">
    <div className={`mx-auto flex flex-col gap-8 px-7 pb-16 pt-9 sm:px-12 ${narrow ? 'max-w-[720px]' : 'max-w-[1000px]'}`}>
      {/* The sheet's close button sits in the top right corner. */}
      <header className="flex min-h-[40px] flex-wrap items-center gap-2 pr-12">
        <h1 className={`mr-auto font-semibold tracking-tight ${lead ? 'max-w-[14ch] pt-4 text-[52px] leading-[.95]' : 'text-[34px] leading-none'}`}>{title}</h1>
        {actions}
      </header>
      {children}
    </div>
  </div>
}

/** A group of a few rows under a display heading. Space separates the groups, not frames. */
export function SheetSection({ title, id, aside, children, className }: { title: string; id?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return <section aria-labelledby={id} className={cn('flex flex-col gap-3', className)}>
    <div className="flex items-center gap-3">
      <h2 id={id} className="mr-auto text-[22px] font-semibold leading-tight tracking-tight">{title}</h2>
      {aside}
    </div>
    {children}
  </section>
}

/** One line for a page with nothing in it, and the one thing to do about that. */
export function EmptyLine({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="flex flex-col items-start gap-4 py-10 animate-fade-up">
    <p className="text-[15px] text-text-secondary">{children}</p>
    {action}
  </div>
}

/** A checkbox drawn as a switch. The input carries role, name and focus; the track only shows the state. */
export function Switch({ label, checked, onChange, disabled, title }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; title?: string }) {
  return <span className={cn('relative inline-flex shrink-0 items-center p-1.5', disabled && 'opacity-40')} title={title}>
    {/* The input lies invisibly over the track, so pointer, keyboard and assistive technology all reach the real control. */}
    <input type="checkbox" aria-label={label} className="peer absolute inset-0 z-[1] h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />
    <span className="inline-flex origin-center scale-[1.35] rounded-full peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-white"><SwitchTrack checked={checked} /></span>
  </span>
}

/** The same switch for a state that only changes once the app has confirmed it, such as a connection. */
export function SwitchButton({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="inline-flex shrink-0 rounded-full p-1.5 disabled:opacity-40" onClick={() => onChange(!checked)}>
    <span className="inline-flex origin-center scale-[1.35]"><SwitchTrack checked={checked} /></span>
  </button>
}

/** A setting that is on or off: its name on the left, the switch on the right, the explanation as tooltip. */
export function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return <label className="flex min-h-[40px] cursor-pointer items-center justify-between gap-6" title={hint}>
    <span aria-hidden="true" className="text-[14px] text-text-primary">{label}</span>
    <Switch label={label} checked={checked} onChange={onChange} disabled={disabled} />
  </label>
}

interface ModalProps {
  label: string
  onClose: () => void
  /** Renders the dialog as a form; Enter submits. */
  onSubmit?: (event: FormEvent) => void
  /** A question that must be answered before going on. */
  alert?: boolean
  /** Dismissal is held back while something is being saved. */
  busy?: boolean
  className?: string
  children: ReactNode
}

/** A small dialog over everything: glass on a blurred scrim. Escape and a click beside it dismiss it. */
export function Modal({ label, onClose, onSubmit, alert, busy, className, children }: ModalProps) {
  const dismiss = (): void => { if (!busy) onClose() }
  useDismissOnEscape(true, dismiss)
  const shared = {
    role: alert ? 'alertdialog' : 'dialog',
    'aria-modal': true,
    'aria-label': label,
    className: cn('surface flex max-h-full w-full max-w-md flex-col gap-4 overflow-y-auto rounded-[30px] p-6 animate-scale-in', className),
    onClick: (event: React.MouseEvent) => event.stopPropagation(),
  } as const
  return createPortal(<div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-5 backdrop-blur-xl animate-overlay-in" onClick={dismiss}>
    {onSubmit ? <form {...shared} onSubmit={onSubmit}>{children}</form> : <div {...shared}>{children}</div>}
  </div>, document.body)
}

/** The row of actions that ends a dialog: quiet ones first, the one that commits last. */
export function ModalActions({ children }: { children: ReactNode }) {
  return <div className="mt-1 flex flex-wrap items-center justify-end gap-2">{children}</div>
}
