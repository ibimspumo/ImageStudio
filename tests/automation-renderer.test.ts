import test from 'node:test'
import assert from 'node:assert/strict'
import { createAutomationTools, imageSummary } from '../src/renderer/src/automation/tools'
import { useSettingsStore } from '../src/renderer/src/stores/settings-store'
import { useGalleryStore, type GalleryImage } from '../src/renderer/src/stores/gallery-store'
import { useLayerStackStore, LAYER_SCALE } from '../src/renderer/src/stores/layer-stack-store'
import { useProjectsViewStore } from '../src/renderer/src/stores/projects-view-store'
import { useWorkspaceStore } from '../src/renderer/src/stores/workspace-store'
import { sortOrganizations } from '../src/shared/organization'
import { useQueueStore } from '../src/renderer/src/stores/queue-store'
import { usePresetsStore } from '../src/renderer/src/stores/presets-store'
import { useGalleryFilterStore } from '../src/renderer/src/stores/gallery-filter-store'
import { useCollectionsStore } from '../src/renderer/src/stores/collections-store'
import { useThumbnailProjectsStore } from '../src/renderer/src/stores/thumbnail-projects-store'
import { useThumbnailMetaPromptsStore } from '../src/renderer/src/stores/thumbnail-meta-prompts-store'
import { AVAILABLE_MODELS, NANO_BANANA_3, NB3_ENDPOINTS, NB3_PRICING } from '../src/shared/image-models'
import { estimateJobCost, LAYER_COUNT, MAP_TASKS, MAX_CUTOUT_OBJECTS, UPSCALE_RESOLUTIONS } from '../src/shared/image-jobs'
import { buildThumbnailSystemPrompt, THUMBNAIL_FOLLOW_UPS, THUMBNAIL_LAYER_PLAN } from '../src/shared/thumbnail-prompt'
import { buildLogoSystemPrompt } from '../src/shared/logo-prompt'
import { PRINT_FORMATS, preparePrintFormat } from '../src/shared/print-prompt'
import { WORKBENCH_TOOLS, WORKBENCH_TOOL_LABELS } from '../src/renderer/src/lib/workbench'
import { MODE_FIELDS, draftFieldsFor, initialComposerSettings, resultOfRequest, resultRequest } from '../src/renderer/src/components/input/composer'
import type { GenerateOptions } from '../src/renderer/src/hooks/useImageGeneration'
import type { PreparedTool } from '../src/renderer/src/lib/image-tools'

// Store calls are in-memory; no provider, personal data, disk or network access.
const writes: string[] = []
const mediaReads: string[] = []
const mediaExports: { filePath: string; destination: string }[] = []
const fixture = 'data:image/png;base64,aGVsbG8='
const sourceSize = { width: 1376, height: 768 }
Object.assign(globalThis, { window: { api: {
  saveHistory: async (id: string) => { writes.push(id); return { success: true } },
  setSetting: async () => ({ success: true }),
  readImage: async (path: string) => ({ success: true, base64DataUrl: path === '/missing' ? undefined : fixture }),
  inspectProcessingImage: async (path: string) => ({ ...(path.includes('small') ? { width: 100, height: 100 } : sourceSize), hasAlpha: false, mimeType: 'image/png', sizeBytes: 1 }),
  automationReadMedia: async ({ filePath }: { filePath: string }) => { mediaReads.push(filePath); return { success: true, filePath, uri: `file://${filePath}`, mimeType: filePath.endsWith('.svg') ? 'image/svg+xml' : 'image/png', size: 1 } },
  automationExportMedia: async (input: { filePath: string; destination: string }) => { mediaExports.push(input); return { success: true, filePath: input.destination, size: 1 } },
} } })
// The marker copy of pinned changes is drawn on a canvas; this one records what is drawn.
const markers: { at: number[][]; numbers: string[] } = { at: [], numbers: [] }
const markedCopy = 'data:image/png;base64,TUFSS0VE'
class LoadedImage {
  naturalWidth = sourceSize.width
  naturalHeight = sourceSize.height
  onload?: () => void
  set src(_source: string) { queueMicrotask(() => this.onload?.()) }
}
Object.assign(globalThis, { Image: LoadedImage, document: { createElement: () => ({
  width: 0, height: 0, toDataURL: () => markedCopy,
  getContext: () => ({ drawImage() {}, beginPath() {}, fill() {}, stroke() {}, arc: (x: number, y: number) => { markers.at.push([x, y]) }, fillText: (text: string) => { markers.numbers.push(text) } }),
}) } })
let generated: GenerateOptions | undefined
let toolRun: PreparedTool | undefined
const navigations: unknown[][] = []
const registry = createAutomationTools({
  generate: options => { generated = options; return ['new-job'] },
  runTool: prepared => { toolRun = prepared; return prepared.outputs.map((_, index) => `tool-job-${index}`) },
  navigate: (...args) => { navigations.push(args) },
  getView: () => ({ mode: 'image', section: 'image', settingsOpen: false, collectionsOpen: false, presetsOpen: false, queueOpen: false, canvasOpen: false }),
})
async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await registry.call(name, args) as { isError?: boolean; content: { type: string; text: string }[] }
  return { error: !!result.isError, text: result.content[0].text, data: result.isError ? undefined : JSON.parse(result.content[0].text) }
}
const image = (id: string, extra: Partial<GalleryImage> = {}): GalleryImage => ({ id, prompt: id, filePath: `/library/${id}.png`, timestamp: 1, aspectRatio: '16:9', resolution: '1K', model: NANO_BANANA_3, ...sourceSize, ...extra })
const layer = (index: number): GalleryImage => image(`layer-${index}`, { parentImageId: 'photo', hasAlpha: index > 0, derivation: { kind: 'layer', setId: 'set-layers', index, label: `Layer ${index}` } })
function workbenchGallery(): void {
  useGalleryStore.setState({ images: [
    image('photo'),
    layer(0), layer(1), layer(2),
    image('depth', { parentImageId: 'photo', derivation: { kind: 'map', setId: 'set-map', index: 0, label: 'metric_depth' } }),
    image('cutout', { parentImageId: 'photo', hasAlpha: true, derivation: { kind: 'cutout', setId: 'set-cutout', index: 0, label: 'the car' } }),
    image('edit', { parentImageId: 'photo' }),
    image('mask'),
    image('vector', { svgPath: '/library/vector.svg', cost: 0.2, costSource: 'usage-list-price', derivation: { kind: 'vector', setId: 'set-vector', index: 0 } }),
  ] })
}

