const waiting = new Set<() => void>()
const running = new Set<Promise<unknown>>()

/**
 * Delays `fn` until `ms` have passed since the last call; it then runs once with the latest
 * arguments. Stores save through this, so a promise `fn` returns counts as a save in progress.
 */
export function debounce<Args extends unknown[]>(fn: (...args: Args) => unknown, ms: number): (...args: Args) => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let run: (() => void) | undefined
  return (...args: Args) => {
    clearTimeout(timer)
    if (run) waiting.delete(run)
    const current = run = (): void => {
      clearTimeout(timer)
      waiting.delete(current)
      if (run === current) run = undefined
      const result = fn(...args)
      if (result instanceof Promise) {
        running.add(result)
        void result.finally(() => running.delete(result))
      }
    }
    waiting.add(current)
    timer = setTimeout(current, ms)
  }
}

/** Runs every delayed call now and resolves once all saves have finished. The window closes after this. */
export async function flushDebounced(): Promise<void> {
  for (const run of [...waiting]) run()
  await Promise.allSettled([...running])
}
