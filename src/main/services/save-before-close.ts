import { app, ipcMain, type BrowserWindow } from 'electron'

const SAVE_TIMEOUT_MS = 5000
const SAVED_FOR_MS = 2000
const savedAt = new WeakMap<BrowserWindow, number>()
let quitting = false
app.on('before-quit', () => { quitting = true })

/** Lets the renderer write what its stores still hold back; resolves when it reports done, is gone or takes too long. */
export function saveWindow(window: BrowserWindow): Promise<void> {
  const contents = window.webContents
  if (window.isDestroyed() || contents.isCrashed() || contents.isLoading()) return Promise.resolve()
  return new Promise(resolve => {
    const done = (): void => {
      clearTimeout(timer)
      ipcMain.removeListener('window:saved', onSaved)
      contents.removeListener('render-process-gone', done)
      savedAt.set(window, Date.now())
      resolve()
    }
    const onSaved = (event: Electron.IpcMainEvent): void => { if (event.sender === contents) done() }
    const timer = setTimeout(done, SAVE_TIMEOUT_MS)
    ipcMain.on('window:saved', onSaved)
    contents.once('render-process-gone', done)
    contents.send('window:save')
  })
}

/**
 * Stores save half a second after a change. Closing the window or quitting inside that half second
 * would lose it, a finished picture included, so the first close is held until the renderer has saved.
 */
export function saveBeforeClose(window: BrowserWindow): void {
  window.on('close', event => {
    if (Date.now() - (savedAt.get(window) ?? 0) < SAVED_FOR_MS) return
    event.preventDefault()
    // Holding the close cancels a quit in progress; it is resumed once the window has saved.
    const resume = quitting
    quitting = false
    void saveWindow(window).then(() => {
      if (resume) app.quit()
      else if (!window.isDestroyed()) window.close()
    })
  })
}