test('catalog: removed tools, modes and options are gone; the new ones validate', async () => {
  const names = registry.definitions.map(d => d.name)
  assert.equal(new Set(names).size, names.length, 'tool names are unique')
  for (const name of ['get_capabilities', 'get_draft', 'canvas_draw', 'image_crop', 'import_media', 'wait_for_jobs', 'image_edit', 'preview_image_edit', 'image_upscale', 'image_cutout', 'image_layers', 'image_map', 'preview_image_tool', 'layer_stack', 'image_vectorize', 'preview_image_vectorize', 'vector_text']) assert.ok(names.includes(name), name)
  for (const name of ['generate_video', 'image_remove_background', 'preview_image_processing', 'image_zoom_out', 'image_change_aspect_ratio', 'chats', 'chat_generate', 'image_inpaint']) {
    assert.ok(!names.includes(name), `${name} is removed from discovery`)
    assert.match((await call(name)).text, /^Unknown tool/, `${name} cannot execute`)
  }
  assert.ok(!JSON.stringify(registry.definitions).match(/Topaz|BRIA|GPT Image|start frame|startFrame|generateAudio/i), 'no description mentions a removed capability')
  for (const mode of ['video', 'chat', 'inpaint']) {
    assert.equal((await call('get_draft', { mode })).error, true)
    assert.equal((await call('update_draft', { mode, patch: { prompt: 'removed' } })).error, true)
    assert.equal((await call('generate_draft', { mode })).error, true)
    assert.equal((await call('navigate', { target: mode })).error, true)
    assert.equal((await call('list_images', { mode })).error, true)
  }
  for (const removed of [{ models: [NANO_BANANA_3] }, { quality: 'high' }, { imageSize: { width: 1024, height: 1024 } }, { outputCompression: 80 }, { inputFidelity: 'high' }, { negativePrompt: 'x' }, { aspectRatio: '7:5' }, { resolution: '0.5K' }, { extraCode: 'alert(1)' }]) {
    assert.equal((await call('preview_generation', { prompt: 'test', ...removed })).error, true, JSON.stringify(removed))
  }
  for (const reduced of [{ outputFormat: 'jpeg' }, { background: 'transparent' }, { output: 'vector' }, { brandName: 'Nord' }, { faceFidelity: true }]) {
    for (const tool of ['preview_generation', 'generate', 'enqueue']) assert.match((await call(tool, { prompt: 'test', ...reduced })).text, /unknown field\. Valid fields: prompt, result, /, `${tool} ${JSON.stringify(reduced)}`)
    assert.match((await call('update_draft', { mode: 'image', patch: reduced })).text, /unknown field\. Valid fields: prompt, .*\bresult\b/, JSON.stringify(reduced))
  }
  for (const patch of [{ models: [NANO_BANANA_3] }, { quality: 'high' }, { startFrame: fixture }, { duration: 5 }]) assert.equal((await call('update_draft', { mode: 'image', patch })).error, true, JSON.stringify(patch))
  for (const setting of [{ defaultModel: NANO_BANANA_3 }, { defaultVideoModel: 'x' }, { imaginaryField: true }, { defaultImageCount: 100000 }, { defaultThinkingLevel: 'extreme' }]) assert.equal((await call('update_settings', setting)).error, true, JSON.stringify(setting))
  for (const target of ['image', 'thumbnail', 'logo', 'print', 'library', 'references', 'styles', 'projects', 'activity', 'settings']) assert.equal((await call('navigate', { target })).error, false, target)
  assert.equal((await call('generate', { prompt: 'test' })).error, true, 'no key means no paid call')
  assert.equal(generated, undefined)

  await call('update_settings', { falApiKey: 'secret-fixture', falBillingApiKey: 'billing-fixture', defaultImageCount: 1, defaultThinkingLevel: 'high', thumbnailFollowUp: 'none' })
  const settings = await call('get_settings')
  assert.equal(settings.data.apiKeyConfigured, true)
  assert.equal(settings.data.billingKeyConfigured, true)
  assert.equal(settings.data.defaultThinkingLevel, 'high')
  assert.ok(!('defaultModel' in settings.data) && !('falBillingApiKey' in settings.data))
  assert.ok(!settings.text.includes('secret-fixture') && !settings.text.includes('billing-fixture'))
  assert.equal((await call('get_api_key')).data.apiKey, 'secret-fixture')
  await call('update_settings', { defaultThinkingLevel: 'medium' })
})

test('capabilities come from the shared registries', async () => {
  const { data } = await call('get_capabilities')
  const model = AVAILABLE_MODELS[0]
  for (const key of ['id', 'aspectRatios', 'resolutions', 'thinkingLevels', 'maxReferenceImages', 'maxImagesPerRequest', 'maxContextFileBytes'] as const) assert.deepEqual(data.model[key], model[key], key)
  assert.ok(!('outputFormats' in data.model) && !('backgrounds' in data.model) && !('outputFormat' in data.generation.defaults) && !('outputFormat' in data.logo), 'the composer has no file-format or background choice')
  assert.deepEqual(data.generation.results, ['image', 'transparent', 'vector'])
  assert.deepEqual(data.generation.byMode.thumbnail, { results: ['image', 'vector'], defaultResult: 'image', formatLocked: true })
  assert.deepEqual([data.generation.byMode.logo.defaultResult, data.generation.byMode.image.defaultResult], ['transparent', 'image'])
  assert.deepEqual(data.endpoints, NB3_ENDPOINTS)
  assert.deepEqual(data.modes, ['image', 'logo', 'thumbnail', 'print'])
  assert.deepEqual(data.pricing.sources, NB3_PRICING.sources)
  assert.equal(data.pricing.inputPerMillion, NB3_PRICING.inputPerMillion)
  assert.equal(data.pricing.note, NB3_PRICING.note)
  assert.deepEqual(Object.keys(data.pricing.costSources), ['list-price-estimate', 'usage-list-price', 'provider-reported'])
  assert.deepEqual(data.tools.upscale.resolutions, UPSCALE_RESOLUTIONS)
  assert.equal(data.tools.cutout.maxObjects, MAX_CUTOUT_OBJECTS)
  assert.deepEqual(data.tools.layers.layerCount, LAYER_COUNT)
  assert.deepEqual(data.tools.layers.defaults, { numLayers: LAYER_COUNT.default, resolution: '2K', thinkingLevel: 'high' })
  assert.deepEqual(data.tools.map.tasks.map((task: { id: string }) => task.id), MAP_TASKS)
  assert.deepEqual(data.thumbnail.followUps, THUMBNAIL_FOLLOW_UPS)
  assert.deepEqual(data.print.formats.map((format: { id: string }) => format.id), PRINT_FORMATS.map(format => format.id))
  assert.deepEqual(data.print.formats.find((format: { id: string }) => format.id === 'a4-portrait').request, preparePrintFormat('a4-portrait'))
  assert.deepEqual(data.workbench.tools, WORKBENCH_TOOLS)
  assert.deepEqual(Object.keys(data.workbench.guide), [...WORKBENCH_TOOLS])
  assert.deepEqual([data.workbench.guide.edit.label, data.workbench.guide.edit.mcp], [WORKBENCH_TOOL_LABELS.edit, 'image_edit operation=edit pins'])
  assert.match(data.uiOnly.depthAndLight, /WebGL/)
  assert.match(data.mcpOnly.enqueue, /no control/)
  assert.deepEqual(Object.keys(data.tools.cutout.defaults), ['placement', 'resolution', 'thinkingLevel', 'promptWithoutObjects'])
  assert.ok(!('videoModels' in data) && !('video' in data.referencePrompting))
  assert.ok(data.referencePrompting.example.includes('[@Timo]'))
  assert.match(data.workflow.markup.maskImage, /white areas may change/)
})

