import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const MODES = ['image', 'thumbnail', 'logo', 'print']

/** Working folders: a cross-mode place for pictures, opened, left and deleted from both interfaces. */
export async function runFoldersChecks(studio) {
  const { page, call, refused, button } = studio
  const wall = () => page.locator('[data-media-id]').evaluateAll(cards => cards.map(item => item.getAttribute('data-media-id')).sort())
  const listed = async args => (await call('list_images', { limit: 200, ...args })).images.map(image => image.id).sort()
  const card = id => page.locator(`[data-media-id="${id}"]`)
  const status = () => call('get_status')
  await studio.freshComposer('image')

  // One picture of every mode in one folder, plus a logo that starts on transparency.
  const folder = await call('workspaces', { action: 'create', name: 'Sommerkampagne' })
  const other = await call('workspaces', { action: 'create', name: 'Produktfotos' })
  const ids = []
  for (const mode of MODES) {
    const { jobIds } = await call('generate', { mode, prompt: `Ordnerinhalt ${mode}`, workspaceId: folder.id, ...(mode === 'thumbnail' ? { projectId: '', metaPromptId: '', thumbnailFollowUp: 'none' } : { resolution: '1K' }), presetId: '' })
    ids.push(...jobIds)
  }
  const [picture, thumbnail, logo, design] = await studio.finished(ids)
  assert.deepEqual([logo.isLogo, logo.hasAlpha, logo.aspectRatio, design.isPrint, thumbnail.thumbnailStyle, thumbnail.projectId], [true, true, '1:1', true, 'auto', undefined])
  const inFolder = [...ids].sort()
  assert.deepEqual(await listed({ workspaceId: folder.id }), inFolder, 'A folder alone lists every mode')
  assert.deepEqual(await listed({ workspaceId: folder.id, mode: 'logo' }), [logo.id], 'A mode narrows the folder')

  // Opening the folder from another mode, with a search still set, shows all of it.
  await call('navigate', { target: 'thumbnail' })
  await call('gallery_filters', { query: 'findet nichts' })
  await call('workspaces', { action: 'select', id: folder.id })
  await button('Sommerkampagne verlassen').waitFor()
  await studio.eventually(wall, value => value.length === 4, 'The folder shows every mode')
  assert.deepEqual(await wall(), inFolder)
  assert.deepEqual([(await status()).activeWorkspaceId, (await status()).view.section, (await call('gallery_filters')).query], [folder.id, 'image', ''])
  await button('Sommerkampagne verlassen').click()
  assert.equal((await status()).activeWorkspaceId, null)
  await call('navigate', { target: 'projects' })
  await button('Sommerkampagne öffnen', studio.sheet('projects')).click()
  await studio.eventually(status, value => value.activeWorkspaceId === folder.id && value.view.section === 'image', 'Opening a folder card selects it for MCP')
  assert.deepEqual(await wall(), inFolder)

  // New pictures are filed in the open folder, whichever interface makes them.
  await call('update_draft', { mode: 'image', patch: { prompt: 'Im offenen Ordner', resolution: '1K', aspectRatio: '1:1', imageCount: 1, result: 'image', references: [], collectionIds: [] } })
  const [filedByHand] = await studio.added(() => button('Generieren').click())
  const [filedByAgent] = (await call('generate', { prompt: 'Auch im offenen Ordner', resolution: '1K', presetId: '' })).jobIds
  const [unfiled] = (await call('generate', { prompt: 'Ausdrücklich ohne Ordner', resolution: '1K', workspaceId: '', presetId: '' })).jobIds
  const filed = await studio.finished([filedByHand, filedByAgent, unfiled])
  assert.deepEqual(filed.map(image => image.workspaceId), [folder.id, folder.id, undefined])
  await studio.eventually(wall, value => value.length === 6, 'The folder shows what was filed into it')
  assert.equal(await card(unfiled).count(), 0)
  await refused('generate', { prompt: 'Never sent', workspaceId: 'gibt-es-nicht' }, /Workspace not found/)

  // The mode overviews and the library stay independent of folders.
  for (const mode of MODES) {
    await page.locator(`[data-studio-section="${mode}"]`).click()
    assert.equal((await status()).activeWorkspaceId, null, 'A mode tab opens its overview')
    const expected = await listed({ mode })
    await studio.eventually(wall, value => value.length === expected.length, `The ${mode} overview is scoped to its mode`)
    assert.deepEqual(await wall(), expected)
  }
  await call('workspaces', { action: 'select', id: folder.id })
  await page.getByTitle('Gesamte Mediathek öffnen').click()
  await studio.eventually(status, value => value.view.section === 'library' && value.activeWorkspaceId === null, 'The brand opens the whole library')
  assert.deepEqual(await wall(), await listed({ mode: 'all' }))

  // Moving a picture from its card.
  await call('navigate', { target: 'image' })
  await card(unfiled).hover()
  await button('Weitere Aktionen', card(unfiled)).click()
  await page.getByRole('menuitem', { name: 'In Ordner verschieben' }).click()
  assert.equal(await page.getByRole('menuitemradio', { name: 'Kein Ordner' }).getAttribute('aria-checked'), 'true')
  await page.getByRole('menuitemradio', { name: 'Produktfotos' }).click()
  await studio.eventually(() => studio.image(unfiled), image => image.workspaceId === other.id, 'The card menu moves a picture')
  await call('update_image', { id: unfiled, workspaceId: '' })
  assert.equal((await studio.image(unfiled)).workspaceId, undefined)

  // Renaming and deleting on the Projekte sheet; the pictures stay.
  const project = await call('projects', { action: 'create', title: 'Bleibt bestehen' })
  await call('update_image', { id: thumbnail.id, projectId: project.id })
  await call('navigate', { target: 'projects' })
  const sheet = studio.sheet('projects')
  await studio.clickOnHover(button('Sommerkampagne umbenennen', sheet))
  const editor = page.getByRole('dialog', { name: 'Arbeitsordner bearbeiten' })
  await editor.getByRole('textbox', { name: 'Name' }).fill('Sommerkampagne 2027')
  await button('Speichern', editor).click()
  await editor.waitFor({ state: 'hidden' })
  assert.equal((await call('workspaces', { action: 'list' })).workspaces.find(item => item.id === folder.id).name, 'Sommerkampagne 2027')
  await call('workspaces', { action: 'rename', id: other.id, name: 'Produktfotos Herbst' })
  await button('Produktfotos Herbst öffnen', sheet).waitFor()
  await sheet.getByText('6 Bilder', { exact: true }).waitFor()
  await studio.clickOnHover(button('Sommerkampagne 2027 entfernen', sheet))
  const confirm = page.getByRole('alertdialog', { name: 'Entfernen bestätigen' })
  await confirm.getByText('Die Bilder bleiben in deiner Mediathek.').waitFor()
  await page.keyboard.press('Escape')
  await confirm.waitFor({ state: 'hidden' })
  assert.equal(await sheet.isVisible(), true, 'Escape closes the question, not the sheet')
  assert.ok((await call('workspaces', { action: 'list' })).workspaces.some(item => item.id === folder.id))
  await studio.clickOnHover(button('Sommerkampagne 2027 entfernen', sheet))
  await button('Entfernen', confirm).click()
  await confirm.waitFor({ state: 'hidden' })
  assert.ok(!(await call('workspaces', { action: 'list' })).workspaces.some(item => item.id === folder.id))
  for (const id of [...ids, filedByHand, filedByAgent]) {
    const kept = await studio.image(id)
    assert.deepEqual([kept.workspaceId, kept.status], [undefined, 'completed'], 'The pictures of a deleted folder stay')
  }
  assert.equal((await studio.image(thumbnail.id)).projectId, project.id, 'The independent project assignment survives')
  assert.ok((await studio.raw('read_image', { id: picture.id })).content.some(item => item.type === 'image'), 'and so do the files')
  await call('workspaces', { action: 'delete', id: other.id })
  await button('Produktfotos Herbst öffnen', sheet).waitFor({ state: 'detached' })
  await call('projects', { action: 'delete', id: project.id })
  // What was submitted stays on record in generationOptions; the assignment itself is gone from disk.
  const gone = [folder.id, other.id, project.id]
  const history = await studio.eventually(async () => JSON.parse(await readFile(join(studio.profile.history, 'gallery.json'), 'utf8')), entries => !entries.some(entry => gone.includes(entry.workspaceId) || gone.includes(entry.projectId)), 'Deleted groups leave the saved gallery')
  assert.ok(history.some(entry => entry.id === picture.id))
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'hidden' })
  await call('navigate', { target: 'image' })
}
