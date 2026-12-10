import assert from 'node:assert/strict'
import sharp from 'sharp'
import { ENDPOINTS } from './ui-harness.mjs'

const CURRENT_FORMATS = ['a4-portrait', 'a4-landscape', 'business-card', 'business-card-portrait', 'dl-portrait', 'dl-landscape', 'dl-105-landscape', 'dl-105-portrait', 'square-105', 'custom']

/** Print mode: physical formats mapped to the model's ratios, design rules, and artwork that stays Print. */
export async function runPrintChecks(studio) {
  const { page, call, refused, button, mock } = studio
  const draft = () => call('get_draft', { mode: 'print' })
  const card = id => page.locator(`[data-media-id="${id}"]`)
  await call('update_settings', { defaultPrintFormat: 'a4-portrait', defaultPrintStyle: 'auto', printPrompt: '' })
  await studio.freshComposer('print', { resolution: '4K' })
  assert.equal((await call('get_status')).view.section, 'print')

  // ── Formats are physical intent; the request is the nearest ratio ──
  const { print } = await call('get_capabilities')
  const requestOf = id => print.formats.find(format => format.id === id).request
  assert.deepEqual(print.formats.filter(format => !format.legacy).map(format => format.id), CURRENT_FORMATS)
  assert.deepEqual([print.formats.find(format => format.id === 'a4-portrait').widthMm, print.formats.find(format => format.id === 'a4-portrait').heightMm], [210, 297])
  assert.ok(['2:3', '3:4'].includes(requestOf('a4-portrait').aspectRatio), 'DIN A sits between 2:3 and 3:4')
  assert.deepEqual([requestOf('square-105'), requestOf('custom')], [{ aspectRatio: '1:1', resolution: '4K' }, null])
  let state = await draft()
  assert.deepEqual([state.printFormat, state.printStyle, state.printMetaPrompt, state.aspectRatio, state.resolution], ['a4-portrait', 'auto', '', requestOf('a4-portrait').aspectRatio, '4K'])
  assert.ok(state.systemPrompt.includes('FORMAT: DIN A Hochformat, target trim proportions 210 × 297 mm'))
  assert.ok(state.apiPrompt.startsWith('DESIGN BRIEF\n'))

  const drawer = await studio.openOptions()
  const format = drawer.getByRole('combobox', { name: 'Printformat', exact: true })
  const style = drawer.getByRole('combobox', { name: 'Print-Gestaltung', exact: true })
  assert.deepEqual(await format.locator('option').evaluateAll(options => options.map(option => option.value)), CURRENT_FORMATS, 'The window offers the current catalog')
  await format.selectOption('dl-landscape')
  state = await studio.eventually(draft, value => value.printFormat === 'dl-landscape', 'The chosen format reaches MCP')
  assert.equal(state.aspectRatio, requestOf('dl-landscape').aspectRatio)
  await drawer.getByText(`210 × 99 mm, erzeugt als ${state.aspectRatio}`).waitFor()
  await button(`Format: ${state.aspectRatio}`).waitFor()
  await studio.eventually(() => call('get_settings'), value => value.defaultPrintFormat === 'dl-landscape', 'The format is saved')
  await call('update_draft', { mode: 'print', patch: { printFormat: 'business-card-portrait', printStyle: 'swiss' } })
  assert.deepEqual([await format.inputValue(), await style.inputValue()], ['business-card-portrait', 'swiss'])
  await button(`Format: ${requestOf('business-card-portrait').aspectRatio}`).waitFor()
  await style.selectOption('editorial')
  await studio.eventually(draft, value => value.printStyle === 'editorial', 'The chosen design reaches MCP')
  await button('Eigene Regeln', drawer).click()
  const rules = drawer.getByRole('textbox', { name: 'Eigene Print-Gestaltungsregeln' })
  await rules.fill('Nur Tannengrün und warmes Elfenbein.')
  state = await studio.eventually(draft, value => value.printMetaPrompt === 'Nur Tannengrün und warmes Elfenbein.', 'Own rules reach MCP')
  assert.ok(state.systemPrompt.endsWith('CUSTOM ART DIRECTION\nThese user-defined rules override aesthetic defaults above.\nNur Tannengrün und warmes Elfenbein.'))
  await studio.eventually(() => call('get_settings'), value => value.printPrompt === 'Nur Tannengrün und warmes Elfenbein.', 'Own rules are saved')
  await call('update_draft', { mode: 'print', patch: { printMetaPrompt: 'Headlines in einer kräftigen Grotesk.' } })
  assert.equal(await rules.inputValue(), 'Headlines in einer kräftigen Grotesk.')
  // A ratio chosen by hand replaces the ratio a format implies.
  await studio.closeOptions()
  await button(/^Format:/).click()
  await page.getByRole('group', { name: 'Format', exact: true }).getByRole('button', { name: '5:4', exact: true }).click()
  state = await studio.eventually(draft, value => value.printFormat === 'custom', 'A hand-picked ratio makes the format free')
  assert.equal(state.aspectRatio, '5:4')
  for (const invalid of [{ printFormat: 'a2-portrait' }, { printStyle: 'wordmark' }]) await refused('update_draft', { mode: 'print', patch: invalid }, /expected one of/)
  await refused('update_draft', { mode: 'print', patch: { logoStyle: 'minimal' } }, /not available in this editor/)

  // ── One brief, announced and sent alike from both sides ───────────
  const reference = await call('import_media', { source: await studio.fixtureFile('logo.png', { width: 512, height: 512, seed: 'Logo', kind: 'logo' }), name: 'Logo der Rösterei' })
  const brief = 'Flyer für eine Kaffeerösterei, „FRISCH GERÖSTET“, [Image 1] klein unten rechts.'
  const request = { mode: 'print', prompt: brief, printFormat: 'business-card', printStyle: 'swiss', customMetaPrompt: 'Nur Tannengrün und warmes Elfenbein.', resolution: '1K', references: [reference.id], presetId: '' }
  const preview = await call('preview_generation', request)
  assert.equal(preview.request.endpoint, ENDPOINTS.edit)
  assert.deepEqual([preview.request.input.aspect_ratio, preview.request.input.resolution], [requestOf('business-card').aspectRatio, '1K'])
  assert.ok(preview.request.input.prompt.includes(`\n\nDESIGN BRIEF\n${brief}\n\nFINAL ARTWORK REQUIREMENTS\n`), 'The production rules travel next to the brief')
  assert.ok(preview.request.input.system_prompt.includes('FORMAT: Visitenkarte quer, target trim proportions 85 × 55 mm'))
  assert.ok(preview.request.input.system_prompt.includes('rigorous typographic grid') && preview.request.input.system_prompt.includes('REFERENCES: Follow attached brand assets'))
  assert.ok(preview.request.input.system_prompt.endsWith('Nur Tannengrün und warmes Elfenbein.'))
  await call('update_draft', { mode: 'print', patch: { prompt: brief, printFormat: 'business-card', printStyle: 'swiss', printMetaPrompt: 'Nur Tannengrün und warmes Elfenbein.', resolution: '1K', references: [reference.id], collectionIds: [], imageCount: 1, result: 'image' } })
  state = await draft()
  assert.deepEqual([state.systemPrompt, state.apiPrompt, state.references[0].promptReference], [preview.request.input.system_prompt, preview.options.apiPrompt, '[Image 1]'])
  await call('update_settings', { antiDetection: true })
  let mark = await mock.count()
  const [byHand] = await studio.added(() => button('Generieren').click())
  const [byAgent] = (await call('generate', request)).jobIds
  const [card1, card2] = await studio.finished([byHand, byAgent])
  const sent = await mock.since(mark)
  assert.equal(sent.length, 2)
  for (const one of sent) assert.deepEqual({ ...one.input, image_urls: ['upload://reference-1'] }, preview.request.input, 'The request is the one the preview announced')
  await call('update_settings', { antiDetection: false })
  for (const design of [card1, card2]) {
    assert.deepEqual([design.isPrint, design.printFormat, design.printStyle, design.printMetaPrompt, design.mimeType], [true, 'business-card', 'swiss', 'Nur Tannengrün und warmes Elfenbein.', 'image/png'], 'Print artwork skips the storage post-processing')
    assert.deepEqual([design.printResolution.widthMm, design.printResolution.rasterWidth, design.printResolution.effectivePpi], [85, design.width, Math.round(Math.min(design.width / 85, design.height / 55) * 25.4)], 'The ppi follows from the real pixels')
    assert.equal((await sharp(design.filePath).metadata()).format, 'png')
    await card(design.id).waitFor()
  }
  assert.deepEqual((await call('list_images', { mode: 'print' })).images.map(image => image.id).sort(), [byHand, byAgent].sort())
  assert.ok(!(await call('list_images', { mode: 'image' })).images.some(image => [byHand, byAgent].includes(image.id)), 'Print designs stay out of the image overview')
  const details = await call('generation_details', { id: byHand })
  assert.deepEqual([details.generationOptions.printMetaPrompt, details.generationOptions.apiPrompt], ['Nur Tannengrün und warmes Elfenbein.', preview.options.apiPrompt])
  await refused('generate', { mode: 'print', prompt: 'Never sent', printFormat: 'a2-portrait' }, /expected one of/)
  const cleared = await call('preview_generation', { mode: 'print', prompt: brief, customMetaPrompt: '', printFormat: 'custom', aspectRatio: '4:5', resolution: '1K', presetId: '' })
  assert.ok(!cleared.request.input.system_prompt.includes('CUSTOM ART DIRECTION'), 'An explicit empty text sends no own rules')
  assert.deepEqual([cleared.request.input.aspect_ratio, cleared.request.endpoint], ['4:5', ENDPOINTS.generate])
  const vector = await call('preview_generation', { mode: 'print', prompt: brief, result: 'vector', resolution: '1K', presetId: '' })
  assert.deepEqual([vector.request.endpoint, vector.request.input.system_prompt.includes('EDITABLE VECTOR FILE')], [ENDPOINTS.svgLayering, true])

  // ── Changing print artwork keeps it Print, without re-designing it ─
  mark = await mock.count()
  const [zoomed] = await studio.finished((await call('image_edit', { imageId: byHand, operation: 'zoom_out', factor: 1.5 })).jobIds)
  const [reworded] = await studio.finished((await call('image_edit', { imageId: byHand, operation: 'edit', instruction: 'Setze die Überschrift in Versalien' })).jobIds)
  const edits = await mock.since(mark)
  for (const one of edits) assert.equal(one.input.system_prompt, undefined, 'An edit keeps its own instruction instead of the design rules')
  assert.match(edits[0].input.prompt, /Give the artwork in \[Image 1\] more deliberate breathing room: the existing layout takes up about 1\/1\.5 of the canvas/)
  assert.ok(!edits[1].input.prompt.includes('DESIGN BRIEF'))
  for (const result of [zoomed, reworded]) assert.deepEqual([result.isPrint, result.printFormat, result.parentImageId, result.mimeType], [true, 'business-card', byHand, 'image/png'])
  const [upscaled] = await studio.finished((await call('image_upscale', { imageId: byHand, resolution: '2K' })).jobIds)
  assert.deepEqual([upscaled.isPrint, upscaled.printFormat], [true, 'business-card'], 'Tool results keep the classification')

  // ── Importing as Print ────────────────────────────────────────────
  const artwork = await studio.fixtureFile('plakat.png', { width: 600, height: 900, seed: 'Plakat', kind: 'poster' })
  const imported = await call('import_media', { source: artwork, name: 'Importiertes Plakat', importMode: 'print', printFormat: 'a4-portrait' })
  assert.deepEqual([imported.isPrint, imported.printFormat, imported.width, imported.height, imported.mimeType, imported.printResolution.effectivePpi], [true, 'a4-portrait', 600, 900, 'image/png', Math.round(600 / 210 * 25.4)])
  await refused('import_media', { source: artwork, printFormat: 'a4-portrait' }, /printFormat requires importMode: print/)
  await button('Menü').click()
  await page.getByRole('menuitem', { name: 'Bild importieren' }).click()
  const importer = page.getByRole('dialog', { name: 'Bild importieren', exact: true })
  await importer.getByRole('heading', { name: 'Print-Design importieren' }).waitFor()
  await importer.getByRole('textbox', { name: 'Bild-URL oder Dateipfad' }).fill(artwork)
  await importer.getByRole('combobox', { name: 'Print-Importformat' }).selectOption('dl-portrait')
  await button('Hinzufügen', importer).click()
  await importer.waitFor({ state: 'hidden' })
  const byPerson = (await call('list_images', { mode: 'print' })).images.find(image => image.model === 'imported' && image.printFormat === 'dl-portrait')
  assert.deepEqual([byPerson.width, byPerson.height, (await call('get_status')).view.section], [600, 900, 'print'])
  await card(byPerson.id).waitFor()
  assert.deepEqual((await page.locator('[data-media-id]').evaluateAll(cards => cards.map(item => item.getAttribute('data-media-id')))).sort(), (await call('list_images', { mode: 'print' })).images.map(image => image.id).sort())

  await button('Eingabe leeren').click()
  await call('update_settings', { defaultPrintFormat: 'a4-portrait', defaultPrintStyle: 'auto', printPrompt: '' })
  state = await studio.eventually(draft, value => value.printFormat === 'a4-portrait' && value.printMetaPrompt === '', 'Saved print settings reach the open composer')
  assert.equal(state.printStyle, 'auto')
  await call('navigate', { target: 'image' })
}