test('preview is free and returns the exact request; generate uses the shared composers', async () => {
  generated = undefined
  const project = await call('projects', { action: 'create', title: 'Test video', angle: 'Clear visual contrast', videoUrl: 'https://youtu.be/context' })
  const meta = await call('meta_prompts', { action: 'create', name: 'Channel format', text: 'Use a yellow border' })
  useCollectionsStore.setState({ collections: [{ id: 'collection', name: 'Host', images: ['/known-image.png'], createdAt: 0 }] })
  const thumbnail = { prompt: 'Show [@Host] reacting', mode: 'thumbnail', collectionIds: ['collection'], projectId: project.data.id, metaPromptId: meta.data.id, thumbnailFollowUp: 'layers', presetId: '' }
  const preview = await call('preview_generation', thumbnail)
  assert.equal(preview.error, false, preview.text)
  assert.equal(generated, undefined, 'preview never invokes paid generation')
  assert.equal(preview.data.request.endpoint, NB3_ENDPOINTS.edit)
  const input = preview.data.request.input
  assert.equal(input.aspect_ratio, '16:9')
  assert.equal(input.resolution, '2K')
  assert.equal(input.thinking_level, 'medium')
  assert.equal(input.video_url, 'https://youtu.be/context', 'the project video is context when the caller gives none')
  assert.deepEqual(input.image_urls, ['upload://reference-1'])
  assert.ok(input.prompt.startsWith('Reference images attached, in order:\n1. Collection "@Host" (1 image)'))
  assert.equal(input.system_prompt, buildThumbnailSystemPrompt({ style: 'auto', thumbnailCompositing: true, faceFidelity: true, videoTitle: 'Test video', videoAngle: 'Clear visual contrast', customMetaPrompt: 'Use a yellow border', vector: false, separable: true }))
  assert.equal(preview.data.systemPrompt, input.system_prompt)
  assert.deepEqual(preview.data.referenceMentions, [{ collectionId: 'collection', promptReference: '[@Host]', mentionedInPrompt: true }])
  assert.equal(preview.data.estimateOnly, true)
  assert.equal(preview.data.costSource, 'list-price-estimate')
  assert.ok(preview.data.assumptions.includes(NB3_PRICING.note))
  assert.equal(preview.data.followUp.costSource, 'list-price-estimate')
  assert.deepEqual(preview.data.followUp.layers, THUMBNAIL_LAYER_PLAN)

  const own = await call('preview_generation', { ...thumbnail, videoUrl: '/clips/own.mp4', thumbnailFollowUp: 'none' })
  assert.equal(own.data.request.input.video_url, 'upload://video')
  assert.equal((await call('preview_generation', { ...thumbnail, videoUrl: '' })).data.request.input.video_url, undefined)
  assert.equal((await call('preview_generation', { ...thumbnail, videoUrl: 'clips/relative.mp4' })).error, true)

  const vector = await call('preview_generation', { prompt: 'A wordmark for "Nord"', mode: 'logo', style: 'wordmark', result: 'vector', presetId: '' })
  assert.equal(vector.error, false, vector.text)
  assert.equal(vector.data.request.endpoint, NB3_ENDPOINTS.svgLayering)
  assert.equal(vector.data.request.input.system_prompt, buildLogoSystemPrompt({ style: 'wordmark', transparent: false, hasReferences: false, vector: true }))
  assert.ok(!('background' in vector.data.request.input) && !('output_format' in vector.data.request.input))
  assert.match((await call('preview_generation', { prompt: 'x', result: 'vector', webSearch: true })).text, /result=vector does not support webSearch/)
  assert.equal((await call('preview_generation', { prompt: 'x', mode: 'thumbnail', result: 'vector', thumbnailFollowUp: 'layers' })).error, true)
  assert.match((await call('preview_generation', { prompt: 'x', mode: 'thumbnail', result: 'transparent' })).text, /not available in mode=thumbnail; choose one of: image, vector/)
  const cutout = (await call('preview_generation', { prompt: 'A paper plane', result: 'transparent', presetId: '' })).data.request.input
  assert.deepEqual([cutout.background, cutout.output_format], ['transparent', 'png'], 'transparent is always a PNG')

  const text = await call('preview_generation', { prompt: 'A lighthouse', webSearch: true, seed: 7, presetId: '' })
  assert.equal(text.data.request.endpoint, NB3_ENDPOINTS.generate)
  assert.deepEqual(text.data.request.input, { prompt: 'A lighthouse', aspect_ratio: '1:1', resolution: '2K', thinking_level: 'medium', seed: 7, num_images: 1, output_format: 'png', background: 'auto', enable_web_search: true })
  assert.equal(text.data.estimatedCostUsd, estimateJobCost({ kind: 'generate', prompt: 'A lighthouse', aspectRatio: '1:1', resolution: '2K', thinkingLevel: 'medium' }))
  assert.equal(generated, undefined)

  const logo = await call('generate', { prompt: 'A wordmark', mode: 'logo', style: 'wordmark', imageCount: 2 })
  assert.deepEqual(logo.data.jobIds, ['new-job'])
  assert.equal(logo.data.estimatedCostUsd, logo.data.estimatedCostPerImageUsd * 2)
  assert.equal(generated?.background, 'transparent', 'a logo starts on transparency')
  assert.ok(!('outputFormat' in generated!))
  assert.equal(generated?.isLogo, true)
  assert.equal(generated?.systemPrompt, buildLogoSystemPrompt({ style: 'wordmark', transparent: true, hasReferences: false, vector: false }))
  const opaqueLogo = (await call('preview_generation', { prompt: 'A wordmark', mode: 'logo', result: 'image', presetId: '' })).data
  assert.equal(opaqueLogo.request.input.background, 'opaque', 'a plain logo picture gets the ground of its mode')
  assert.equal(opaqueLogo.systemPrompt, buildLogoSystemPrompt({ style: 'auto', transparent: false, hasReferences: false, vector: false }))
  await call('generate', thumbnail)
  assert.equal(generated?.followUp, 'layers')
  assert.equal(generated?.videoUrl, 'https://youtu.be/context')
  assert.equal(generated?.projectId, project.data.id)
  for (const invalid of [{ imageCount: 5 }, { result: 'png' }, { mode: 'logo', style: 'clean' }, { mode: 'thumbnail', aspectRatio: '1:1' }, { mode: 'thumbnail', customMetaPrompt: 'x' }, { printFormat: 'a4-portrait' }, { thumbnailFollowUp: 'layers' }]) {
    assert.equal((await call('preview_generation', { prompt: 'x', ...invalid })).error, true, JSON.stringify(invalid))
  }

  const queued = await call('enqueue', { prompt: 'Queued only', thinkingLevel: 'high', result: 'vector', presetId: '' })
  assert.equal(queued.error, false, queued.text)
  assert.equal(useQueueStore.getState().isProcessing, false)
  const item = useQueueStore.getState().items[0]
  assert.equal(item.thinkingLevel, 'high')
  assert.equal(item.output, 'vector')
  assert.ok(!('models' in item) && !('quality' in item) && !('outputFormat' in item))
  await call('enqueue', { prompt: 'Queued cutout', result: 'transparent', presetId: '' })
  assert.deepEqual([useQueueStore.getState().items[1].output, useQueueStore.getState().items[1].background], ['image', 'transparent'])
  assert.equal((await call('enqueue', { prompt: 'x', videoUrl: 'https://youtu.be/x' })).error, true)
  assert.equal(useThumbnailProjectsStore.getState().projects.length, 1)
  assert.equal(useThumbnailMetaPromptsStore.getState().prompts.length, 1)
})

