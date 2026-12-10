import { flushSync } from 'react-dom'
import { PRINT_FORMATS, PRINT_STYLES } from '../../../shared/print-prompt'
import { AVAILABLE_MODELS } from '../../../shared/image-models'
import { LOGO_STYLES } from '../../../shared/logo-prompt'
import { THUMBNAIL_STYLES, THUMBNAIL_FOLLOW_UPS } from '../../../shared/thumbnail-prompt'
import { REFERENCE_PROMPT_DESCRIPTION } from '../../../shared/reference-mentions'
import { useGalleryStore } from '../stores/gallery-store'
import { RESULTS } from '../components/input/composer'
import { getLiveDraft, mountedDraftModes, type DraftMode, type DraftPatch } from './live-drafts'
import { object, str, array, choice, integer, bool, type Schema } from './schema'
import type { RegisterTool } from './tools'

const model = AVAILABLE_MODELS[0]
const DRAFT_MODES = ['image', 'thumbnail', 'logo', 'print', 'canvas'] as const satisfies readonly DraftMode[]
const modeSchema = choice(DRAFT_MODES)
const referenceSchema = { ...str('Existing gallery image ID or image data URL. Import file/URL sources with import_media first. Entries become [Image 1], [Image 2], etc.; mention them inline where you describe their role.'), maxLength: 30000000 }
const patchFields: Record<keyof DraftPatch, Schema> = {
  prompt: str(`Replaces editor text. Recognized inline mentions become real UI chips at that text position. When collectionIds is omitted, exact unambiguous [@Collection name] markers automatically attach matching live collections, like human paste. Explicit collectionIds replaces that list; unknown or ambiguous names remain text. Image markers resolve only against attached references. ${REFERENCE_PROMPT_DESCRIPTION}`),
  aspectRatio: choice(model.aspectRatios), resolution: choice(model.resolutions), imageCount: integer(1, model.maxImagesPerRequest),
  thinkingLevel: choice(model.thinkingLevels),
  result: choice(RESULTS, 'What comes back, the one choice of the options drawer: image (flat picture), transparent (PNG on real transparency) or vector (layered SVG with editable text plus its flat preview). get_draft.capabilities.results lists what the editor offers.'),
  webSearch: bool, imageSearch: bool,
  videoUrl: str('Video the model watches as context: YouTube link, video URL or absolute local file path. Empty string clears it.'),
  pdfUrl: str('PDF the model reads as context: URL or absolute local file path. Empty string clears it.'),
  seed: integer(0, 2147483647), clearSeed: bool,
  thumbnailCompositing: { ...bool, description: 'Thumbnail Photoshop-Look switch. Persists in the shared thumbnailCompositing setting. Read systemPrompt to inspect the treatment.' },
  thumbnailStyle: choice(THUMBNAIL_STYLES.map(style => style.id)),
  thumbnailFollowUp: choice(THUMBNAIL_FOLLOW_UPS.map(item => item.id), 'layers splits every finished thumbnail into background, subject and lettering: a second, separately billed job per thumbnail. Persists in the shared thumbnailFollowUp setting.'),
  printFormat: choice(PRINT_FORMATS.map(format => format.id)), printStyle: choice(PRINT_STYLES.map(style => style.id)),
  printMetaPrompt: str('Custom Print design rules, persisted in the shared printPrompt setting.'),
  logoStyle: choice(LOGO_STYLES.map(style => style.id)),
  references: array(referenceSchema, 32),
  collectionIds: array(str('Collection ID to attach. Place its exact promptReference from collections list, e.g. [@Timo], inside patch.prompt at the relevant sentence; otherwise the editor appends the collection chip at the end.'), 32),
}
export const draftPatchSchema = object(patchFields)

export async function resolveDraftReference(source: string): Promise<string> {
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/.test(source)) return source
  const image = useGalleryStore.getState().images.find(image => image.id === source)
  if (!image || image.isLoading || image.error || !image.filePath) throw new Error(`Reference ${source.slice(0, 80)} must be a completed gallery image ID or image data URL. Import files/URLs first.`)
  const result = await window.api.readImage(image.filePath)
  if (!result.success || !result.base64DataUrl) throw new Error(result.error || 'Cannot read reference image')
  return result.base64DataUrl
}
export function rejectDraftFields(patch: DraftPatch, allowed: readonly (keyof DraftPatch)[]): void {
  for (const key of Object.keys(patch)) if (!allowed.includes(key as keyof DraftPatch)) throw new Error(`${key} is not available in this editor. Read get_draft for the active mode and supported options.`)
}
export function registerDraftTools(add: RegisterTool): void {
  add<{ mode?: DraftMode }>('get_draft', 'Read the real mounted app editors: current prompt, result and model options, references, video/PDF context, the active style (activePreset), selected project and the composed mode rules. Omit mode to inspect all mounted drafts. Navigate to an area before editing its draft. No generation or charge.', object({ mode: modeSchema }), args => args.mode ? getLiveDraft(args.mode).read() : { drafts: mountedDraftModes().map(mode => getLiveDraft(mode).read()) }, true)
  add<{ mode: DraftMode; patch: DraftPatch }>('update_draft', 'Update the actual visible prompt editor. Only specified fields change; references/collectionIds replace their lists (empty clears). Prompt is plain text, never HTML. References must be completed gallery images or image data URLs. An editor rejects fields it does not offer and names the ones it takes. The active style is changed with presets action=select. Does not generate or charge; then call generate_draft to submit exactly as the UI button does.', object({ mode: modeSchema, patch: draftPatchSchema }, ['mode', 'patch']), async args => {
    await getLiveDraft(args.mode).update(args.patch)
    // Drain React updates before replying, so the next tool observes this edit.
    flushSync(() => {})
    return getLiveDraft(args.mode).read()
  })
  add<{ mode: DraftMode }>('generate_draft', 'PAID: submit the current live app draft using the exact UI Generate action, including references, presets, thumbnail/print meta prompts, the thumbnail follow-up and open canvas context. Returns new gallery job IDs immediately after local preparation; poll get_status. Configure with update_draft first; get_draft shows the estimated list price.', object({ mode: modeSchema }, ['mode']), async args => {
    const result = await getLiveDraft(args.mode).submit()
    const jobIds = typeof result === 'string' ? [result] : Array.isArray(result) && result.every(id => typeof id === 'string') ? result as string[] : []
    if (!jobIds.length) throw new Error('Draft was not submitted. Supply a non-empty prompt and provider key; canvas also needs a non-empty sketch. Read get_draft and correct the missing input.')
    return { jobIds, mode: args.mode, status: 'submitted' }
  })
  add<{ mode: DraftMode; referenceId: string }>('read_draft_reference', 'View an attached draft image as native MCP image content. Read get_draft for reference IDs; for collections use collection tools. No paid request.', object({ mode: modeSchema, referenceId: str() }, ['mode', 'referenceId']), async args => {
    const source = await getLiveDraft(args.mode).readReference(args.referenceId)
    const match = source && /^data:([^;]+);base64,(.+)$/s.exec(source)
    if (!match) throw new Error('Draft reference not found; read get_draft for current reference IDs')
    return { content: [{ type: 'image', mimeType: match[1], data: match[2] }] }
  }, true)
}
