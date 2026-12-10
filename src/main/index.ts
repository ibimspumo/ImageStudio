import { app, BrowserWindow, shell, nativeImage, dialog } from 'electron'
import { join } from 'path'
import { registerAllHandlers, shouldAutoCheckUpdates } from './ipc'
import { ensureDirectories } from './services/image-store'
import { checkForUpdatesOnStartup, recoverUpdateResult } from './services/updater'
import { initializeAutomation, type AutomationService } from './automation'
import { pathToFileURL } from 'node:url'
import { appendFile } from 'node:fs/promises'
import { saveBeforeClose } from './services/save-before-close'

declare const __APP_VERSION__: string
let automation: AutomationService

function createWindow(): void {
  const isMac = process.platform === 'darwin'

  const mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 700,
    ...(isMac
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 14 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#151516', symbolColor: '#c8c6c0', height: 44 } }
    ),
    icon: join(__dirname, '../../resources/icon.png'),
    backgroundColor: '#151516',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false  // Allow file:// URLs in img tags for local image display
    }
  })

  const rendererUrl = process.env['ELECTRON_RENDERER_URL'] || pathToFileURL(join(__dirname, '../renderer/index.html')).href
  automation.attach(mainWindow.webContents, rendererUrl)

  // A dead renderer cannot display React's error boundary. Report from main,
  // never silently retry potentially paid requests after a process crash.
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || mainWindow.isDestroyed()) return
    const diagnostic = { at: new Date().toISOString(), reason: details.reason, exitCode: details.exitCode }
    void appendFile(join(app.getPath('userData'), 'renderer-crashes.log'), JSON.stringify(diagnostic) + '\n').catch(error => console.error('[Renderer] Could not save crash diagnostic', error))
    void dialog.showMessageBox(mainWindow, {
      type: 'error',
      title: 'ImageStudio-Oberfläche unterbrochen',
      message: 'Die Oberfläche wurde unerwartet beendet.',
      detail: 'Gespeicherte Bilder bleiben erhalten. Du kannst die Oberfläche neu laden. Laufende Generierungen werden nicht automatisch erneut gestartet; ein bereits übermittelter Auftrag kann beim Anbieter weiterlaufen.',
      buttons: ['Oberfläche neu laden', 'Später'],
      defaultId: 0,
      cancelId: 1,
    }).then(({ response }) => {
      if (response === 0 && !mainWindow.isDestroyed()) mainWindow.webContents.reload()
    }).catch(error => console.error('[Renderer] Could not show recovery dialog', error))
  })

  saveBeforeClose(mainWindow)

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // Dev: load from vite dev server. Prod: load from file
  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  await ensureDirectories()
  registerAllHandlers()
  automation = await initializeAutomation(__APP_VERSION__)

  // Set dock icon on macOS
  if (process.platform === 'darwin') {
    const iconPath = join(__dirname, '../../resources/icon.png')
    try {
      const icon = nativeImage.createFromPath(iconPath)
      if (!icon.isEmpty()) app.dock?.setIcon(icon)
    } catch { /* icon file may not exist in dev */ }
  }

  createWindow()

  const updateRecoveryError = await recoverUpdateResult()
  if (shouldAutoCheckUpdates() && !updateRecoveryError) {
    checkForUpdatesOnStartup()
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