test('inline collection and image references remain bound at their prompt positions', async () => {
  useCollectionsStore.setState({ collections: [
    { id: 'person', name: 'Timo', images: ['/person.png'], createdAt: 0 },
    { id: 'background', name: 'Studio Wall', images: ['/wall.png'], createdAt: 0 },
  ] })
  const listed = (await call('collections', { action: 'list' })).data
  assert.deepEqual(listed.map((c: { promptReference: string }) => c.promptReference), ['[@Timo]', '[@Studio Wall]'])
  const prompt = 'Portrait of [@Timo] wearing the jacket from [Image 1], in [@Studio Wall], holding the prop from [Image 2], lit as in [Image 3]. Preserve the identity of [@Timo].'
  const args = { prompt, references: [fixture, fixture, fixture], collectionIds: ['person', 'background', 'person'], presetId: '' }
  const preview = await call('preview_generation', args)
  assert.equal(preview.error, false, preview.text)
  assert.ok(preview.data.request.input.prompt.endsWith(prompt))
  assert.equal(preview.data.request.input.image_urls.length, 5)
  assert.deepEqual(preview.data.referenceMentions, [
    { referenceIndex: 0, promptReference: '[Image 1]', mentionedInPrompt: true },
    { referenceIndex: 1, promptReference: '[Image 2]', mentionedInPrompt: true },
    { referenceIndex: 2, promptReference: '[Image 3]', mentionedInPrompt: true },
    { collectionId: 'person', promptReference: '[@Timo]', mentionedInPrompt: true },
    { collectionId: 'background', promptReference: '[@Studio Wall]', mentionedInPrompt: true },
  ])
  assert.ok(!preview.text.includes('aGVsbG8='), 'reference bytes stay out of the preview')
  assert.equal((await call('generate', args)).error, false)
  assert.equal(generated?.prompt, prompt)
  assert.deepEqual(generated?.labeledAttachments?.map(group => group.label), ['Image 1', 'Image 2', 'Image 3', 'Collection "@Timo" (1 image)', 'Collection "@Studio Wall" (1 image)'])
  const vague = await call('preview_generation', { ...args, prompt: 'A portrait of Timo from the reference collection' })
  assert.ok(vague.data.referenceMentions.every((ref: { mentionedInPrompt: boolean }) => !ref.mentionedInPrompt))
  assert.ok(registry.definitions.find(tool => tool.name === 'generate')?.inputSchema.properties?.prompt.description?.includes('inline'))
})

test('listings hide building blocks, group derived images and expose vector files and cost provenance', async () => {
  workbenchGallery()
  const listed = (await call('list_images')).data
  assert.deepEqual(listed.images.map((item: { id: string }) => item.id), ['photo', 'cutout', 'edit', 'mask', 'vector'])
  assert.equal((await call('list_images', { includeBuildingBlocks: true })).data.total, 9)
  const vector = listed.images.find((item: { id: string }) => item.id === 'vector')
  assert.equal(vector.svgPath, '/library/vector.svg')
  assert.equal(vector.svgMimeType, 'image/svg+xml')
  assert.equal(vector.costSource, 'usage-list-price')
  assert.match(vector.costProvenance, /real token usage/)
  const derived = (await call('list_images', { derivedFrom: 'photo' })).data
  assert.deepEqual(derived.sets.map((set: { setId: string; kind: string; images: { id: string }[] }) => [set.setId, set.kind, set.images.map(item => item.id)]), [
    ['set-layers', 'layer', ['layer-0', 'layer-1', 'layer-2']], ['set-map', 'map', ['depth']], ['set-cutout', 'cutout', ['cutout']],
  ])
  assert.deepEqual(derived.edits.map((item: { id: string }) => item.id), ['edit'])
  assert.equal(derived.sets[0].images[1].buildingBlock, true)
  assert.equal((await call('list_images', { derivedFrom: 'photo', mode: 'image' })).error, true)
  assert.equal((await call('list_images', { derivedFrom: 'absent' })).error, true)

  mediaReads.length = 0
  const svg = await registry.call('read_media', { id: 'vector', file: 'svg' }) as { content: { type: string; mimeType?: string; uri?: string }[] }
  assert.deepEqual(mediaReads, ['/library/vector.svg'])
  assert.equal(svg.content[1].mimeType, 'image/svg+xml')
  assert.equal((await call('read_media', { id: 'photo', file: 'svg' })).error, true)
  await call('export_media', { id: 'vector', file: 'svg', destination: '/out/logo.svg' })
  await call('export_media', { id: 'vector', destination: '/out/logo.png' })
  assert.deepEqual(mediaExports.map(entry => entry.filePath), ['/library/vector.svg', '/library/vector.png'])

  useGalleryStore.setState({ images: [image('known', { generationOptions: { ...generated!, attachments: ['data:image/png;base64,SHOULD_NOT_LEAK'] }, generationRequest: { endpoint: 'test', input: { prompt: 'exact prompt', image_urls: ['data:image/png;base64,SHOULD_NOT_LEAK'] } }, usage: { inputTokens: 10, outputTextTokens: 20, outputImageTokens: 30 }, description: 'What the model said' })] })
  assert.equal((await call('navigate', { target: 'create_variant', id: 'known' })).error, false)
  assert.equal((await call('navigate', { target: 'create_variant', id: 'missing' })).error, true)
  assert.ok(!(await call('list_images')).text.includes('SHOULD_NOT_LEAK'))
  assert.ok(!(await call('wait_for_jobs', { ids: ['known'], timeoutMs: 0 })).text.includes('SHOULD_NOT_LEAK'))
  const details = await call('generation_details', { id: 'known' })
  assert.ok(details.text.includes('exact prompt'))
  assert.ok(!details.text.includes('SHOULD_NOT_LEAK'))
  assert.deepEqual(details.data.usage, { inputTokens: 10, outputTextTokens: 20, outputImageTokens: 30 })
  assert.equal(details.data.description, 'What the model said')
  assert.equal((await call('wait_for_jobs', { ids: ['absent'], timeoutMs: 0 })).error, true)
  assert.ok(writes.includes('thumbnail-projects'))
})

