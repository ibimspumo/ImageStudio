// Real Electron + MCP parity suite. Disposable profile, mocked provider, no paid request.
// IMAGESTUDIO_TEST_ONLY=editor,vector runs single groups; each group makes its own fixtures.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createProfile, startStudio } from './ui-harness.mjs'

const GROUPS = {
  discovery: 'runDiscoveryChecks', creation: 'runCreationChecks', vector: 'runVectorChecks', editor: 'runEditorChecks',
  thumbnail: 'runThumbnailChecks', print: 'runPrintChecks', folders: 'runFoldersChecks',
}
const only = process.env.IMAGESTUDIO_TEST_ONLY?.split(',').map(name => name.trim()).filter(Boolean)
for (const name of only ?? []) assert.ok(name in GROUPS, `Unknown group ${name}; choose from ${Object.keys(GROUPS).join(', ')}`)

// Videos from before video generation was removed: kept in the history, shown nowhere.
const RETIRED_VIDEOS = [
  { id: 'retired-video-1', type: 'video', filePath: '/retired/videos/clip-1.mp4', prompt: 'Kamerafahrt über die Küste', model: 'fal-ai/kling-video/v3/standard/image-to-video', aspectRatio: '16:9', resolution: '1080p', duration: 5, timestamp: 1750000000000, workspaceId: 'retired-folder', cost: 0.42 },
  { id: 'retired-video-2', type: 'video', filePath: '/retired/videos/clip-2.webm', prompt: 'Zeitraffer Wolken', model: 'fal-ai/bytedance/seedance/v1.5/pro/image-to-video', aspectRatio: '9:16', resolution: '720p', duration: 8, timestamp: 1750000100000, startImageId: 'gone' },
]

// Discovery starts without a key, so the suite sees the state a new user starts in.
const profile = await createProfile({ key: !!only && !only.includes('discovery') })
const galleryFile = join(profile.history, 'gallery.json')
await writeFile(galleryFile, JSON.stringify(RETIRED_VIDEOS))
const studio = await startStudio({ profile })
try {
  const { call, page } = studio
  await studio.step('retired videos stay out of both interfaces', async () => {
    assert.equal((await call('list_images', { mode: 'all', includeBuildingBlocks: true })).total, 0)
    assert.equal((await call('get_status')).totalImages, 0)
    assert.equal(await page.locator('[data-media-id]').count(), 0)
  })
  for (const [name, check] of Object.entries(GROUPS)) {
    if (only && !only.includes(name)) continue
    const checks = await import(`./ui-${name}-checks.mjs`)
    await studio.step(name, () => checks[check](studio))
  }
  await studio.step('retired videos are written back unchanged', async () => {
    // Every group saved pictures in between; the history on disk has to carry both.
    const kept = await call('import_media', { source: await studio.fixtureFile('kept.png', { width: 640, height: 480, seed: 'kept' }), name: 'Bleibt' })
    const saved = await studio.eventually(async () => JSON.parse(await readFile(galleryFile, 'utf8')), entries => entries.some(entry => entry.id === kept.id), 'The gallery history is saved')
    assert.deepEqual(saved.filter(entry => entry.type === 'video'), RETIRED_VIDEOS)
    assert.ok(!(await call('list_images', { mode: 'all', limit: 200 })).images.some(image => image.id.startsWith('retired-video')))
    await call('navigate', { target: 'library' })
    await page.locator(`[data-media-id="${kept.id}"]`).waitFor()
    assert.equal(await page.locator('[data-media-id^="retired-video"]').count(), 0)
    await call('navigate', { target: 'image' })
  })
  await studio.step('settings view and connection', async () => {
    await call('navigate', { target: 'settings' })
    const sheet = studio.sheet('settings')
    await sheet.getByRole('heading', { name: 'KI-Verbindung' }).scrollIntoViewIfNeeded()
    assert.equal(await sheet.getByRole('switch', { name: 'Lokale KI-Verbindung aktivieren' }).getAttribute('aria-checked'), 'true')
    await sheet.getByRole('button', { name: 'Einrichtung kopieren' }).waitFor()
    if (process.env.IMAGESTUDIO_TEST_SCREENSHOT) await page.screenshot({ path: process.env.IMAGESTUDIO_TEST_SCREENSHOT })
    await call('navigate', { target: 'image' })
  })
  await page.evaluate(() => window.api.configureAutomation({ enabled: false }))
  console.log(`Electron/MCP suite passed: ${studio.tools.length} tools, ${await studio.mock.count()} mocked provider requests, 0 real ones.`)
} finally {
  await studio.close()
}

// Stores save half a second after a change; quitting inside that half second must not lose a finished picture.
const kept = await createProfile()
const first = await startStudio({ profile: kept })
let finishedId
try {
  [{ id: finishedId }] = await first.finished((await first.call('generate', { prompt: 'Fertig kurz vor dem Beenden', resolution: '1K', presetId: '' })).jobIds)
} finally {
  await first.quit()
}
// The connection is already on in this profile, so the second start is checked through the window alone.
const second = await startStudio({ profile: kept, mcp: false })
try {
  await second.step('a picture finished right before quitting is still there', () => second.page.locator(`[data-media-id="${finishedId}"]`).waitFor())
} finally {
  await second.close()
}
