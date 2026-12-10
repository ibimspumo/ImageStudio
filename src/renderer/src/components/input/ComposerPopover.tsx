import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '../../lib/utils'

const EXIT_MS = 160

/** Keeps a closing element mounted for its exit transition. */
function usePresence(open: boolean): { mounted: boolean; visible: boolean } {
  const [mounted, setMounted] = useState(open)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (open) {
      setMounted(true)
      const frame = requestAnimationFrame(() => setVisible(true))
      return () => cancelAnimationFrame(frame)
    }
    setVisible(false)
    const timer = setTimeout(() => setMounted(false), EXIT_MS)
    return () => clearTimeout(timer)
  }, [open])
  return { mounted, visible }
}

interface ComposerPopoverProps {
  /** Omit for a popover that its parent mounts and unmounts itself. */
  open?: boolean
  /** Clicking outside calls this; without it the popover has no backdrop. */
  onDismiss?: () => void
  children: ReactNode
  className?: string
  style?: CSSProperties
}

/** Menus escape composer/modal overflow and stay inside the visible window. */
export function ComposerPopover({ open = true, onDismiss, children, className, style }: ComposerPopoverProps) {
  const { mounted, visible } = usePresence(open)
  if (!mounted) return null
  return (
    <>
      {onDismiss && open && <div className="fixed inset-0 z-[79]" onClick={onDismiss} />}
      <PopoverPanel visible={visible} className={className} style={style}>{children}</PopoverPanel>
    </>
  )
}

function PopoverPanel({ visible, children, className, style }: { visible: boolean; children: ReactNode; className?: string; style?: CSSProperties }) {
  const anchor = useRef<HTMLSpanElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<CSSProperties>({ visibility: 'hidden' })
  const [opensAbove, setOpensAbove] = useState(true)
  useLayoutEffect(() => {
    const update = () => {
      const rect = anchor.current?.parentElement?.getBoundingClientRect()
      if (!rect) return
      const width = Math.min(panel.current?.offsetWidth || 340, window.innerWidth - 24)
      const above = rect.top - 16
      const below = window.innerHeight - rect.bottom - 16
      const upward = above >= below
      setOpensAbove(upward)
      setPosition({
        position: 'fixed',
        left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
        ...(upward ? { bottom: window.innerHeight - rect.top + 8 } : { top: rect.bottom + 8 }),
        maxHeight: Math.max(100, upward ? above : below),
        maxWidth: window.innerWidth - 24,
        overflowY: 'auto',
        zIndex: 80,
      })
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return <>
    <span ref={anchor} className="hidden" />
    {createPortal(
      <div
        ref={panel}
        className={cn(
          'transition-[opacity,transform] duration-[180ms] ease-[cubic-bezier(0.16,1,0.3,1)]',
          opensAbove ? 'origin-bottom-left' : 'origin-top-left',
          visible ? 'opacity-100 scale-100 translate-y-0' : cn('opacity-0 scale-[0.98] pointer-events-none', opensAbove ? 'translate-y-1' : '-translate-y-1'),
          className,
        )}
        style={{ ...style, ...position }}
      >{children}</div>,
      document.body,
    )}
  </>
}