test('image tools: previews are free, paid tools run the shared preparation', async () => {
  workbenchGallery()
  generated = undefined
  toolRun = undefined
  const layers = ['The sky and the street', 'The car', 'The lettering']
  const preview = await call('preview_image_tool', { imageId: 'photo', tool: 'layers', layers })
  assert.equal(preview.error, false, preview.text)
  assert.equal(toolRun, undefined, 'preview never starts a job')
  assert.equal(preview.data.request.endpoint, NB3_ENDPOINTS.layerDecomposition)
  assert.deepEqual(preview.data.request.input, { image_url: 'upload://source', aspect_ratio: '16:9', resolution: '2K', thinking_level: 'high', layers })
  assert.deepEqual(preview.data.outputs.map((output: { kind: string; label: string; hasAlpha: boolean }) => [output.kind, output.label, output.hasAlpha]), [['layer', layers[0], false], ['layer', layers[1], true], ['layer', layers[2], true]])
  assert.equal(preview.data.costSource, 'list-price-estimate')
  assert.equal(preview.data.estimatedCostUsd, estimateJobCost({ kind: 'layers', layers, source: '/library/photo.png', sourceWidth: sourceSize.width, sourceHeight: sourceSize.height }))

  const started = await call('image_layers', { imageId: 'photo', layers })
  assert.deepEqual(started.data.jobIds, ['tool-job-0', 'tool-job-1', 'tool-job-2'])
  assert.equal(toolRun?.job.kind, 'layers')
  assert.equal(toolRun?.job.source, '/library/photo.png')
  assert.equal(toolRun?.source.id, 'photo')
  assert.equal(started.data.estimatedCostUsd, toolRun?.estimatedCost)

  await call('image_cutout', { imageId: 'photo', objects: ['the car', 'the dog'], placement: 'centered' })
  assert.equal(toolRun?.job.kind === 'cutout' && toolRun.job.placement, 'centered')
  assert.equal(toolRun?.outputs.length, 2)
  await call('image_map', { imageId: 'photo', task: 'instance_segmentation', target: 'person' })
  assert.equal(toolRun?.job.kind === 'map' && toolRun.job.task, 'instance_segmentation')
  const upscale = await call('preview_image_tool', { imageId: 'photo', tool: 'upscale', resolution: '4K', outputFormat: 'webp' })
  assert.deepEqual(upscale.data.request, { endpoint: NB3_ENDPOINTS.upsample, input: { image_urls: ['upload://source'], resolution: '4K', output_format: 'webp' } })

  toolRun = undefined
  for (const [name, args] of [
    ['image_upscale', { imageId: 'photo', resolution: '8K' }], ['image_upscale', { imageId: 'photo', resolution: '1K' }], ['image_upscale', { imageId: 'photo' }],
    ['image_upscale', { imageId: 'photo', resolution: '2K', prompt: 'sharper' }], ['image_layers', { imageId: 'photo', numLayers: 7 }], ['image_layers', { imageId: 'photo', layers: ['one', 'two'] }],
    ['image_map', { imageId: 'photo', task: 'instance_segmentation' }], ['image_map', { imageId: 'photo', task: 'metric_depth', target: 'person' }], ['image_cutout', { imageId: 'absent' }],
    ['preview_image_tool', { imageId: 'photo', tool: 'upscale', resolution: '2K', objects: ['car'] }], ['preview_image_tool', { imageId: 'photo', tool: 'map' }],
    ['image_cutout', { imageId: 'photo', markedImage: 'mask' }], ['image_cutout', { imageId: 'photo', prompt: 'the car' }], ['image_layers', { imageId: 'photo', numLayers: 3, thinkingLevel: 'minimal' }], ['image_map', { imageId: 'photo', task: 'metric_depth', resolution: '4K' }],
    ['image_upscale', { imageId: 'cutout', resolution: '2K', outputFormat: 'jpeg' }],
  ] as const) assert.equal((await call(name, args)).error, true, `${name} ${JSON.stringify(args)}`)
  assert.equal(toolRun, undefined, 'invalid requests start nothing')
  const options = (await call('image_edit_options', { imageId: 'photo' })).data
  assert.deepEqual(options.tools.upscale.targets.map((target: { resolution: string; available: boolean }) => [target.resolution, target.available]), [['2K', true], ['4K', true], ['8K', false]])
  assert.ok(!options.tools.edit.aspectRatios.includes('16:9'))
  assert.deepEqual(options.layerSets, ['set-layers'])

  assert.deepEqual(options.tools.edit.operations, ['edit', 'zoom_out', 'aspect_ratio', 'blend'])
})

