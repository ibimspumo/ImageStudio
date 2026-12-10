// Startup with a gallery history of more than 253 MiB, which once exhausted the renderer. Synthetic data only.
import assert from 'node:assert/strict'
import { open, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createProfile, sceneImage, startStudio } from './ui-harness.mjs'

const ENTRIES = 260
const profile = await createProfile()
const picture = join(profile.images, 'history-fixture.png')
await writeFile(picture, await sceneImage({ width: 640, height: 480, seed: 'history' }))
// One megabyte of saved options per entry reproduces real history growth; it is no image, so nothing migrates it away.
const ballast = 'A'.repeat(1024 * 1024)
const file = await open(join(profile.history, 'gallery.json'), 'w')
await file.write('[')
for (let index = 0; index < ENTRIES; index++) {
  await file.write((index ? ',' : '') + JSON.stringify({ id: `large-${index}`, filePath: picture, prompt: `History fixture ${index}`, model: 'fal-ai/nano-banana-2', aspectRatio: '4:3', resolution: '1K', width: 640, height: 480, timestamp: 1_700_000_000_000 + index, generationOptions: { attachments: [ballast] } }))
}
await file.write(']')
await file.close()

const studio = await startStudio({ profile, timeout: 90000 })
try {
  const { page, call } = studio
  await studio.step('a 260 MiB history loads, round-trips and shows in both interfaces', async () => {
    const result = await page.evaluate(async () => {
      const loaded = await window.api.listHistory('gallery')
      if (!loaded.success) throw new Error(loaded.error)
      const saved = await window.api.saveHistory('large-roundtrip', loaded.sessions[0].data)
      if (!saved.success) throw new Error(saved.error)
      const roundtrip = await window.api.listHistory('large-roundtrip')
      return { count: JSON.parse(loaded.sessions[0].data).length, size: loaded.sessions[0].data.length, equal: roundtrip.sessions[0].data === loaded.sessions[0].data }
    })
    assert.equal(result.count, ENTRIES)
    assert.ok(result.size > 253 * 1024 * 1024, `The history is ${Math.round(result.size / 1048576)} MiB`)
    assert.equal(result.equal, true, 'A large history is saved and read back exactly')
    assert.equal((await call('list_images', { limit: 1 })).total, ENTRIES)
    assert.equal((await call('get_status')).totalImages, ENTRIES)
    const newest = (await call('list_images', { limit: 1 })).images[0]
    assert.deepEqual([newest.model, newest.attachmentCount], ['fal-ai/nano-banana-2', 0], 'Historical model ids stay readable')
    await page.locator('[data-media-id="large-259"]').waitFor()
    await studio.openFromMenu('library')
    await page.locator('[data-media-id="large-259"]').waitFor()
    assert.equal(await page.locator('[data-media-id]').count(), ENTRIES)
    // The pictures can still be worked with.
    await call('navigate', { target: 'workbench', id: 'large-0', tool: 'info' })
    const more = studio.editor().getByRole('region', { name: 'Mehr', exact: true })
    assert.match(await more.locator('[title^="Nano Banana 2"]').getAttribute('title'), /^Nano Banana 2/)
    await call('navigate', { target: 'close_panels' })
    assert.equal(await studio.mock.count(), 0)
  })
  console.log('Large-history startup + 260 MiB exact save/read + live UI/MCP gallery: passed')
} finally {
  await studio.close()
}
