import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { ENDPOINTS, MOCK_COST } from './ui-harness.mjs'

/** Layered SVGs: made by the model, their text changed locally, exported as the file they are. */
export async function runVectorChecks(studio) {
  const { page, call, refused, button, mock } = studio
  const editor = studio.editor()
  const card = id => page.locator(`[data-media-id="${id}"]`)
  await studio.freshComposer('image', { aspectRatio: '4:5' })

  // ── A vector from a prompt, from the composer and from an agent ───
  const request = { prompt: 'Plakat mit „SOMMERFEST“ und „12. Juli im Stadtpark“', result: 'vector', aspectRatio: '4:5', resolution: '1K', presetId: '' }
  const preview = await call('preview_generation', request)
  assert.equal(preview.request.endpoint, ENDPOINTS.svgLayering)
  assert.deepEqual(preview.request.input, { prompt: request.prompt, aspect_ratio: '4:5', resolution: '1K', thinking_level: 'medium' }, 'A vector request has no format, background or count')
  let mark = await mock.count()
  const drawer = await studio.openOptions()
  await drawer.getByRole('button', { name: 'Vektor', exact: true }).click()
  await studio.closeOptions()
  await studio.prompt().click()
  await page.keyboard.type(request.prompt)
  assert.equal((await call('get_draft', { mode: 'image' })).estimatedCostUsd, preview.estimatedCostUsd)
  const [byHand] = await studio.added(() => button('Generieren').click())
  const [byAgent] = (await call('generate', request)).jobIds
  const [poster, second] = await studio.finished([byHand, byAgent])
  for (const sent of await mock.since(mark)) assert.deepEqual([sent.endpoint, sent.input], [preview.request.endpoint, preview.request.input])
  for (const vector of [poster, second]) {
    assert.ok(vector.svgPath.endsWith('.svg') && vector.filePath.endsWith('.png'))
    assert.deepEqual([vector.svgMimeType, vector.derivation.kind, vector.mimeType, vector.costSource, vector.cost], ['image/svg+xml', 'vector', 'image/png', 'usage-list-price', MOCK_COST])
    assert.match(await readFile(vector.svgPath, 'utf8'), /^<svg[^>]*>.*<text[^>]*>SOMMERFEST<\/text>/s, 'The SVG is stored as the provider returned it')
    assert.match(await card(vector.id).textContent(), /SVG/)
  }
  await button('Eingabe leeren').click()
  await call('update_draft', { mode: 'image', patch: { result: 'image', aspectRatio: '1:1' } })

  // ── Its text, read by both interfaces ─────────────────────────────
  const read = await call('vector_text', { action: 'get', imageId: poster.id })
  assert.equal(read.svgPath, poster.svgPath)
  assert.deepEqual(read.texts.map(text => [text.index, text.text, text.fontFamily]), [[0, 'SOMMERFEST', 'Helvetica, Arial, sans-serif'], [1, '12. Juli im Stadtpark', 'Helvetica, Arial, sans-serif']])
  assert.equal(read.texts[1].fill, '#ffffff')
  await card(poster.id).click()
  await editor.locator('[data-workbench-tool="info"]').click()
  await editor.locator('[data-workbench-tool="vector"]').click()
  const panel = editor.getByRole('region', { name: 'Text', exact: true })
  const wording = index => panel.getByRole('textbox', { name: `Wortlaut von Text ${index}`, exact: true })
  await wording(1).waitFor()
  assert.deepEqual([await wording(1).inputValue(), await wording(2).inputValue()], read.texts.map(text => text.text))
  assert.equal(await panel.getByRole('textbox', { name: 'Schrift von Text 2' }).inputValue(), 'Helvetica, Arial, sans-serif')
  assert.equal((await call('get_status')).view.workbenchTool, 'vector')
  const save = button('Als neue Fassung sichern', editor)
  assert.equal(await save.isDisabled(), true, 'Nothing to save before a change')

  // ── Changed locally: a new version, no provider request ───────────
  mark = await mock.count()
  await wording(1).fill('WINTERFEST')
  await panel.getByLabel('Farbe von Text 1').fill('#00ff88')
  await panel.getByRole('textbox', { name: 'Schrift von Text 2' }).fill('Georgia')
  const [edited] = await studio.added(() => save.click())
  await studio.eventually(async () => (await call('get_status')).view.workbenchImageId, id => id === edited, 'The saved version takes the stage')
  const version = await studio.image(edited)
  assert.deepEqual([version.parentImageId, version.derivation.kind, version.cost, version.costSource], [poster.id, 'vector', 0, undefined])
  assert.match(version.costProvenance, /No recorded provenance|locally/i)
  assert.notEqual(version.svgPath, poster.svgPath)
  const markup = await readFile(version.svgPath, 'utf8')
  assert.match(markup, /<text[^>]*fill="#00ff88"[^>]*>WINTERFEST<\/text>/)
  assert.match(markup, /<tspan font-family="Georgia">12\. Juli im Stadtpark<\/tspan>/)
  assert.match(await readFile(poster.svgPath, 'utf8'), />SOMMERFEST</, 'The original keeps its text')
  assert.deepEqual((await call('vector_text', { action: 'get', imageId: edited })).texts.map(text => [text.text, text.fill, text.fontFamily]), [['WINTERFEST', '#00ff88', 'Helvetica, Arial, sans-serif'], ['12. Juli im Stadtpark', '#ffffff', 'Georgia']])
  const rendered = await sharp(version.filePath).metadata()
  assert.deepEqual([rendered.format, rendered.width, rendered.height], ['png', poster.width, poster.height], 'The preview is rendered again at the size of the original')
  assert.equal(await wording(1).inputValue(), 'WINTERFEST', 'The editor shows the saved text')

  const viaAgent = await call('vector_text', { action: 'save', imageId: poster.id, edits: [{ index: 0, text: 'HERBSTFEST' }, { index: 1, fill: 'rebeccapurple' }] })
  assert.match(viaAgent.charge, /^None/)
  assert.deepEqual(viaAgent.texts.map(text => [text.text, text.fill]), [['HERBSTFEST', read.texts[0].fill], ['12. Juli im Stadtpark', 'rebeccapurple']])
  assert.deepEqual([viaAgent.saved.parentImageId, viaAgent.saved.cost], [poster.id, 0])
  await editor.getByRole('list', { name: 'Fassungen dieses Bildes' }).getByRole('listitem').nth(2).waitFor()
  assert.equal(await mock.count(), mark, 'Editing text never calls the provider')
  await refused('vector_text', { action: 'save', imageId: poster.id, edits: [{ index: 9, text: 'x' }] }, /Text 10 gibt es/)
  await refused('vector_text', { action: 'save', imageId: poster.id, edits: [{ index: 0, fill: 'kein-farbwert' }] }, /keine gültige Farbe/)
  await refused('vector_text', { action: 'save', imageId: poster.id }, /edits is required/)
  await refused('vector_text', { action: 'get', imageId: poster.id, edits: [{ index: 0, text: 'x' }] }, /edits only apply to action=save/)

  // ── The SVG leaves the app as the file it is ──────────────────────
  const fromTool = join(studio.profile.root, 'aus-werkzeug.svg'), fromMenu = join(studio.profile.root, 'aus-export.svg')
  await mock.saveDialog(fromTool)
  await button('SVG', editor).click()
  assert.equal(await studio.eventually(() => readFile(fromTool, 'utf8').catch(() => ''), text => !!text, 'The tool exports the SVG'), markup)
  await mock.saveDialog(fromMenu)
  await button('Exportoptionen', editor).click()
  await editor.getByRole('group', { name: 'Format', exact: true }).getByRole('button', { name: 'SVG', exact: true }).click()
  await button(/^Als SVG exportieren/, editor).click()
  assert.equal(await studio.eventually(() => readFile(fromMenu, 'utf8').catch(() => ''), text => !!text, 'The export menu offers the SVG'), markup)
  const copied = await call('export_media', { id: edited, file: 'svg', destination: join(studio.profile.root, 'aus-mcp.svg') })
  assert.equal(await readFile(copied.filePath, 'utf8'), markup)
  const link = await studio.raw('read_media', { id: edited, file: 'svg' })
  assert.ok(link.content.some(item => item.type === 'resource_link' && item.mimeType === 'image/svg+xml' && item.uri.endsWith('.svg')))
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await editor.waitFor({ state: 'hidden' })

  // ── A flat picture rebuilt as SVG ─────────────────────────────────
  const [flat] = await studio.finished((await call('generate', { prompt: 'Flaches Plakat', aspectRatio: '4:5', resolution: '1K', presetId: '' })).jobIds)
  await refused('vector_text', { action: 'get', imageId: flat.id }, /has no vector file/)
  await refused('export_media', { id: flat.id, file: 'svg', destination: join(studio.profile.root, 'gibt-es-nicht.svg') }, /has no SVG/)
  const rebuild = await call('preview_image_vectorize', { imageId: flat.id })
  assert.equal(rebuild.request.endpoint, ENDPOINTS.svgLayering)
  assert.deepEqual(rebuild.request.input.image_urls, ['upload://reference-1'])
  await call('navigate', { target: 'workbench', id: flat.id, tool: 'vector' })
  await panel.getByText('Das ist ein Nachbau durch das Modell').waitFor()
  assert.equal(await panel.getByRole('textbox').count(), 0, 'A flat picture has no live text yet')
  mark = await mock.count()
  const [rebuiltByHand] = await studio.added(() => button(/^Text editierbar machen ca\. \$/, editor).click())
  const [rebuiltByAgent] = (await call('image_vectorize', { imageId: flat.id })).jobIds
  const rebuilt = await studio.finished([rebuiltByHand, rebuiltByAgent])
  const sent = await mock.since(mark)
  assert.equal(sent.length, 2)
  for (const one of sent) {
    assert.equal(one.endpoint, ENDPOINTS.svgLayering)
    assert.deepEqual({ ...one.input, image_urls: rebuild.request.input.image_urls }, rebuild.request.input, 'Both interfaces send the announced rebuild')
    assert.equal((await mock.describe(one.input.image_urls[0])).sha, (await mock.describe(sent[0].input.image_urls[0])).sha)
    assert.deepEqual(await mock.file(one.input.image_urls[0]), await readFile(flat.filePath), 'The original file goes along, not a compressed copy')
  }
  for (const result of rebuilt) assert.deepEqual([result.parentImageId, !!result.svgPath, result.derivation.kind], [flat.id, true, 'vector'])
  assert.ok((await call('vector_text', { action: 'get', imageId: rebuilt[0].id })).texts.length > 0)
  await editor.getByRole('img', { name: `Vektor · ${flat.prompt}` }).waitFor()
  await call('navigate', { target: 'close_panels' })
  await editor.waitFor({ state: 'hidden' })
}