test('image_edit: every way the editor changes a picture runs through the shared builders', async () => {
  workbenchGallery()
  generated = undefined
  const described = await call('preview_image_edit', { imageId: 'photo', operation: 'edit', instruction: 'Make the car red' })
  assert.equal(described.error, false, described.text)
  assert.equal(generated, undefined, 'edit preview never generates')
  assert.equal(described.data.request.endpoint, NB3_ENDPOINTS.edit)
  assert.deepEqual(described.data.request.input.image_urls, ['upload://reference-1'])
  assert.ok(described.data.request.input.prompt.includes('In [Image 1]: Make the car red'))
  assert.equal(described.data.costSource, 'list-price-estimate')

  markers.at.length = markers.numbers.length = 0
  const pins = { imageId: 'photo', operation: 'edit', pins: [{ x: 0.25, y: 0.5, note: 'A red scarf' }, { x: 1, y: 0, note: ' Remove the sign ' }] }
  const pinned = await call('preview_image_edit', pins)
  assert.equal(pinned.error, false, pinned.text)
  assert.deepEqual(markers.at, [[sourceSize.width * 0.25, sourceSize.height * 0.5], [sourceSize.width, 0]], 'markers sit at the pinned fractions of the picture')
  assert.deepEqual(markers.numbers, ['1', '2'])
  assert.deepEqual(pinned.data.request.input.image_urls, ['upload://reference-1', 'upload://reference-2'])
  assert.ok(pinned.data.request.input.prompt.includes('At the yellow marker 1: A red scarf\nAt the yellow marker 2: Remove the sign\n\nThe drawn marks in [Image 2] show where this applies in [Image 1].'))
  assert.equal(generated, undefined)
  await call('image_edit', pins)
  assert.equal(generated?.prompt, 'A red scarf · Remove the sign')
  assert.deepEqual(generated?.labeledAttachments?.map(group => group.images), [['/library/photo.png'], [markedCopy]])
  assert.equal(generated?.parentImageId, 'photo')

  const removal = { imageId: 'photo', operation: 'edit', maskImage: 'mask' }
  const removalPreview = await call('preview_image_edit', removal)
  assert.equal(removalPreview.data.request.input.mask_url, 'upload://mask')
  assert.equal(removalPreview.data.request.input.resolution, '1K')
  assert.match(removalPreview.data.request.input.prompt, /\n\nRemove everything inside the masked area, including its shadow and reflection.*\n\nOnly the masked area of \[Image 1\] may change/)
  await call('image_edit', removal)
  assert.deepEqual([generated?.maskImage, generated?.prompt, generated?.attachments], ['/library/mask.png', 'Entfernt · photo', ['/library/photo.png']])
  await call('image_edit', { ...removal, replacement: ' a bunch of tulips ' })
  assert.ok(generated!.apiPrompt!.startsWith('Replace what is inside the masked area with: a bunch of tulips\n'))
  assert.equal(generated?.prompt, 'Ersetzt: a bunch of tulips')

  await call('image_edit', { imageId: 'photo', operation: 'edit', object: 'Layer 1', instruction: 'wears a blue hat ' })
  assert.ok(generated!.apiPrompt!.startsWith('In [Image 1]: Change only this element: Layer 1. wears a blue hat\n'))
  assert.equal(generated?.prompt, 'Layer 1: wears a blue hat')
  await call('image_edit', { imageId: 'photo', operation: 'blend' })
  assert.match(generated!.apiPrompt!, /^In \[Image 1\]: The elements in this picture were moved, resized and recoloured by hand\. Blend them/)
  assert.equal(generated?.prompt, 'Verschmolzen · photo')
  await call('image_edit', { imageId: 'photo', operation: 'edit', instruction: 'Remove it', markedImage: 'mask' })
  assert.deepEqual(generated?.labeledAttachments?.map(group => group.images), [['/library/photo.png'], ['/library/mask.png']])
  await call('image_edit', { imageId: 'photo', operation: 'zoom_out', factor: 2 })
  assert.match(generated!.apiPrompt!, /Zoom out from \[Image 1\]/)
  await call('image_edit', { imageId: 'photo', operation: 'aspect_ratio', aspectRatio: '1:1' })
  assert.equal(generated?.aspectRatio, '1:1')

  generated = undefined
  useGalleryStore.setState(state => ({ images: [...state.images, image('small-mask')] }))
  assert.match((await call('image_edit', { ...removal, maskImage: 'small-mask' })).text, /exactly the size/)
  assert.match((await call('image_edit', { ...removal, instruction: 'Make the car red' })).text, /instruction does not apply together with maskImage; pass replacement/)
  assert.match((await call('image_edit', { ...pins, instruction: 'x' })).text, /instruction does not apply together with pins/)
  assert.match((await call('image_edit', { imageId: 'photo', operation: 'edit', replacement: 'tulips' })).text, /replacement needs maskImage/)
  assert.match((await call('image_edit', { imageId: 'photo', operation: 'edit' })).text, /needs one of: instruction .* pins .* maskImage/)
  assert.match((await call('image_edit', { imageId: 'photo', operation: 'blend', instruction: 'x' })).text, /does not apply to operation=blend/)
  assert.match((await call('vector_text', { action: 'get', imageId: 'photo' })).text, /no vector file/)
  assert.match((await call('vector_text', { action: 'save', imageId: 'photo' })).text, /no vector file/)
  for (const invalid of [{ operation: 'edit', pins: [] }, { operation: 'edit', pins: [{ x: 1.2, y: 0.5, note: 'x' }] }, { operation: 'edit', pins: [{ x: 0.5, y: 0.5, note: ' ' }] }, { operation: 'edit', pins: [{ x: 0.5, y: 0.5 }] }, { operation: 'edit', instruction: 'x', object: 'Layer 1', markedImage: 'mask' }, { operation: 'edit', maskImage: 'mask', markedImage: 'mask' }, { operation: 'edit', instruction: 'x', factor: 2 }, { operation: 'zoom_out', factor: 5 }, { operation: 'zoom_out' }, { operation: 'aspect_ratio', aspectRatio: '16:9' }, { operation: 'aspect_ratio', aspectRatio: 'auto' }, { operation: 'inpaint', instruction: 'x' }]) {
    assert.equal((await call('image_edit', { imageId: 'photo', ...invalid })).error, true, JSON.stringify(invalid))
  }
  assert.equal(generated, undefined)
})

test('layer_stack arranges a layer set on the shared arrangement store', async () => {
  workbenchGallery()
  useLayerStackStore.setState({ arrangements: {} })
  const initial = (await call('layer_stack', { action: 'get', imageId: 'layer-2' })).data
  assert.equal(initial.setId, 'set-layers')
  assert.equal(initial.sourceImageId, 'photo')
  assert.equal(initial.arranged, false)
  assert.deepEqual(initial.layers.map((item: { imageId: string; label: string; filePath: string }) => [item.imageId, item.label, item.filePath]), [['layer-0', 'Layer 0', '/library/layer-0.png'], ['layer-1', 'Layer 1', '/library/layer-1.png'], ['layer-2', 'Layer 2', '/library/layer-2.png']])
  assert.deepEqual(initial.layers[0].placement, { x: 0, y: 0, scale: 1, hue: 0, visible: true })

  const placed = (await call('layer_stack', { action: 'place', setId: 'set-layers', imageId: 'layer-1', x: 0.25, scale: 99 })).data
  assert.deepEqual(placed.layers[1].placement, { x: 0.25, y: 0, scale: LAYER_SCALE.max, hue: 0, visible: true })
  const recoloured = (await call('layer_stack', { action: 'place', imageId: 'layer-1', hue: 400 })).data
  assert.equal(recoloured.layers[1].placement.hue, 40, 'hue wraps into 0–359')
  assert.equal((await call('layer_stack', { action: 'get', setId: 'set-layers' })).data.layers[1].placement.hue, 40, 'get reports the hue the editor shows')
  assert.match(registry.definitions.find(tool => tool.name === 'layer_stack')!.description, /hue recolours it/)
  assert.match((await call('layer_stack', { action: 'shift', imageId: 'layer-1', hue: 10 })).text, /x, y, scale, hue and visible only apply to action=place/)
  await call('layer_stack', { action: 'place', imageId: 'layer-1', hue: 0 })
  assert.deepEqual(useLayerStackStore.getState().arrangements['set-layers'].placements['layer-1'], placed.layers[1].placement)
  const shifted = (await call('layer_stack', { action: 'shift', imageId: 'layer-2', direction: 'down' })).data
  assert.deepEqual(shifted.layers.map((item: { imageId: string }) => item.imageId), ['layer-0', 'layer-2', 'layer-1'])
  for (const id of ['layer-0', 'layer-1', 'layer-2']) await call('layer_stack', { action: 'place', imageId: id, visible: false })
  assert.match((await call('layer_stack', { action: 'save', setId: 'set-layers' })).text, /hidden/)
  const reset = (await call('layer_stack', { action: 'reset', setId: 'set-layers' })).data
  assert.equal(reset.arranged, false)
  assert.deepEqual(reset.layers.map((item: { imageId: string }) => item.imageId), ['layer-0', 'layer-1', 'layer-2'])
  for (const invalid of [{ action: 'get' }, { action: 'get', imageId: 'photo' }, { action: 'get', setId: 'unknown' }, { action: 'place', setId: 'set-layers', x: 0.1 }, { action: 'place', imageId: 'layer-1' }, { action: 'shift', imageId: 'layer-1' }, { action: 'get', setId: 'set-layers', x: 0.1 }, { action: 'get', setId: 'set-map', imageId: 'layer-1' }]) {
    assert.equal((await call('layer_stack', invalid)).error, true, JSON.stringify(invalid))
  }
  assert.equal(useLayerStackStore.getState().arrangements['set-layers'], undefined, 'invalid calls change nothing')
})

