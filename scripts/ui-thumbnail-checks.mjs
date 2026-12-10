import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { ENDPOINTS, MOCK_COST } from './ui-harness.mjs'

const COMPOSITING = 'PHOTOSHOP COMPOSITING — DISTINCT VISUAL LAYERS'
const SEPARABLE = 'BUILT TO BE TAKEN APART'
const VIDEO = 'https://www.youtube.com/watch?v=mocked-project'
const PLAN = ['Clean inpainted background', 'Transparent PNG of ONLY the people', 'Transparent PNG of ONLY the lettering']

/** Thumbnail mode: its fixed format, projects, rules, the Photoshop look, the layers follow-up and the export. */
export async function runThumbnailChecks(studio) {
  const { page, call, refused, button, mock } = studio
  const draft = () => call('get_draft', { mode: 'thumbnail' })
  const card = id => page.locator(`[data-media-id="${id}"]`)
  const settingsFile = join(studio.profile.profile, 'imagestudio-settings.json')
  const saved = async () => JSON.parse(await readFile(settingsFile, 'utf8'))
  await call('update_settings', { thumbnailCompositing: true, thumbnailFollowUp: 'none' })
  await call('meta_prompts', { action: 'select', id: '' })
  await studio.freshComposer('thumbnail', { thumbnailStyle: 'auto' })

  // ── A fixed format, and the options of this mode ──────────────────
  let state = await draft()
  assert.deepEqual([state.aspectRatio, state.resolution, state.result, state.capabilities.results, state.capabilities.aspectRatios], ['16:9', '2K', 'image', ['image', 'vector'], ['16:9']])
  assert.ok(!state.capabilities.editableFields.includes('aspectRatio'))
  assert.equal(await button(/^Format:/).count(), 0)
  await page.getByTitle('Format und Auflösung sind in diesem Modus fest. Export: 1920 × 1080 px.').waitFor()
  await refused('update_draft', { mode: 'thumbnail', patch: { aspectRatio: '1:1' } }, /not available in this editor/)
  await refused('update_draft', { mode: 'thumbnail', patch: { result: 'transparent' } }, /result must be one of: image, vector/)
  for (const mode of ['image', 'logo', 'print']) {
    await refused('preview_generation', { mode, prompt: 'Never sent', thumbnailCompositing: true }, /thumbnailCompositing requires mode=thumbnail/)
    await refused('generate', { mode, prompt: 'Never sent', thumbnailFollowUp: 'layers' }, /thumbnailFollowUp requires mode=thumbnail/)
  }
  await refused('update_settings', { thumbnailCompositing: 'false' }, /expected boolean/)
  let drawer = await studio.openOptions()
  assert.deepEqual(await studio.texts(drawer.getByRole('group', { name: 'Stil' }).last().getByRole('button')), ['Frei', 'Clean', 'Balanced', 'MrBeast'])
  assert.deepEqual(await drawer.getByRole('group', { name: 'Ergebnis' }).last().getByRole('button').allTextContents(), ['Bild', 'Vektor'], 'A thumbnail has no transparent result')
  const look = drawer.getByRole('switch', { name: 'Photoshop-Look', exact: true })
  const split = drawer.getByRole('switch', { name: 'Danach in Ebenen trennen', exact: true })

  // ── The Photoshop look: one saved switch for both interfaces ──────
  assert.deepEqual([(await call('get_settings')).thumbnailCompositing, state.thumbnailCompositing, await look.getAttribute('aria-checked')], [true, true, 'true'], 'A profile without the option starts with it on')
  assert.ok(state.systemPrompt.includes(COMPOSITING))
  await look.click()
  state = await draft()
  assert.equal(state.thumbnailCompositing, false)
  assert.ok(!state.systemPrompt.includes(COMPOSITING))
  await studio.eventually(saved, value => value.thumbnailCompositing === false, 'The switch is saved')
  const plain = await call('preview_generation', { mode: 'thumbnail', prompt: 'Zwei Kollegen, Text „FEIERABEND“', presetId: '' })
  assert.deepEqual([plain.options.thumbnailCompositing, plain.request.input.system_prompt.includes(COMPOSITING)], [false, false])
  const overridden = await call('preview_generation', { mode: 'thumbnail', prompt: 'Zwei Kollegen, Text „FEIERABEND“', thumbnailCompositing: true, presetId: '' })
  assert.ok(overridden.request.input.system_prompt.includes(COMPOSITING))
  assert.equal((await call('get_settings')).thumbnailCompositing, false, 'A per-request override leaves the saved switch alone')
  await call('navigate', { target: 'image' })
  await call('navigate', { target: 'thumbnail' })
  drawer = await studio.openOptions()
  assert.equal(await look.getAttribute('aria-checked'), 'false', 'The switch survives leaving the mode')
  await call('update_draft', { mode: 'thumbnail', patch: { thumbnailCompositing: true, thumbnailStyle: 'bold' } })
  assert.equal(await look.getAttribute('aria-checked'), 'true')
  assert.equal(await button('MrBeast', drawer).getAttribute('aria-pressed'), 'true')
  assert.equal((await saved()).thumbnailCompositing, true)
  await button('Clean', drawer).click()
  assert.equal((await draft()).thumbnailStyle, 'clean')
  await button('Frei', drawer).click()

  // ── A project gives its thumbnails title, angle and video ─────────
  const project = await call('projects', { action: 'create', title: 'Nie wieder Billig-Stativ', angle: 'Der Moment, in dem die Kamera fällt', videoUrl: VIDEO })
  const other = await call('projects', { action: 'create', title: 'Anderes Video' })
  const rules = await call('meta_prompts', { action: 'create', name: 'Hauptkanal', text: 'Immer ein Gesicht links, höchstens drei Wörter.' })
  await call('projects', { action: 'select', id: project.id })
  await button('Nie wieder Billig-Stativ verlassen').waitFor()
  await page.getByText('Projektvideo', { exact: true }).waitFor()
  await call('meta_prompts', { action: 'select', id: rules.id })
  await button('Hauptkanal', drawer).waitFor()
  state = await draft()
  assert.deepEqual([state.videoUrl, state.videoUrlSource, state.project.id, state.activeMetaPromptId], [VIDEO, 'project', project.id, rules.id])
  assert.ok(state.systemPrompt.includes('Nie wieder Billig-Stativ') && state.systemPrompt.includes('Der Moment, in dem die Kamera fällt'))
  assert.ok(state.systemPrompt.trimEnd().endsWith('Immer ein Gesicht links, höchstens drei Wörter.'), 'Own rules are the last block, directly above the prompt')
  await button('Hauptkanal', drawer).click()
  const ruleList = page.getByRole('group', { name: 'Eigene Regeln', exact: true })
  await button('Keine', ruleList).click()
  assert.equal((await call('meta_prompts', { action: 'list' })).activeId, null)
  assert.ok(!(await draft()).systemPrompt.includes('Immer ein Gesicht links'))
  await button('Eigene Regeln', drawer).click()
  await button('Hauptkanal', ruleList).click()
  assert.equal((await call('meta_prompts', { action: 'list' })).activeId, rules.id)

  // ── The follow-up: every finished thumbnail is split once ─────────
  assert.deepEqual([(await call('get_settings')).thumbnailFollowUp, await split.getAttribute('aria-checked'), (await draft()).followUp], ['none', 'false', null])
  await split.click()
  state = await studio.eventually(draft, value => value.thumbnailFollowUp === 'layers', 'The follow-up switch reaches MCP')
  assert.deepEqual([state.followUp.id, state.followUp.costBasis, (await call('get_settings')).thumbnailFollowUp], ['layers', 'list-price-estimate', 'layers'])
  assert.ok(state.systemPrompt.includes(SEPARABLE), 'The thumbnail is designed to come apart')
  await page.getByLabel(/^Kostenschätzung: ca\. .* USD, zusätzlich ca\. .* USD für Ebenen$/).waitFor()
  await drawer.getByRole('button', { name: 'Vektor', exact: true }).click()
  assert.equal(await split.count(), 0, 'A vector already consists of layers')
  assert.equal((await draft()).followUp, null)
  await refused('generate', { mode: 'thumbnail', prompt: 'Never sent', result: 'vector', thumbnailFollowUp: 'layers' }, /thumbnailFollowUp=layers needs result=image/)
  await drawer.getByRole('button', { name: 'Bild', exact: true }).click()
  await studio.closeOptions()

  const prompt = 'Erschrockenes Gesicht, Text „NIE WIEDER“'
  const announced = await call('preview_generation', { mode: 'thumbnail', prompt, imageCount: 2, presetId: '' })
  assert.deepEqual([announced.request.endpoint, announced.request.input.video_url, announced.request.input.aspect_ratio, announced.request.input.resolution], [ENDPOINTS.edit, VIDEO, '16:9', '2K'])
  assert.deepEqual([announced.followUp.job, announced.followUp.layers.length, announced.followUp.estimateOnly], ['layers', 3, true])
  assert.ok(announced.followUp.estimatedCostUsd > 0 && announced.estimatedCostUsd > 0)
  await call('update_draft', { mode: 'thumbnail', patch: { prompt, imageCount: 2 } })
  assert.equal((await draft()).estimatedCostUsd, announced.estimatedCostUsd)
  assert.equal((await draft()).followUp.estimatedCostUsd, announced.followUp.estimatedCostUsd)
  let mark = await mock.count()
  const thumbnails = await studio.added(() => button('Generieren').click(), { count: 2 })
  const made = await studio.finished(thumbnails)
  const layersOf = async id => (await call('list_images', { derivedFrom: id })).sets.filter(set => set.kind === 'layer')
  const sets = await studio.eventually(() => Promise.all(thumbnails.map(layersOf)), value => value.every(list => list.length === 1 && list[0].images.length === 3), 'Each thumbnail gets one layer set')
  await studio.finished(sets.flatMap(([set]) => set.images.map(image => image.id)))
  await page.waitForTimeout(400)
  const calls = await mock.since(mark)
  const generated = calls.filter(one => one.endpoint === ENDPOINTS.edit), followUps = calls.filter(one => one.endpoint === ENDPOINTS.layerDecomposition)
  assert.deepEqual([calls.length, generated.length, followUps.length], [4, 2, 2], 'One extra layer request per finished thumbnail, nothing else')
  for (const one of generated) assert.deepEqual(one.input, announced.request.input, 'The thumbnail request is the announced one')
  for (const one of followUps) {
    assert.deepEqual([one.input.layers.length, one.input.num_layers, one.input.resolution, one.input.aspect_ratio], [3, undefined, '2K', '16:9'])
    one.input.layers.forEach((layer, index) => assert.ok(layer.startsWith(PLAN[index])))
  }
  const shaOf = async bytes => createHash('sha256').update(await bytes).digest('hex')
  assert.deepEqual((await Promise.all(followUps.map(one => shaOf(mock.file(one.input.image_url))))).sort(), (await Promise.all(made.map(image => shaOf(readFile(image.filePath))))).sort(), 'Each follow-up works on the file of its thumbnail')
  for (const [index, [set]] of sets.entries()) {
    const layers = await studio.finished(set.images.map(image => image.id))
    assert.deepEqual(layers.map(layer => [layer.parentImageId, layer.buildingBlock, layer.projectId, layer.thumbnailStyle]), Array.from({ length: 3 }, () => [thumbnails[index], true, project.id, 'auto']), 'The layers hang off their thumbnail and keep its project')
    assert.deepEqual(layers.map(layer => layer.hasAlpha), [false, true, true])
    for (const layer of layers) assert.equal(await card(layer.id).count(), 0)
  }
  for (const image of made) {
    assert.deepEqual([image.projectId, image.thumbnailStyle, image.thumbnailCompositing, image.costSource, image.cost], [project.id, 'auto', true, 'usage-list-price', MOCK_COST])
    await card(image.id).getByLabel('3 abgeleitete Ergebnisse').waitFor()
  }
  const details = await call('generation_details', { id: thumbnails[0] })
  assert.deepEqual([details.generationOptions.followUp, details.generationOptions.thumbnailCompositing, details.generationOptions.videoUrl], ['layers', true, VIDEO])
  assert.ok(details.generationOptions.systemPrompt.includes(SEPARABLE) && details.generationOptions.systemPrompt.includes(COMPOSITING))
  // The layers open as the object selection of their thumbnail.
  await card(thumbnails[0]).click()
  await studio.editor().locator('[data-workbench-tool="layers"]').click()
  await studio.editor().getByRole('button', { name: / auswählen$/ }).nth(1).waitFor()
  assert.equal(await studio.editor().getByRole('button', { name: / auswählen$/ }).count(), 2)
  await call('navigate', { target: 'close_panels' })
  await studio.editor().waitFor({ state: 'hidden' })

  // An agent chooses the follow-up per request; the saved switch is the default.
  mark = await mock.count()
  const [withoutLayers] = await studio.finished((await call('generate', { mode: 'thumbnail', prompt: 'Ohne Ebenen', thumbnailFollowUp: 'none', videoUrl: '', presetId: '' })).jobIds)
  await page.waitForTimeout(500)
  let sent = await mock.since(mark)
  assert.deepEqual(sent.map(one => one.endpoint), [ENDPOINTS.generate], 'No follow-up, and an empty videoUrl sends no project video')
  assert.ok(!sent[0].input.system_prompt.includes(SEPARABLE))
  assert.equal(withoutLayers.projectId, project.id)
  mark = await mock.count()
  const [withLayers] = await studio.finished((await call('generate', { mode: 'thumbnail', prompt: 'Mit Ebenen', projectId: '', metaPromptId: '', presetId: '' })).jobIds)
  await studio.eventually(() => layersOf(withLayers.id), value => value.length === 1 && value[0].images.every(image => image.status === 'completed'), 'The saved follow-up applies to an agent request')
  sent = await mock.since(mark)
  assert.deepEqual(sent.map(one => one.endpoint), [ENDPOINTS.generate, ENDPOINTS.layerDecomposition])
  assert.ok(!sent[0].input.system_prompt.includes('Nie wieder Billig-Stativ') && !sent[0].input.system_prompt.includes('Immer ein Gesicht links'), 'Empty IDs switch project and rules off')
  assert.equal(withLayers.projectId, undefined)
  await call('update_draft', { mode: 'thumbnail', patch: { thumbnailFollowUp: 'none', imageCount: 1, prompt: '' } })
  assert.equal((await call('get_settings')).thumbnailFollowUp, 'none')
  await call('meta_prompts', { action: 'select', id: '' })

  // ── Projects scope the thumbnail wall; folders do not ─────────────
  const wall = () => page.locator('[data-media-id]').evaluateAll(cards => cards.map(item => item.getAttribute('data-media-id')).sort())
  const inProject = [...thumbnails, withoutLayers.id].sort()
  assert.deepEqual(await wall(), inProject)
  assert.deepEqual((await call('list_images', { mode: 'thumbnail', projectId: project.id })).images.map(image => image.id).sort(), inProject)
  const folder = await call('workspaces', { action: 'create', name: 'Kein Einfluss auf Thumbnails' })
  await call('workspaces', { action: 'select', id: folder.id })
  await call('navigate', { target: 'thumbnail' })
  assert.equal((await call('get_status')).activeProjectId, null, 'The tab opens the overview')
  await studio.eventually(wall, value => value.length === 4, 'The overview ignores the open folder')
  await call('workspaces', { action: 'delete', id: folder.id })
  await call('update_image', { id: withLayers.id, projectId: other.id })
  await call('navigate', { target: 'projects' })
  await button('Anderes Video öffnen', studio.sheet('projects')).click()
  await studio.eventually(() => call('get_status'), value => value.activeProjectId === other.id && value.view.section === 'thumbnail', 'Opening a project card selects it for MCP')
  assert.deepEqual(await wall(), [withLayers.id])
  await button('Anderes Video verlassen').click()
  assert.equal((await call('get_status')).activeProjectId, null)
  // Moving a picture from the card files it under another video.
  await card(withoutLayers.id).hover()
  await button('Weitere Aktionen', card(withoutLayers.id)).click()
  await page.getByRole('menuitem', { name: 'In Video verschieben' }).click()
  await page.getByRole('menuitemradio', { name: 'Anderes Video' }).click()
  await studio.eventually(() => studio.image(withoutLayers.id), image => image.projectId === other.id, 'The card menu moves a thumbnail')

  // ── The YouTube preview and its exact export ──────────────────────
  await card(thumbnails[0]).hover()
  await button('Weitere Aktionen', card(thumbnails[0])).click()
  await page.getByRole('menuitem', { name: 'YouTube-Vorschau' }).click()
  const preview = page.getByRole('dialog', { name: 'YouTube-Vorschau', exact: true })
  await preview.waitFor()
  assert.equal((await call('get_status')).view.thumbnailPreviewImageId, thumbnails[0])
  await button('Hell', preview).click()
  // The safe zones are on from the start; every check is a switch of its own.
  assert.deepEqual(await preview.getByRole('group', { name: 'Prüfungen' }).getByRole('button').evaluateAll(items => items.map(item => [item.textContent, item.getAttribute('aria-pressed')])), [['Ränder', 'true'], ['Drittel', 'false'], ['Grau', 'false'], ['Unscharf', 'false']])
  for (const [name, pressed] of [['Ränder', 'false'], ['Drittel', 'true'], ['Grau', 'true'], ['Unscharf', 'true']]) {
    await button(name, preview).click()
    assert.equal(await button(name, preview).getAttribute('aria-pressed'), pressed)
  }
  await preview.getByRole('textbox', { name: 'Videotitel' }).fill('Mein Testtitel')
  assert.ok((await preview.getByText('Mein Testtitel').count()) >= 3, 'The title shows in every YouTube view')
  const exported = join(studio.profile.root, 'thumbnail.jpg')
  await mock.saveDialog(exported)
  await button('Exportieren', preview).click()
  await preview.getByRole('status').filter({ hasText: /^Gesichert: 1920 × 1080 · \d\.\d\d MB$/ }).waitFor()
  const file = await sharp(exported).metadata()
  assert.deepEqual([file.format, file.width, file.height], ['jpeg', 1920, 1080])
  assert.ok((await stat(exported)).size < 2_000_000, 'The export stays under YouTube\'s 2 MB')
  const viaAgent = await call('image_export', { imageId: thumbnails[0], thumbnail: true, destination: join(studio.profile.root, 'thumbnail-mcp.jpg') })
  assert.deepEqual([viaAgent.width, viaAgent.height, viaAgent.format, viaAgent.withinTargetSize], [1920, 1080, 'jpeg', true])
  assert.deepEqual([(await sharp(viaAgent.filePath).metadata()).width, (await sharp(viaAgent.filePath).metadata()).height], [1920, 1080])
  await refused('image_export', { imageId: thumbnails[0], thumbnail: true, format: 'png' }, /Thumbnail export uses its own JPEG quality/)
  await button('Nächstes Thumbnail', preview).click()
  await studio.eventually(() => call('get_status'), value => value.view.thumbnailPreviewImageId !== thumbnails[0], 'Stepping through the preview reaches MCP')
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'hidden' })
  await call('navigate', { target: 'thumbnail_preview', id: thumbnails[1] })
  await preview.waitFor()
  await button('Vorschau schließen', preview).click()

  // ── Deleting a project keeps its pictures ─────────────────────────
  await call('navigate', { target: 'projects' })
  const sheet = studio.sheet('projects')
  await studio.clickOnHover(button('Anderes Video entfernen', sheet))
  const confirm = page.getByRole('alertdialog', { name: 'Entfernen bestätigen' })
  await button('Abbrechen', confirm).click()
  assert.ok((await call('projects', { action: 'list' })).projects.some(item => item.id === other.id), 'Cancelling keeps the project')
  await studio.clickOnHover(button('Anderes Video entfernen', sheet))
  await button('Entfernen', confirm).click()
  await confirm.waitFor({ state: 'hidden' })
  assert.ok(!(await call('projects', { action: 'list' })).projects.some(item => item.id === other.id))
  for (const id of [withLayers.id, withoutLayers.id]) {
    const kept = await studio.image(id)
    assert.deepEqual([kept.projectId, kept.status, kept.thumbnailStyle], [undefined, 'completed', 'auto'], 'The pictures stay, as thumbnails without a project')
  }
  await call('projects', { action: 'delete', id: project.id })
  await button('Nie wieder Billig-Stativ öffnen', sheet).waitFor({ state: 'detached' })
  assert.equal((await studio.image(thumbnails[0])).projectId, undefined)
  await page.keyboard.press('Escape')
  await call('navigate', { target: 'thumbnail' })
  await studio.eventually(wall, value => value.length === 4, 'All thumbnails remain in the overview')
  await call('meta_prompts', { action: 'delete', id: rules.id })

}
