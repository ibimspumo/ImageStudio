import assert from 'node:assert/strict'
import { ENDPOINTS, MOCK_KEY, SECTION_LABELS } from './ui-harness.mjs'

const IMAGE_TOOLS = ['image_edit_options', 'preview_image_edit', 'image_edit', 'image_upscale', 'image_cutout', 'image_layers', 'image_map', 'preview_image_tool', 'preview_image_vectorize', 'image_vectorize', 'vector_text', 'layer_stack', 'image_crop', 'image_export']
const CORE_TOOLS = ['get_capabilities', 'get_status', 'get_settings', 'update_settings', 'generate', 'preview_generation', 'enqueue', 'queue', 'navigate', 'get_draft', 'update_draft', 'generate_draft', 'list_images', 'read_image', 'read_media', 'export_media', 'import_media', 'wait_for_jobs', 'cancel_generation', 'generation_details', 'refresh_costs', 'collections', 'presets', 'workspaces', 'projects', 'meta_prompts', 'gallery_filters', 'app_updates']
const RETIRED_TOOLS = ['generate_video', 'image_remove_background', 'image_inpaint', 'chats', 'chat_generate', 'image_processing_options', 'models']
const RETIRED_OPTIONS = { models: ['google/nano-banana-3'], quality: 'high', imageSize: { width: 1024, height: 1024 }, outputCompression: 80, outputFormat: 'png', output: 'vector', background: 'transparent', negativePrompt: 'blurry' }
const RETIRED_NAMES = /gpt[- ]?image|topaz|bria|kling|seedance|nano-banana-2|nano banana pro/i
const SHEETS = ['references', 'styles', 'projects', 'activity', 'settings']