test('navigation opens every editor tool by its name from the shared list', async () => {
  workbenchGallery()
  navigations.length = 0
  for (const tool of WORKBENCH_TOOLS) {
    assert.deepEqual((await call('navigate', { target: 'workbench', id: 'photo', tool })).data, { target: 'workbench', id: 'photo', tool })
    assert.deepEqual(navigations.at(-1), ['workbench', 'photo', tool])
  }
  const schema = registry.definitions.find(tool => tool.name === 'navigate')!.inputSchema.properties!
  assert.deepEqual(schema.tool.enum, WORKBENCH_TOOLS)
  for (const tool of WORKBENCH_TOOLS) assert.ok(schema.tool.description!.includes(`${tool} = `), `${tool} is explained`)
  assert.match(schema.tool.description!, /edit = Click-to-pin changes.*layers = Select.*erase = Paint a mask.*info = "Mehr"/)
  navigations.length = 0
  assert.equal((await call('navigate', { target: 'workbench', id: 'absent' })).error, true)
  assert.equal((await call('navigate', { target: 'workbench', id: 'photo', tool: 'video' })).error, true)
  assert.equal((await call('navigate', { target: 'library', tool: 'layers' })).error, true)
  assert.equal((await call('navigate', { target: 'viewer', id: 'photo' })).error, true, 'there is no viewer besides the editor')
  assert.equal(navigations.length, 0)
})

test('gallery_filters mirrors the search and filters of the top bar', async () => {
  const cleared = { query: '', dateRange: 'all', sortBy: 'newest', favoritesOnly: false, tags: [] }
  assert.deepEqual((await call('gallery_filters')).data, cleared)
  const narrowed = { query: 'fox', dateRange: 'week', sortBy: 'oldest', favoritesOnly: true, tags: ['brand'] }
  assert.deepEqual((await call('gallery_filters', narrowed)).data, narrowed)
  const store = useGalleryFilterStore.getState()
  assert.deepEqual([store.searchQuery, store.filterDateRange, store.sortBy, store.favoritesOnly, store.filterTags], ['fox', 'week', 'oldest', true, ['brand']])
  useGalleryFilterStore.getState().setFavoritesOnly(false)
  assert.deepEqual((await call('gallery_filters', { tags: [], dateRange: 'all' })).data, { ...narrowed, favoritesOnly: false, tags: [], dateRange: 'all' }, 'a change in the app is read back; omitted fields stay')
  assert.deepEqual((await call('gallery_filters', { clear: true })).data, cleared, 'clear also restores the sort order, like the reset of the search field')
  for (const removed of [{ smartAlbum: 'favorites' }, { model: NANO_BANANA_3 }, { aspectRatio: '16:9' }]) {
    assert.match((await call('gallery_filters', removed)).text, /unknown field\. Valid fields: query, dateRange, sortBy, favoritesOnly, tags, clear\./, JSON.stringify(removed))
  }
  assert.doesNotMatch(JSON.stringify(registry.definitions.find(tool => tool.name === 'gallery_filters')), /smart|model|aspect/i)
})

test('the active style is read, set and cleared through presets and applies to requests', async () => {
  usePresetsStore.setState({ presets: [{ id: 'film', name: 'Cinematic', suffix: 'film grain', isBuiltIn: false, createdAt: 0 }], activePresetId: null })
  const sent = async (args: Record<string, unknown> = {}) => (await call('preview_generation', { prompt: 'A lighthouse', ...args })).data.request.input.prompt
  assert.equal(await sent(), 'A lighthouse')
  assert.deepEqual((await call('presets', { action: 'select', id: 'film' })).data, { action: 'select', id: 'film' })
  assert.equal((await call('presets', { action: 'list' })).data.activeId, 'film')
  assert.equal(usePresetsStore.getState().activePresetId, 'film', 'the same store the token in the prompt reads')
  assert.equal(await sent(), 'A lighthouse, film grain')
  assert.equal(await sent({ presetId: '' }), 'A lighthouse', 'one request can go without it')
  assert.equal((await call('presets', { action: 'select', id: 'absent' })).error, true)
  assert.deepEqual((await call('presets', { action: 'select', id: '' })).data, { activeId: null })
  assert.equal(usePresetsStore.getState().activePresetId, null)
  assert.equal(await sent(), 'A lighthouse')
  usePresetsStore.getState().setActivePreset('film')
  assert.equal((await call('presets', { action: 'list' })).data.activeId, 'film', 'a choice made in the app is read back')
  await call('presets', { action: 'delete', id: 'film' })
  assert.equal((await call('presets', { action: 'list' })).data.activeId, null)
})

test('the composer table behind the controls and update_draft offers one result per request', () => {
  assert.deepEqual(resultRequest('image', 'image'), { output: 'image', background: 'auto' })
  assert.deepEqual(resultRequest('logo', 'image'), { output: 'image', background: 'opaque' })
  assert.deepEqual(resultRequest('print', 'transparent'), { output: 'image', background: 'transparent' })
  assert.deepEqual(resultRequest('logo', 'vector'), { output: 'vector' })
  assert.deepEqual([initialComposerSettings('logo').result, initialComposerSettings('image').result, initialComposerSettings('thumbnail').result], ['transparent', 'image', 'image'])
  assert.ok(!('outputFormat' in initialComposerSettings('image')) && !('background' in initialComposerSettings('image')))
  assert.deepEqual(MODE_FIELDS.thumbnail.results, ['image', 'vector'])
  for (const mode of ['image', 'thumbnail', 'logo', 'print', 'canvas'] as const) {
    const fields = draftFieldsFor(mode, false)
    assert.ok(fields.includes('result') && !(fields as string[]).some(field => ['output', 'background', 'outputFormat'].includes(field)), mode)
    assert.equal(fields.includes('aspectRatio'), mode !== 'thumbnail')
    assert.ok(!draftFieldsFor(mode, true).some(field => ['webSearch', 'imageSearch', 'videoUrl', 'pdfUrl'].includes(field)), `${mode}: a vector takes no search or context`)
  }
  assert.equal(resultOfRequest('image', { output: 'vector', background: 'transparent' }), 'vector')
  assert.equal(resultOfRequest('print', { background: 'transparent' }), 'transparent')
  assert.equal(resultOfRequest('thumbnail', { background: 'transparent' }), 'image', 'a result the mode does not offer becomes its default')
  assert.equal(resultOfRequest('logo', {}), 'transparent')
  assert.equal(resultOfRequest('logo', { background: 'opaque' }), 'image')
})

