import { useLayoutEffect, useState, type RefObject } from 'react'

/** The largest box of a given aspect ratio that fits inside an element, minus padding. */
export function useFit(container: RefObject<HTMLElement | null>, ratio: number, padding = 32): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const element = container.current
    if (!element || !(ratio > 0)) return
    const measure = (): void => {
      const availableWidth = Math.max(0, element.clientWidth - padding * 2)
      const availableHeight = Math.max(0, element.clientHeight - padding * 2)
      const width = Math.min(availableWidth, availableHeight * ratio)
      setSize({ width: Math.floor(width), height: Math.floor(width / ratio) })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [container, ratio, padding])
  return size
}
