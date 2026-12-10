// A history that still carries inline reference snapshots: migration to files, generation with
// references, persistence, reuse and the recovery notice after a renderer crash. Synthetic data only.
import assert from 'node:assert/strict'
import { open, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ENDPOINTS, createProfile, sceneImage, startStudio } from './ui-harness.mjs'

const ENTRIES = 130
const profile = await createProfile()
const galleryFile = join(profile.history, 'gallery.json')
const picture = join(profile.images, 'history-fixture.png')
const pictureBytes = await sceneImage({ width: 640, height: 480, seed: 'history' })
await writeFile(picture, pictureBytes)
// A real PNG followed by padding: about 1 MiB per snapshot once it is base64, twice per entry.
const snapshotBytes = Buffer.concat([pictureBytes, Buffer.alloc(768 * 1024)])
const snapshot = `data:image/png;base64,${snapshotBytes.toString('base64')}`
const file = await open(galleryFile, 'w')
await file.write('[')
for (let index = 0; index < ENTRIES; index++) {
  await file.write((index ? ',' : '') + JSON.stringify({ id: `large-${index}`, filePath: picture, prompt: `History fixture ${index} with [Image 1]`, model: 'fal-ai/nano-banana-2', aspectRatio: '4:3', resolution: '1K', width: 640, height: 480, timestamp: 1_700_000_000_000 + index, attachments: [snapshot], generationOptions: { attachments: [snapshot], labeledAttachments: [{ label: 'Image 1', images: [snapshot] }] } }))
}
await file.write(']')
await file.close()
const sizeBefore = (await stat(galleryFile)).size
assert.ok(sizeBefore > 253 * 1024 * 1024, `The history starts at ${Math.round(sizeBefore / 1048576)} MiB`)

const studio = await startStudio({ profile, timeout: 120000 })
try {
  const { page, call, app, mock } = studio
  let stored
  await studio.step('inline snapshots become files, byte for byte', async () => {
    const loaded = await page.evaluate(async () => {
      const history = await window.api.listHistory('gallery')
      if (!history.success) throw new Error(history.error)
      return { count: JSON.parse(history.sessions[0].data).length, size: history.sessions[0].data.length }
    })
    assert.equal(loaded.count, ENTRIES)
    assert.ok(loaded.size < 1024 * 1024, 'The migrated history holds paths, not pictures')
    const migrated = JSON.parse(await readFile(galleryFile, 'utf8'))
    stored = migrated[0].generationOptions.attachments[0]
    assert.deepEqual(await readFile(stored), snapshotBytes, 'The reference file has the exact bytes of the snapshot')
    assert.ok(migrated.every(image => image.attachments[0] === stored && image.generationOptions.labeledAttachments[0].images[0] === stored && image.generationOptions.labeledAttachments[0].label === 'Image 1'), 'Equal snapshots share one file; labels and order are kept')
    assert.equal((await call('list_images', { limit: 1 })).total, ENTRIES)
    assert.equal((await call('list_images', { limit: 1 })).images[0].attachmentCount, 1)
    assert.ok((await studio.raw('read_generation_reference', { id: 'large-0', index: 0 })).content.some(item => item.type === 'image'))
  })

  await studio.step('generation, persistence and reuse keep paths only', async () => {
    const made = []
    for (let batch = 0; batch < 3; batch++) {
      const mark = await mock.count()
      const { jobIds } = await call('generate', { prompt: `Preserve [Image 1], batch ${batch}`, references: ['large-0'], imageCount: 4, resolution: '1K', presetId: '' })
      assert.equal(jobIds.length, 4)
      const jobs = await studio.finished(jobIds)
      made.push(...jobIds)
      const sent = await mock.since(mark)
      assert.deepEqual(sent.map(one => [one.endpoint, one.input.image_urls.length]), Array.from({ length: 4 }, () => [ENDPOINTS.edit, 1]))
      assert.equal(new Set(sent.map(one => one.input.image_urls[0])).size, 1)
      assert.ok(jobs.every(job => job.attachmentCount === 1))
      await call('update_image', { id: jobIds[0], tags: ['persist-check'] })
      const saved = JSON.parse(await readFile(galleryFile, 'utf8'))
      assert.equal(saved.length, ENTRIES + made.length)
      assert.ok(!JSON.stringify(saved).includes('data:image/'), 'Finished jobs keep paths, never base64 snapshots')
      assert.ok((await stat(galleryFile)).size < 1024 * 1024)
      await call('navigate', { target: 'reuse_prompt', id: jobIds[0] })
      const draft = await studio.eventually(() => call('get_draft', { mode: 'image' }), value => value.referenceLoadStatus === 'ready' && value.references.length === 1, 'Reuse restores the reference from its file')
      assert.equal(draft.prompt, `Preserve [Image 1], batch ${batch}`)
    }
    // A reference from the migrated history is restored the same way.
    await call('navigate', { target: 'reuse_prompt', id: 'large-7' })
    const draft = await studio.eventually(() => call('get_draft', { mode: 'image' }), value => value.referenceLoadStatus === 'ready' && value.references.length === 1, 'A migrated reference is restored')
    assert.deepEqual([draft.prompt, draft.references[0].promptReference], ['History fixture 7 with [Image 1]', '[Image 1]'])
    await page.locator('[contenteditable="true"] [data-image-ref-id]').waitFor()
    assert.equal((await call('list_images', { limit: 1 })).total, ENTRIES + 12)
    assert.equal(await mock.count(), 12)
    assert.equal((await mock.uploads()).length, 1, 'The one reference of twelve requests is uploaded once')
  })

  await studio.step('a renderer crash is reported and replays nothing', async () => {
    await app.evaluate(({ dialog, BrowserWindow }) => {
      dialog.showMessageBox = async (_window, options) => { globalThis.__recoveryNotice = options; return { response: 1, checkboxChecked: false } }
      BrowserWindow.getAllWindows()[0].webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: 5 })
    })
    const notice = await studio.eventually(() => app.evaluate(() => globalThis.__recoveryNotice ?? null), value => !!value, 'The main process offers a reload')
    assert.deepEqual([notice.buttons[0], notice.type], ['Oberfläche neu laden', 'error'])
    assert.match(notice.detail, /Laufende Generierungen werden nicht automatisch erneut gestartet/)
    const diagnostic = JSON.parse((await readFile(join(profile.profile, 'renderer-crashes.log'), 'utf8')).trim().split('\n').at(-1))
    assert.deepEqual([diagnostic.reason, diagnostic.exitCode], ['oom', 5])
    assert.equal(await mock.count(), 12, 'The crash handler never resubmits a paid request')
    await studio.openFromMenu('library')
    await page.locator('[data-media-id="large-129"]').waitFor()
  })
  console.log('260 MiB snapshot migration + exact reference bytes + 12 mocked outputs + persistence/reuse + recovery notice: passed')
} finally {
  await studio.close()
}