test('print generation shares composition and saved defaults; galleries stay separate', async () => {
  useSettingsStore.setState({ defaultImageCount: 1, printPrompt: 'Use our restrained green brand palette.' })
  const args = { mode: 'print', prompt: 'Weihnachtsmarkt. 14. Dezember. Use [Image 1] as the logo.', printFormat: 'a4-portrait', printStyle: 'swiss', references: [fixture], presetId: '' }
  const preview = await call('preview_generation', args)
  assert.equal(preview.error, false, preview.text)
  assert.equal(preview.data.options.isPrint, true)
  assert.equal(preview.data.options.printFormat, 'a4-portrait')
  assert.deepEqual([preview.data.request.input.aspect_ratio, preview.data.request.input.resolution], Object.values(preparePrintFormat('a4-portrait')))
  assert.match(preview.data.systemPrompt, /green brand palette/)
  assert.match(preview.data.request.input.prompt, /FINAL ARTWORK REQUIREMENTS/)
  assert.equal(preview.data.referenceMentions[0].mentionedInPrompt, true)
  const explicit = await call('preview_generation', { ...args, customMetaPrompt: '' })
  assert.doesNotMatch(explicit.data.systemPrompt, /green brand palette/)
  assert.match((await call('preview_generation', { ...args, result: 'vector' })).data.systemPrompt, /EDITABLE VECTOR FILE/)
  const generation = await call('generate', args)
  assert.equal(generation.error, false, generation.text)
  assert.equal(generated?.systemPrompt, preview.data.systemPrompt)
  assert.equal(generated?.isPrint, true)
  for (const patch of [{ printFormat: 'unknown' }, { printStyle: 'wordmark' }, { style: 'minimal' }, { imageCount: 100 }, { aspectRatio: '1:1' }]) {
    assert.equal((await call('preview_generation', { ...args, ...patch })).error, true, JSON.stringify(patch))
  }
  assert.equal((await call('preview_generation', { ...args, printFormat: 'custom', aspectRatio: '3:2' })).data.request.input.aspect_ratio, '3:2')
  assert.equal((await call('update_settings', { defaultPrintFormat: 'square', defaultPrintStyle: 'editorial', printPrompt: 'Saved print rules' })).error, false)
  const saved = await call('preview_generation', { mode: 'print', prompt: 'Saved defaults', presetId: '' })
  assert.equal(saved.data.options.printFormat, 'square')
  assert.equal(saved.data.options.printStyle, 'editorial')
  assert.match(saved.data.systemPrompt, /Saved print rules/)
  useGalleryStore.setState({ images: [image('print-test', { isPrint: true, printFormat: 'a4-portrait', printStyle: 'swiss' }), image('image-test')] })
  assert.deepEqual((await call('list_images', { mode: 'print' })).data.images.map((item: { id: string }) => item.id), ['print-test'])
  assert.deepEqual((await call('list_images', { mode: 'image' })).data.images.map((item: { id: string }) => item.id), ['image-test'])
  const source = image('print-ppi', { isPrint: true, printFormat: 'a4-portrait', width: 2240, height: 3168 })
  assert.deepEqual(imageSummary(source).printResolution, { widthMm: 210, heightMm: 297, effectivePpi: 271, rasterWidth: 2240, rasterHeight: 3168 })
  assert.equal(imageSummary({ ...source, printFormat: 'custom' }).printResolution, null)
})

test('projects overview shares newest-first ordering and session layout through MCP', async () => {
  const workspaces = [
    { id: 'old-folder', name: 'Old', color: '#fff', createdAt: 1 },
    { id: 'new-folder', name: 'New', color: '#fff', createdAt: 3 },
    { id: 'middle-folder', name: 'Middle', color: '#fff', createdAt: 2 },
  ]
  const previousWorkspaces = useWorkspaceStore.getState().workspaces
  const previousProjects = useThumbnailProjectsStore.getState().projects
  try {
    useWorkspaceStore.setState({ workspaces })
    useThumbnailProjectsStore.setState({ projects: workspaces.map(w => ({ ...w, title: w.name, angle: '' })) })
    assert.deepEqual((await call('workspaces', { action: 'list' })).data.workspaces.map((w: { id: string }) => w.id), ['new-folder', 'middle-folder', 'old-folder'])
    assert.deepEqual((await call('projects', { action: 'list' })).data.projects.map((p: { id: string }) => p.id), ['new-folder', 'middle-folder', 'old-folder'])
    assert.equal((await call('navigate', { target: 'projects', projectsSort: 'created-asc' })).data.projectsSort, 'created-asc')
    assert.deepEqual((await call('workspaces', { action: 'list' })).data.workspaces.map((w: { id: string }) => w.id), ['old-folder', 'middle-folder', 'new-folder'])
    assert.equal((await call('get_status')).data.view.projectsSort, 'created-asc')
    assert.deepEqual(sortOrganizations(workspaces, 'name-asc', [], 'workspaceId').map(w => w.id), ['middle-folder', 'new-folder', 'old-folder'])
    assert.equal((await call('navigate', { target: 'projects', projectsSort: 'unknown' })).error, true)
    assert.equal((await call('navigate', { target: 'image', projectsSort: 'name-asc' })).error, true)
    assert.equal((await call('navigate', { target: 'projects', projectsLayout: 'list' })).data.projectsLayout, 'list')
    useProjectsViewStore.getState().setLayout('grid')
    assert.equal((await call('get_status')).data.view.projectsLayout, 'grid', 'UI changes are immediately observable')
    assert.equal((await call('navigate', { target: 'projects', projectsLayout: 'table' })).error, true)
    assert.equal(useProjectsViewStore.getState().layout, 'grid', 'invalid requests must not mutate layout')
  } finally {
    useWorkspaceStore.setState({ workspaces: previousWorkspaces })
    useThumbnailProjectsStore.setState({ projects: previousProjects })
    useProjectsViewStore.getState().setLayout('grid')
    useProjectsViewStore.getState().setSort('created-desc')
  }
})

test('app_updates shares updater operations and exposes actionable failures without real installation', async () => {
  const api = window.api
  const calls: string[] = []
  const methods = ['getUpdateStatus', 'checkForUpdates', 'downloadUpdate', 'installUpdate', 'revealUpdate'] as const
  const previous = Object.fromEntries(methods.map(method => [method, api[method]]))
  const status = { state: 'downloaded' as const, currentVersion: '1.0.0', version: '1.1.0', canInstall: true, installMode: 'restart' as const, progress: 100 }
  try {
    api.getUpdateStatus = async () => { calls.push('status'); return status }
    api.checkForUpdates = async () => { calls.push('check'); return status }
    api.downloadUpdate = async () => { calls.push('download'); return status }
    api.installUpdate = async () => { calls.push('install'); return { success: true } }
    api.revealUpdate = async () => { calls.push('reveal'); return { success: true } }
    for (const action of ['status', 'check']) assert.deepEqual((await call('app_updates', { action })).data, status)
    const download = await call('app_updates', { action: 'download' })
    assert.deepEqual(download.data, { ...status, operation: 'download', poll: 'app_updates action=status' })
    for (const action of ['install', 'reveal']) assert.equal((await call('app_updates', { action })).data.success, true)
    assert.deepEqual(calls, ['status', 'check', 'download', 'status', 'install', 'reveal'])
    assert.equal((await call('app_updates', { action: 'force-install' })).error, true)
    api.installUpdate = async () => ({ success: false, error: 'No downloaded update to install.' })
    const failure = await call('app_updates', { action: 'install' })
    assert.equal(failure.error, true)
    assert.match(failure.text, /No downloaded update/)
  } finally {
    Object.assign(api, previous)
  }
})
