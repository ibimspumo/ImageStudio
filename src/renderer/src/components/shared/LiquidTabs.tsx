import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/** The filter that makes neighbouring shapes flow into one another. Rendered once, at the root of the app. */
export function LiquidFilter() {
  return <svg width="0" height="0" className="absolute" aria-hidden="true">
    <filter id="liquid" x="-20%" y="-60%" width="140%" height="220%">
      <feGaussianBlur in="SourceGraphic" stdDeviation="7" />
      <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9" />
    </filter>
  </svg>
}

interface Tab<T extends string | number> { value: T; label: ReactNode; title?: string; disabled?: boolean; attributes?: Record<string, string | boolean | undefined> }

interface Props<T extends string | number> {
  label: string
  /** The lit tab; `undefined` lights none. */
  value: T | undefined
  tabs: readonly Tab<T>[]
  onChange: (value: T) => void
  /** How the lit tab is announced: a page in navigation, a pressed state in a setting. */
  kind?: 'page' | 'setting'
  vertical?: boolean
  className?: string
}

/**
 * A row of choices whose marker is a drop of liquid: it stretches toward the
 * new choice, lets go of the old one and pulls itself together again. Two
 * shapes under one filter do that — one arrives quickly, one follows late.
 */
export function LiquidTabs<T extends string | number>({ label, value, tabs, onChange, kind = 'setting', vertical, className = '' }: Props<T>) {
  const root = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  useLayoutEffect(() => {
    const element = root.current
    if (!element) return
    const measure = (): void => {
      const active = element.querySelector<HTMLElement>('[data-lit="true"]')
      setBox(active ? { x: active.offsetLeft, y: active.offsetTop, width: active.offsetWidth, height: active.offsetHeight } : null)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [value, tabs.length])
  const style = box ? { transform: `translate(${box.x}px, ${box.y}px)`, width: box.width, height: box.height } : { opacity: 0 }
  return <div ref={root} role={kind === 'page' ? 'navigation' : 'group'} aria-label={label} className={`liquid-tabs ${vertical ? 'is-vertical' : ''} ${className}`}>
    <div className="liquid-drop" aria-hidden="true"><i style={style} /><i style={style} /></div>
    {tabs.map(tab => {
      const lit = tab.value === value
      return <button key={String(tab.value)} type="button" data-lit={lit} title={tab.title} disabled={tab.disabled}
        {...(kind === 'page' ? { 'aria-current': lit ? 'page' as const : undefined } : { 'aria-pressed': lit })} {...tab.attributes}
        onClick={() => onChange(tab.value)}>{tab.label}</button>
    })}
  </div>
}