/** What exists, what is gone, and that both interfaces say so. Starts on a profile without a key. */
export async function runDiscoveryChecks(studio) {
  const { page, call, refused, button, tools } = studio
  const names = tools.map(tool => tool.name)

  // A profile without a key lands on the one thing that is missing, and nothing can be sent.
  await studio.sheet('settings').getByRole('heading', { name: 'Ein Schlüssel, dann geht es los.' }).waitFor()
  assert.equal((await call('get_status')).view.section, 'settings')
  assert.equal((await call('get_settings')).apiKeyConfigured, false)
  await refused('generate', { prompt: 'Never sent' }, /No fal\.ai API key/)
  await call('update_settings', { falApiKey: MOCK_KEY })
  await studio.sheet('settings').getByRole('heading', { name: 'Einstellungen', exact: true }).waitFor()
  const settings = await call('get_settings')
  assert.equal(settings.apiKeyConfigured, true)
  assert.ok(!JSON.stringify(settings).includes(MOCK_KEY), 'Ordinary settings never contain the key')
  assert.equal((await call('get_api_key')).apiKey, MOCK_KEY)
  assert.ok(!JSON.stringify(await call('get_status')).includes(MOCK_KEY), 'Status never contains the key')
  await page.keyboard.press('Escape')
  await studio.sheet('settings').waitFor({ state: 'hidden' })
  assert.equal((await call('get_status')).view.section, 'image')

  for (const name of [...CORE_TOOLS, ...IMAGE_TOOLS]) assert.ok(names.includes(name), `${name} is discoverable`)
  for (const name of RETIRED_TOOLS) {
    assert.ok(!names.includes(name), `${name} is absent from discovery`)
    await refused(name, {}, /Unknown tool/)
  }
  for (const tool of tools) assert.doesNotMatch(`${tool.name} ${tool.description} ${JSON.stringify(tool.inputSchema)}`, RETIRED_NAMES, `${tool.name} names no retired model`)

  const capabilities = await call('get_capabilities')
  assert.equal(capabilities.model.id, 'google/nano-banana-3')
  assert.deepEqual(capabilities.endpoints, ENDPOINTS)
  assert.deepEqual([...capabilities.modes].sort(), ['image', 'logo', 'print', 'thumbnail'])
  assert.deepEqual(capabilities.model.resolutions, ['1K', '2K', '4K', '8K'])
  assert.ok(capabilities.model.aspectRatios.includes('auto') && capabilities.model.aspectRatios.length === 15)
  assert.deepEqual(capabilities.generation.results, ['image', 'transparent', 'vector'])
  assert.deepEqual(capabilities.generation.byMode.thumbnail.results, ['image', 'vector'])
  assert.equal(capabilities.generation.byMode.logo.defaultResult, 'transparent')
  assert.doesNotMatch(JSON.stringify(capabilities), RETIRED_NAMES)
  // Every tool the catalog names is one an agent can actually call.
  const { previewTool, layerStack, ...byTool } = capabilities.tools
  for (const entry of [...Object.values(byTool), layerStack, { tool: previewTool }]) {
    for (const name of [entry.tool, entry.previewTool].filter(Boolean)) assert.ok(names.includes(name), `Catalog names ${name}`)
  }
  for (const guide of Object.values(capabilities.workbench.guide)) assert.ok(guide.label && guide.does && guide.mcp)
  assert.ok(capabilities.uiOnly.depthAndLight && capabilities.mcpOnly.enqueue, 'Parity gaps are named')
  assert.deepEqual(Object.keys(capabilities.pricing.costSources).sort(), ['list-price-estimate', 'provider-reported', 'usage-list-price'])

  for (const [field, value] of Object.entries(RETIRED_OPTIONS)) {
    for (const name of ['generate', 'preview_generation', 'enqueue']) await refused(name, { prompt: 'Never sent', [field]: value }, /unknown field/)
    await refused('update_draft', { mode: 'image', patch: { [field]: value } }, /unknown field/)
  }
  for (const mode of ['video', 'chat', 'inpaint']) {
    await refused('get_draft', { mode }, /expected one of/)
    await refused('generate_draft', { mode }, /expected one of/)
    await refused('generate', { prompt: 'Never sent', mode }, /expected one of/)
    await refused('list_images', { mode }, /expected one of/)
  }
  for (const target of ['video', 'chat', 'inpaint', 'viewer']) await refused('navigate', { target }, /expected one of/)
  assert.equal(await studio.mock.count(), 0, 'Nothing above reached the provider')

  // The top bar offers exactly the four modes; everything else is one menu.
  const modes = page.getByRole('navigation', { name: 'Was möchtest du machen?' }).getByRole('button')
  assert.deepEqual(await modes.allTextContents(), ['Bild', 'Thumbnail', 'Logo', 'Print'])
  await button('Menü').click()
  assert.deepEqual(await studio.texts(page.getByRole('menuitem')), ['Mediathek', 'Projekte', 'Referenzen', 'Stile & Vorlagen', 'Aktivität', 'Einstellungen', 'Bild importieren'])
  await page.keyboard.press('Escape')
  await page.getByRole('menuitem').first().waitFor({ state: 'detached' })
  assert.equal(await page.getByText('Video', { exact: true }).count(), 0)

  const view = async () => (await call('get_status')).view
  // An agent's navigation shows in the window, and what a person opens is what the agent reads.
  for (const mode of ['thumbnail', 'logo', 'print', 'image']) {
    await call('navigate', { target: mode })
    await page.locator(`[data-studio-section="${mode}"][aria-current="page"]`).waitFor()
    assert.equal(await page.locator('[data-studio-section][aria-current="page"]').count(), 1)
    assert.equal((await call('get_draft', { mode })).mode, mode, `${mode} composer is mounted`)
  }
  for (const mode of ['logo', 'thumbnail', 'print', 'image']) {
    await page.locator(`[data-studio-section="${mode}"]`).click()
    await studio.eventually(view, value => value.section === mode && value.mode === mode, `Tab ${mode} reaches MCP`)
  }
  for (const section of SHEETS) {
    await call('navigate', { target: section })
    await studio.sheet(section).waitFor()
    assert.equal((await view()).section, section)
    // A sheet covers the whole window, top bar included; it is left with Escape, its button or the scrim.
    if (section === 'styles') await button(`${SECTION_LABELS[section]} schließen`).click({ position: { x: 20, y: 450 } })
    else if (section === 'projects') await studio.closeSheet(section)
    else await page.keyboard.press('Escape')
    await studio.sheet(section).waitFor({ state: 'hidden' })
    assert.equal((await view()).section, 'image')
    await studio.openFromMenu(section)
    assert.equal((await view()).section, section, `Menu entry ${section} reaches MCP`)
    await call('navigate', { target: 'image' })
    await studio.sheet(section).waitFor({ state: 'hidden' })
  }
  for (const [target, section] of [['collections', 'references'], ['presets', 'styles'], ['queue', 'activity']]) {
    await call('navigate', { target })
    await studio.sheet(section).waitFor()
    const flags = await view()
    assert.equal(flags.section, section)
    assert.deepEqual([flags.collectionsOpen, flags.presetsOpen, flags.queueOpen], [section === 'references', section === 'styles', section === 'activity'])
  }
  await call('navigate', { target: 'library' })
  await page.getByRole('main', { name: 'Mediathek', exact: true }).waitFor()
  assert.equal(await page.locator('[data-studio-section][aria-current="page"]').count(), 0, 'No mode tab is lit in the library')
  await button('Menü').click()
  await page.locator('[role="menuitem"][data-studio-section="library"][aria-current="page"]').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('menuitem').first().waitFor({ state: 'detached' })
  await call('navigate', { target: 'print' })
  await page.getByRole('button', { name: 'Gesamte Mediathek öffnen' }).or(page.getByTitle('Gesamte Mediathek öffnen')).first().click()
  await studio.eventually(view, value => value.section === 'library', 'The brand opens the library')
  await call('navigate', { target: 'image' })

  // The projects overview: one layout and one order, shared by both interfaces for the session.
  const first = await call('workspaces', { action: 'create', name: 'Zeta Kampagne' })
  const second = await call('workspaces', { action: 'create', name: 'Alpha Kampagne' })
  await call('navigate', { target: 'projects' })
  assert.deepEqual([(await view()).projectsLayout, (await view()).projectsSort], ['grid', 'created-desc'])
  const shownFolders = () => studio.sheet('projects').locator('section[aria-labelledby="folders-heading"] article h3').allTextContents()
  const listedFolders = async () => (await call('workspaces', { action: 'list' })).workspaces.map(folder => folder.name)
  assert.deepEqual(await shownFolders(), ['Alpha Kampagne', 'Zeta Kampagne'], 'Newest first')
  assert.deepEqual(await listedFolders(), await shownFolders())
  await call('navigate', { target: 'projects', projectsLayout: 'list', projectsSort: 'created-asc' })
  await button('Sortieren: Älteste zuerst').click()
  assert.equal(await button('Kompakt').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByRole('menuitemradio', { name: 'Älteste zuerst' }).getAttribute('aria-checked'), 'true')
  assert.deepEqual(await shownFolders(), ['Zeta Kampagne', 'Alpha Kampagne'])
  await button('Raster').click()
  await page.getByRole('menuitemradio', { name: 'Name A–Z' }).click()
  await button('Sortieren: Name A–Z').waitFor()
  assert.deepEqual([(await view()).projectsLayout, (await view()).projectsSort], ['grid', 'name-asc'])
  assert.deepEqual(await shownFolders(), ['Alpha Kampagne', 'Zeta Kampagne'])
  assert.deepEqual(await listedFolders(), await shownFolders())
  await call('navigate', { target: 'image' })
  await call('navigate', { target: 'projects' })
  await button('Sortieren: Name A–Z').waitFor()
  await refused('navigate', { target: 'image', projectsSort: 'name-asc' }, /only supported with target=projects/)
  await call('navigate', { target: 'projects', projectsSort: 'created-desc' })
  await call('navigate', { target: 'image' })
  for (const folder of [first, second]) await call('workspaces', { action: 'delete', id: folder.id })

  // The updater is one status for both interfaces; nothing is checked or downloaded here.
  assert.deepEqual(await call('app_updates', { action: 'status' }), await page.evaluate(() => window.api.getUpdateStatus()))
  assert.equal(await studio.mock.count(), 0)
}
