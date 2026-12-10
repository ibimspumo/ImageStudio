import test from 'node:test'
import assert from 'node:assert/strict'
import { bundle } from './support.mjs'

const { module: app } = await bundle('gallery-history', "export * from './src/renderer/src/stores/gallery-store'")

test('videos of earlier versions are hidden but written back unchanged with every save', async t => {
  const video = { id: 'clip', type: 'video', filePath: '/videos/clip.mp4', prompt: 'move camera', model: 'fal-ai/kling-video/v3/pro/image-to-video', aspectRatio: '16:9', resolution: '1080p', timestamp: 1, videoDuration: 5, cost: 0.7, generationOptions: { startFrameBase64: '/references/frame.png', generateAudio: false } }
  const picture = { id: 'picture', filePath: '/gallery/picture.png', prompt: 'A red fox', model: 'fal-ai/nano-banana-2', aspectRatio: '16:9', resolution: '2K', width: 2720, height: 1530, timestamp: 2, cost: 0.08 }
  const unfinished = [{ id: 'loading', filePath: '', isLoading: true, timestamp: 3 }, { id: 'failed', filePath: '/gallery/failed.png', error: 'Cancelled', timestamp: 4 }]
  const saved = []
  globalThis.window = { api: {
    listHistory: async id => ({ success: true, sessions: [{ id, data: JSON.stringify([picture, video, ...unfinished]) }] }),
    saveHistory: async (id, data) => { saved.push({ id, data: JSON.parse(data) }); return { success: true } },
  } }
  // The store schedules a background dimension check after loading; it is not part of this test.
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await app.useGalleryStore.getState().loadFromDisk()
  t.mock.timers.reset()

  assert.deepEqual(app.useGalleryStore.getState().images, [picture])
  const id = app.useGalleryStore.getState().addPlaceholder('Still running', '1:1', '2K', 'google/nano-banana-3')
  await app.useGalleryStore.getState().persistToDisk()
  assert.deepEqual(saved, [{ id: 'gallery', data: [picture, video] }])
  app.useGalleryStore.getState().dropPlaceholder(id)
  app.useGalleryStore.setState({ images: [] })
  await app.useGalleryStore.getState().persistToDisk()
  assert.deepEqual(saved[1].data, [video], 'clearing the gallery never drops the retired entries')
})
