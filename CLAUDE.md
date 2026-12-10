# CLAUDE.md

## Mandatory: app UI and MCP have 100% feature parity

Read and follow `AGENTS.md`. The app UI and local AI/MCP connection are equal interfaces to the same application. Every feature addition, change, bug fix and deprecation must update **both** interfaces together. A UI-only or MCP-only feature is incomplete.

Use shared domain actions, hooks, model registries, prompt composers and persistence; do not fork business logic for agents. All operations must act on the live app state and be visible immediately in both interfaces. Keep tool discovery, schemas, agent-readable descriptions, defaults, validation, results and errors synchronized with the UI. This includes every mode, projects/folders, settings, API-key access, model capabilities, custom meta-prompts, costs, asynchronous jobs and timing, media import from files/URLs, image/video retrieval, previews and export. Return usable media paths/links, MIME types and MCP image/resource content where supported by the client.

Verify affected functionality through both interfaces before declaring it complete. Expose paid/destructive side effects and distinguish estimated costs/durations from observed values. Keep credentials out of ordinary discovery/status; explicit key access is a separate tool. Any discovered parity gap must be named and resolved, never hidden behind a claim of full support. See `AGENTS.md` for the full parity contract.

## IMPORTANT: Keep README.md and CLAUDE.md up to date with ANY changes.
When features are added/changed, update README.md (features list, usage table, architecture).
Verify the integrated UI with `npm run test:automation:app` (real Electron, disposable profile, mocked providers; `scripts/ui-harness.mjs` replaces the fal client in the main process and blocks every other outgoing request). `IMAGESTUDIO_TEST_ONLY=editor,vector` runs single groups (`discovery`, `creation`, `vector`, `editor`, `thumbnail`, `print`, `folders`). Set `IMAGESTUDIO_TEST_SCREENSHOT` to an absolute PNG path to capture its settings view; `IMAGESTUDIO_TEST_SHOTS=<directory>` makes `npm run test:ui:surfaces` save a picture of every surface. Old `docs/` screenshots predate the redesign; do not present them as current.
When architecture changes, update the tree below.

## Build & Run
```bash
npm run dev                # Dev with hot reload
npm run build              # Production build
npm run build:mac          # Package for macOS (.dmg)
npm run build:win          # Package for Windows (.exe)
npx tsc --noEmit -p tsconfig.web.json
npx tsc --noEmit -p tsconfig.node.json
npm run test:automation      # Registry, jobs, provider layer, renderer lifecycle, transport
npm run test:automation:app  # Real Electron/MCP parity smoke, no paid requests
```

## Architecture
- `src/shared/` — code used by **both** main and renderer
  - `image-models.ts` — the Nano Banana 3 registry: endpoints, aspect ratios, resolutions, formats, backgrounds, thinking levels, limits and **token prices**, plus `resolveAspectRatio`/`aspectRatioForSource`/`resolveResolution`/`resolutionTierOf`/`estimateImageCost`/`formatCost`/`getModelName`
  - `image-jobs.ts` — every provider request as one validated job (`generate`, `vector`, `upscale`, `cutout`, `layers`, `map`): `normalizeJob`, `buildJobInput` (exact endpoint + payload), `estimateJobCost`, `jobOutputCount`, and the IPC result types
  - `thumbnail-prompt.ts` — the YouTube thumbnail system prompt (base rules, style blocks, face-fidelity, exact-copy, separable and vector blocks), follow-up options and the layer plan used to split a thumbnail
  - `print-prompt.ts` — canonical Print formats, styles, `preparePrintFormat`, design prompt and effective ppi calculation
  - `logo-prompt.ts` — the logo system prompt (base rules, style blocks, transparency, vector and reference blocks)
  - `version.ts` — semver comparison for the updater
- `src/main/` — Electron main process (IPC, API, files)
  - `services/fal-image.ts` — `runImageJob`: uploads what a job needs, queues it on fal.ai, reads the outputs of each endpoint and the request's token usage and list price
  - `services/image-processing-files.ts` — Sharp native inspection (no extra pixel cap), streamed storage of provider files under their real format, separate display previews, SVG storage, native PNG/JPEG/WebP export
  - `ipc/image-generation.ts` — the single `image:generate` handler for all jobs with progress and cancellation; results are saved to disk in the main process and returned as paths
  - `automation/` — opt-in loopback MCP server using the official SDK, authenticated HTTP fallback, persisted connection settings, setup prompt, trusted live-renderer bridge and media import/read/export
  - `services/png-metadata.ts` — PNG metadata embedding shared by dialog export and automation export
- `src/preload/` — Typed context bridge (`window.api`)
- `src/renderer/src/` — React UI
  - `hooks/useImageGeneration.ts` — the one request lifecycle for UI and MCP: `generate` (composer requests), `runImageTool` (tools on an existing image), `cancelImageJob`; placeholders, reference retention, follow-ups, cost provenance
  - `lib/image-tools.ts` — `prepareImageTool`: read-only preparation of upscale/cutout/layers/map against the measured original; nothing is uploaded or billed until `runImageTool`
  - `lib/image-editing.ts` — `prepareImageEdit`: instruction edits with optional mask or drawn marks, zoom out, aspect-ratio change and blend; `maskEdit` (remove or replace under a mask) and `objectEdit` (change one named object) compose the instruction and title the editor and MCP both send
  - `lib/layer-compose.ts`, `stores/layer-stack-store.ts` — arrangement of decomposed layers (move, scale, hide, restack) and the local, free composite
  - `lib/vector-text.ts` — reads and edits the live text of a layered SVG locally; `prepareVectorize` rebuilds a flat image as SVG
  - `lib/depth-maps.ts` — decodes Nano Banana 3 depth and normal maps for the WebGL depth stage
  - `lib/derived-images.ts` — files locally rendered results next to their source
  - `lib/markers.ts` — numbered markers for pinned changes, `pinEdit` builds the marked copy and its instruction for the editor and MCP; `lib/tilt.ts` — pointer tilt for cards and the editor frame
  - `lib/workbench.ts` — workbench tool list and image-family helpers
  - `components/workbench/` — the editor that opens when a picture is clicked: `Workbench.tsx` (frame, tool rail, version strip, backdrop), `tools-direct.tsx` (prompt field, click-to-pin changes, erase brush, object selection with hotspots), `tools.tsx` (cutout, depth, text, size, upscale), `ImageDetails.tsx`, `DepthStage`, `BrushLayer`. Tools render into the editor through the slots in `parts.tsx` (`Panel`, `OnPicture`, `OnStage`, `Dock`).
  - `automation/` — validated agent tool catalog over the live stores and shared hooks, live editor draft bridge and app-level queue runner
  - `lib/media-actions.ts` — gallery import used by both the Import UI and MCP, retaining originals
  - `lib/canvas-automation.ts`, `lib/canvas-generation.ts` — actual canvas renderer operations and shared canvas request preparation
  - `components/shared/AutomationSection.tsx`, `MediaImport.tsx` — local connection controls and media URL/path import
  - `App.tsx`, `components/layout/TopBar.tsx`, `MainContent.tsx` — one floating bar (mode tabs, search with its filters, one menu), the wall of pictures and the prompt. There is no sidebar. Support sections (references, styles, projects, activity, settings) open as a sheet over the wall. `StudioSection` includes image/thumbnail/logo/print, library, references, styles, projects, activity and settings; `AppMode` retains the last creation mode. Mode tabs and menu entries expose `data-studio-section` and `aria-current="page"` for parity checks; editor tools expose `data-workbench-tool`.
  - `app.css` — the design system: glass on darkness, white as the only accent, colour only from the liquid field and the pictures. Primitives: `.surface`, the control family (`.chip`, `.btn-quiet`, `.btn-primary`, `.send-btn`, `.round-btn`, `.icon-btn`, `.option`, `.panel-row`), `.field`, `.liquid-tabs`/`.seg`, `.popover`, `.token`, `.notice`. `.on-picture` gives a round control or chip that lies on a picture its own dark glass. Build new UI from these instead of one-off utility strings. The primitives are unlayered and win over Tailwind utilities; override one with the `!` modifier.
  - `stores/` — Zustand: gallery, collections, settings, workspace, crop, presets, queue, canvas, gallery-filter, layer-stack, thumbnail-projects, thumbnail-meta-prompts and ui-recents, backed by local histories.
  - `hooks/` — useImageGeneration, useMentionEditor (contenteditable prompt and real inline reference chips), useImageRefs and useJustifiedLayout.
  - `types/api.ts` — re-exports of the registry, mode rules and shared reference types.
  - `components/input/` — the prompt: `PromptBar`, `AttachMenu` (the one plus for pictures, collections, sketch, video/PDF context), `ControlsRow` (format, resolution, count, send) and the options drawer that opens inside the prompt card (`TunePanel`): result (image / transparent / vector), care, look-up, seed, plus the mode's own settings. No file-format, preset or tool controls; the active style shows as a removable token under the prompt. `composer.ts` is the table both the controls and MCP read: `MODE_FIELDS` (which results a mode offers and its default), `resultRequest` (the `output`/`background` behind a result) and `draftFieldsFor`.
  - `components/gallery/` — the justified wall and its cards. Layers and maps (`isBuildingBlock`) are not listed; they live in the workbench of their source.
  - `components/workspace/ProjectsPage.tsx` — working folders and thumbnail video projects in one management page, preserving their independent store axes.
  - `components/shared/` — `ShaderCanvas`/`runShader` with `FluidField` (the liquid colour behind glass, `Aura`), `BlobField` (drops drawn to the pointer) and `FormingField` (the picture that is not there yet: every loading card, thumbnail and the editor stage is a window onto one shared sheet of the liquid colour behind frosted glass, so any number of them need a single WebGL context), `LiquidTabs` (the merging tab marker), `sheet.tsx` (what every support page and small dialog is built from: `SheetPage`, `SheetSection`, `EmptyLine`, `Modal`, `ModalActions`, `Switch`/`SwitchButton`, `Toggle`), ExportPopover, CropModal, ImageCompare, MediaImport (dialog), settings, update controls and local AI connection.
  - `components/thumbnail/`, `components/logo/`, `components/print/` — mode-specific controls/prompt rules, thumbnail meta-prompts, preview surfaces and exact thumbnail export.
  - `components/collections/`, `components/presets/` — full-page reference collections and saved prompt styles, with embedded variants of their dialogs.
  - `components/queue/QueuePanel.tsx` — activity across gallery jobs plus the sequential image queue; queue pause affects subsequent queue work.
  - `lib/studio-actions.ts` — `prepareImageVariant` shared by UI and MCP navigation; stages the source as reference with its format and alpha intent without generating. PromptBar hydrates references into real chips, reports loading/errors and offers retry.
  - `lib/organization-actions.ts` — shared folder/project deletion detaches retained media before removing the organization entry.
  - `lib/gallery-costs.ts` — retained-gallery and local-calendar-day confirmed/unconfirmed spend shared by Activity and MCP status.
  - `lib/image-utils.ts` — compressImage, collectionImagesAsBase64, renderYouTubeThumbnail (exact 1920×1080 cover-crop)
  - `lib/anti-detection.ts` — `prepareForStorage()` / `scrubGeneratedImage()` / `reencodePreservingAlpha()` / `neutralImageName()`, see **Anti-Detection** below
  - `lib/reference-packing.ts` — fits reference images into the 14-image limit by merging the biggest groups into numbered collages
  - `lib/date-utils.ts`, `lib/debounce.ts`, `lib/logger.ts` — shared formatting, store persistence debounce, structured logger

## The model
One model does everything: **Nano Banana 3** (`google/nano-banana-3`, Google, on fal.ai). There is one credential, `falApiKey`. No other image model and no video generation exist in the app; `normalizeModelId` maps every stored id to Nano Banana 3, while `getModelName` keeps the historical name of what produced older media.

`src/shared/image-models.ts` mirrors the live schemas at `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=google/nano-banana-3[/…]` (checked 2026-12-10). Never add an option an endpoint lacks.

| Job (`image-jobs.ts`) | Endpoint | What it returns |
|---|---|---|
| `generate` without inputs | `google/nano-banana-3` | `images[]` |
| `generate` with references, mask, video or PDF | `google/nano-banana-3/edit` | `images[]` |
| `vector` | `…/svg-layering` | `svg` (editable, live text) + `preview_image` |
| `upscale` | `…/upsample` | `images[]`, 2K / 4K / 8K |
| `cutout` | `…/segment` | one RGBA PNG per object |
| `layers` | `…/layer-decomposition` | `layers[]`: the repainted background and N RGBA foreground layers. The schema says background first; real responses (2026-12-10) put it last, so the IPC handler moves the one opaque layer to index 0 |
| `map` | `…/dense-perception` | `image`: `metric_depth`, `surface_normals` or `instance_segmentation` |

`video-to-image` is not called: `/edit` takes the same `video_url` (YouTube link, video URL or a local file up to 15 MB) and `pdf_url`.

Shared options: `aspect_ratio` (`auto` + 14 presets up to 8:1 / 1:8; no custom ratio and no pixel size — a requested ratio maps to the nearest preset), `resolution` 1K–8K (tiers are pixel area; 8K at 16:9 is 10880 × 6120 and about 100 MB as PNG), `output_format` png/jpeg/webp, `background` auto/transparent/opaque (transparent requires PNG and is a true RGBA file), `thinking_level` minimal/medium/high, `seed`, `system_prompt`, `enable_web_search`, `enable_image_search`, `safety_tolerance`. 14 reference images, 4 images per request (the app sends one request per image so each has its own progress, cost and cancellation). There is **no** negative prompt, quality tier, compression or input-fidelity field.

Tool specifics: `upscale` only goes up, and 8K needs a source of at least 2K. `layers` takes 3–6 layers, either counted or described (background first; unnamed items stay in the background), defaults to `high` thinking and 2K. `cutout` takes up to 10 objects, `placement` original/centered and an optional marked copy of the image. `map` needs a `target` for `instance_segmentation`. Tools send the source's matching preset ratio, or `auto` when none is close, so the model does not re-frame it. A mask is a binary PNG in the pixel size of the first reference (white may change); mask edits run at 2K at most.

Depth maps are colour-coded, not grayscale: near to far along black → red → yellow → green → cyan → blue → magenta → white, with metres = 10 · ((1 − w)^−½ − 1). `lib/depth-maps.ts` decodes them; never average or smooth-resample the raw map.

Prompting follows Google's guide (checked 2026-12-10, https://cloud.google.com/blog/products/ai-machine-learning/ultimate-prompting-guide-for-nano-banana): quote every text string with its role, name typefaces, give colours as HEX, end edits with a keep clause, change one thing per turn, branch from a sharp master and upscale last.

### The editor
Clicking a picture opens the editor (`components/workbench/`); there is no separate viewer. The rail holds the tools; the strip at the bottom is the image's family — the original and every result derived from it (`parentImageId`). `GalleryImage.derivation` records what a result is (`upscale`, `cutout`, `layer`, `map`, `vector`, `composite`) and `setId` groups the files of one request.

- **the field under the picture** — describe a change; the result replaces the picture and joins the versions.
- **Ändern** (`edit`) — click anywhere on the picture and write what should change there; several pins go out as one request with a numbered marker copy (`lib/markers.ts`).
- **Auswählen** (`layers`) — objects of a layer set as hotspots: drag, scale, recolour (hue), hide, restack, or change one by description; „Als Bild sichern“ composites locally for free, „Verschmelzen“ additionally sends the composite through an edit. Without a set, it offers to detect objects.
- **Entfernen** (`erase`) — paint a mask; remove or replace what is under it.
- **Freistellen**, **Tiefe & Licht** (`DepthStage`, WebGL2, all local once the maps exist), **Text** (edit the live text of an SVG locally, or rebuild a flat image as SVG), **Größe ändern**, **Schärfer**, **Details**.

A request that returns a new picture takes the stage while it forms (`FormingField`) and arrives with a reveal sweep.

Paid actions show their estimate on the button. Locally rendered results cost nothing and are stored with `cost: 0`.

MCP reaches the same builders: `image_edit` takes an `instruction`, `pins` (`[{ x, y, note }]`, fractions), a `maskImage` with optional `replacement`, an `object` to change, or `operation: blend`; `image_layers` and `layer_stack` (x, y, scale, hue, visible) are the object selection. `generate`, `enqueue` and the live draft take one `result` (`image` | `transparent` | `vector`) instead of an output, background or file format. `get_capabilities.workbench.guide` maps every editor tool to its MCP call; `uiOnly` and `mcpOnly` name what one interface lacks (the depth and light look is WebGL-only; adding to the queue has no control in the app).

Multi-file jobs create one gallery entry per expected file; fewer returned files drop the surplus entries, more add entries. Results are saved by the main process exactly as the provider returned them.

### The prompt editor
PromptBar uses `useMentionEditor` for its contenteditable, inline chips, @ popup and `getPromptText()`.
- Text lives in the DOM; the hook mirrors each input into `promptText` for reactive state such as the Generate button. Do not derive render state by calling `getPromptText()`.
- Use shared `setDraftContent()` when restoring prompts/references or applying MCP drafts. It inserts actual image/collection chips at the specified marker positions and synchronizes text.
- Repeated collection mentions share a single reference and upload once; removing the last chip removes its reference. `buildAttachments()` also deduplicates collection IDs.
- Pending reuse/variant hydration reports loading and failure through visible UI and `get_draft.referenceLoadStatus`. Failed reference loading must not silently submit a generation without its source.

### References and @-mentions
fal.ai takes a flat `image_urls` array plus one prompt string — there is no way to interleave labels
between images. `buildReferencePreamble()` (`shared/image-jobs.ts`) therefore numbers every reference in
the prompt, in the exact order the URLs are sent, which is what makes `[Image 1]` and `[@Collection]`
mentions resolvable. `src/shared/reference-mentions.ts` defines the exact UI/MCP markers, collection labels
and agent guidance. MCP callers must both attach media and mention it inline at the relevant prompt
position. Return exact `promptReference` values from collection discovery and live drafts;
`preview_generation.referenceMentions` reports whether each attached reference is mentioned. Individual
image numbering follows the explicit reference list and is unaffected by collections. This applies equally
to imported files/URLs and earlier generated images.
When references exceed the limit of 14, `packReferencesForModel()` merges the largest groups into numbered
collages until they fit — nothing is dropped. Single-image slots are passed through untouched. A request
with a mask cannot be packed, because the mask belongs to the pixels of the first reference.

### Cost tracking
fal.ai bills Nano Banana 3 by token and returns `usage` with every result, including `usage.cost`: the
list price of that request computed from its real token counts, before account-specific pricing. There are
three provenances (`GalleryImage.costSource`):

- `list-price-estimate` — before the result: `estimateJobCost()` from the registry rates. Image output
  tokens are documented (1,120 / 1,680 / 3,780 / 11,340 at 1K–8K); thinking, reference and SVG text tokens
  are assumptions stated in `NB3_PRICING.note`, set to what real requests reported on 2026-12-10 (`high`
  thinking alone is 7,000–8,000 text tokens). Never present this as a charge.
- `usage-list-price` — after the result: `usage.cost`, split evenly across the files of the request. A list
  price, still not the bill.
- `provider-reported` — the billed amount from Billing Events.

`src/main/services/fal-billing.ts` reads the official `GET https://api.fal.ai/v1/models/billing-events` endpoint, matching `falRequestId`. This endpoint requires an Admin API key. Settings optionally stores a separate `falBillingApiKey`; otherwise it tries the existing `falApiKey`. Neither secret belongs in ordinary discovery/status. Explicit MCP credential retrieval remains separate.

`lib/billing-sync.ts` is shared by Activity and MCP `refresh_costs`. It reconciles unconfirmed completed jobs after startup/completion/key changes with a debounce, and supports manual retries. Missing events, legacy records without provider IDs, and denied/unavailable API access remain explicitly unconfirmed. The original estimate is retained as `estimatedCost`. A request total is counted once across its media (layers and cutouts share one request).

`getGalleryCosts()` supplies Activity/MCP with confirmed and unconfirmed subtotals, combined retained-gallery totals, local-day totals and missing-cost counts. These are not account balances or a complete invoice: deleted media are excluded.

Prices come from `https://fal.ai/models/google/nano-banana-3`; re-check them when touching the registry.

### Uploads
The endpoints only accept URLs. `runImageJob` uploads local files straight from disk (`fal.storage.upload`,
cached by path and file state) and data URLs by content hash (`image-upload.ts`), so a source used by
several jobs is transferred once. Both caches are cleared when the API key changes. References reach the
provider as the original file; pixels are only decoded in the renderer when surplus references must be
merged into collages.

### Thumbnail Mode
An `AppMode` targeting a 16:9 thumbnail export at exactly 1920 × 1080. Requests are locked to 16:9 / 2K,
which is larger than the export, so `renderYouTubeThumbnail()` only ever centre-crops and scales down, then
steps JPEG quality down until under YouTube's 2 MB limit. It reuses `PromptBar` via the `thumbnailMode`
prop — references, @-mentions, drag & drop and collections stay identical.

`buildThumbnailSystemPrompt()` assembles base rules + optional style block (`auto` adds none — the default; otherwise `clean` | `balanced` | `bold`) + compositing block + exact-copy block + (`vector` or `separable` block) + optional face-fidelity block
+ video context + an optional **custom meta prompt** as the last block, so it sits directly above the
user's prompt and explicitly wins over the built-in rules. Custom meta prompts are user-saved rule
blocks (e.g. one per channel format), managed via `MetaPromptSelector` and stored
in `thumbnail-meta-prompts-store.ts`. The block is delivered as `system_prompt`.

Three ways to get text that stays editable, all optional:
- **Danach in Ebenen trennen** (`thumbnailFollowUp: 'layers'`, a saved setting, default off): every finished thumbnail is split into background, subject and lettering (`THUMBNAIL_LAYER_PLAN`) by a second, separately billed job, and the prompt gains the `separable` block so the planes come apart cleanly. The composer shows that cost next to the normal estimate.
- **Ausgabe: Vektor** — a layered SVG whose quoted strings are live text.
- Splitting or vectorising any existing thumbnail later in the workbench.

A project's `videoUrl` is sent as `video_url`, so the model watches the video as context.

Projects (`thumbnail-projects-store.ts`, persisted as `thumbnail-projects`) are a second axis next to workspaces and only filter
inside thumbnail mode. `GalleryImage` carries `projectId`, `thumbnailStyle` and `faceFidelity`.

### Logo Mode
An `AppMode` that defaults to a transparent PNG (`background: 'transparent'`, `output_format: 'png'`) and
also offers the layered SVG output — a real vector logo. It reuses `PromptBar` via the `logoMode` prop.
`buildLogoSystemPrompt()` assembles base rules + optional style block (`auto` adds none — the default;
otherwise `minimal` | `wordmark` | `emblem` | `mascot`) + exact-copy block + the vector block or the
transparency block + a reference block when references are attached. It keeps the workspace axis (no
separate project store). `GalleryImage` carries `isLogo`, `logoStyle` and **`hasAlpha`**. `hasAlpha` is set
from the measured file, routes the image around the JPEG scrub, and drives the `.alpha-checker` backdrop.

### Anti-Detection
Flat images from the composer and from workbench edits run through `prepareForStorage()` when the
`antiDetection` setting is on (default true). The main process saves the provider file first; the hook then
replaces it with the processed one, so gallery, export, clipboard and drag & drop all hand out the same
file. It does **not** run on tool results (upscale, cutout, layers, maps), vector results, Print artwork or
images above 20 MP; those keep the provider's bytes.

The pipeline is JPEG 95 → squeeze X to 99 % → squeeze Y to 99 % → scale back → JPEG 95. The JPEG
round has to be decoded again in between, otherwise the quantisation never reaches the pixels the
resample works on. Transparent images take `reencodePreservingAlpha()` instead: a single canvas re-encode
to PNG that keeps every pixel. A failed scrub falls back to the untouched file — never lose a generation
over post-processing.

Consequences: opaque files processed by the scrub are `.jpg`; other results may be PNG or WebP. Never
hardcode the extension — take it from the stored `filePath`. Export names come from `neutralImageName()`
while the setting is on. The setting lives in both `src/main/ipc/index.ts` (DEFAULTS, VALID_SETTINGS_KEYS,
loadSettings) and `types/settings.ts` + `settings-store.ts`.

## Retired features and route parity

Video generation, every image model other than Nano Banana 3 (GPT Image, earlier Nano Banana, Topaz, BRIA), Chat and Inpaint are removed from UI, hooks, MCP tools and draft modes. Do not reintroduce their tool names, options or navigation targets. Removing a feature is not permission to delete user data: existing files stay on disk (videos in `{userData}/ImageStudio/videos/`), video entries in the gallery history are not shown but are written back unchanged on every save, historical model ids and source metadata (`chatId`, `chatMessageId`, `inpaintSourceId`) stay readable, and saved settings are mapped onto what Nano Banana 3 offers.

MCP `navigate` supports all sections plus workbench (with an optional tool), crop, canvas, compare, reuse and `create_variant`. `collections`, `presets` and `queue` are aliases for references, styles and activity. A variant uses the same `prepareImageVariant()` as UI, requires a completed image and only prepares a draft.

A successful build alone is insufficient; the real-app smoke test with mocked providers verifies route highlighting, UI-to-MCP state and rejected retired tools.

## Critical Rules
- Tailwind CSS v4: `@theme {}` in app.css — NEVER add `* {}` resets outside @layer
- Colors: surface-0..4, border-dim/base/bright, text-primary/secondary/muted, accent-main/dim/bright, accent-ink; no hardcoded hex in components
- IPC: `ipcRenderer.invoke()` / `ipcMain.handle()` via preload
- Persistence: `window.api.saveHistory(key, json)` / `listHistory()` — stores use debounced persistence (500ms). A debounced save must return its promise: before a window closes, a quit or an update install, the main process (`services/save-before-close.ts`) asks the renderer to run `flushDebounced()` and waits for it, so a result that arrived in the last half second is not lost
- Error handling: use `logger` from `lib/logger.ts` — NEVER use silent `catch {}` blocks
- API key: a single fal.ai key, stored in `{userData}/imagestudio-settings.json`, NEVER in source
- Generation: fire-and-forget, placeholder → complete pattern, non-blocking
- Requests: build them as jobs in `shared/image-jobs.ts`; the main process downloads results to disk and returns paths, never base64
- Capabilities: `src/shared/image-models.ts` mirrors the live fal.ai OpenAPI schemas. Never add a capability an endpoint lacks
- Electron drag: use `no-drag` class on all interactive elements in top 48px
- Collection uploads: compress via `compressImage()` (JPEG 75%, max 1000px); workbench tools always work on the original file
- Shared types: use `ImageRef` from `types/api.ts` and `LabeledAttachment` from `shared/image-jobs.ts` — don't redeclare locally
- Export: ExportPopover supports PNG/JPEG/WebP with quality slider, and the editable SVG of vector results
- Workspaces: optional image organization, `workspaceId` on GalleryImage, auto-tag on generation
- Updates: GitHub Releases (`build.publish` in package.json). Windows and Developer ID macOS builds use electron-updater. Ad-hoc macOS builds use a verified ZIP and same-user staged app replacement when writable, with manual DMG fallback otherwise. Check → download with progress → install on restart, all from Settings and MCP `app_updates`. Downloads never start on their own. The app version is baked into both main and renderer via `__APP_VERSION__` because `app.getVersion()` returns Electron's version in an unpackaged build
- License: MIT, fully open source

App branding: `components/shared/BrandIcon.tsx` imports `resources/icon.png`, the same file native packaging uses; the renderer favicon references it too. The artwork is rendered by `design/assets/render-icon.mjs` from the same liquid field as the interface — change the script and re-run it rather than editing the PNG or ICO.

## Navigation and UI regression coverage
Mode tabs and MCP mode navigation open the corresponding overview, clearing the matching project/folder and gallery filters. Folders and projects are chosen on the Projekte sheet; the open one shows as a chip in the top bar with a button to leave it. The brand opens the global library. Thumbnail overview ignores working-folder selection; library is global. Settings drafts remain mounted across section changes. Search, favourites, period, tags and sort live in the search field; there are no model or aspect-ratio filters.

`npm run test:automation:app` and `npm run test:ui:surfaces` launch real Electron with disposable profiles and mocked providers. Never use real user files or paid requests as test fixtures.

Read-only prompts use `PromptText` to highlight collection/image markers without changing copied or stored text. In image composers, pasting plain text restores exact, unambiguous live collection mentions (deduplicated), and image mentions already attached to the draft; unknown markers remain text. MCP prompt-only `update_draft` uses the same resolver. Explicit `collectionIds` still replaces the collection list. Text-only image markers cannot identify an unattached source image; use variant preparation or attach the source.

Deleting a folder or project keeps all media in the respective overview, preserves the other independent grouping, and uses the same organization actions in the Projekte sheet and MCP.

## Design system
`app.css` opens with the rules; keep to them. Glass on darkness, white as the only accent (rest 7 %, hover 13 %, on 20 %, solid white for what is chosen and for the one primary action), colour only from the liquid field (`FluidField`, `BlobField`) and the pictures. Controls are pills from one family; surfaces share one radius family; nothing has a drawn border. Less is more: no walls of text, icons, settings or form fields — reduce, fold several controls into one, show things only when they are needed, put explanations into `title`. Choices among a few values use `LiquidTabs`. Things enter with `rise`/`pop` and lists `stagger`; pictures tilt toward the pointer (`lib/tilt.ts`); a picture travels between wall and editor through a view transition (`morph` in `App.tsx`).

## Print mode

Print is an ordinary generation mode. `shared/print-prompt.ts` defines physical format presets, styles, `preparePrintFormat`, `buildPrintSystemPrompt`, `buildPrintArtworkPrompt` and `getPrintResolutionInfo`. Nano Banana 3 has no free pixel size, so a format's trim proportions map to the nearest preset ratio (DIN A sits between 2:3 and 3:4) and the artwork must be cropped to the final format; the UI says so. Default resolution is 4K. Preset physical sizes are intent; actual result dimensions determine ppi, and no CMYK, bleed or press-ready PDF is implied. With the vector output the copy stays editable text.

Persist `defaultPrintFormat`, `defaultPrintStyle` and `printPrompt` through ordinary settings. Print generation stores `isPrint`, `printFormat`, `printStyle` and `printMetaPrompt` in gallery metadata and immutable generation options; variants, edits and tools preserve classification. The shared generation hook composes Print rules itself so UI, direct MCP and queued requests cannot diverge. Print results bypass the anti-detection scrub to preserve typography and flat colour edges. Edits of existing Print artwork keep their own instruction instead of the design rules (`editOf: 'print'`).

Automation exposes mode `print`, `printFormat`, `printStyle` and `customMetaPrompt`; explicit custom text replaces the saved Print text, including empty string. The corresponding live draft field is `printMetaPrompt`. Read capabilities and drafts for actual composed rules, effective ratios, defaults and reference instructions. Ordinary image and Print overviews filter consistently in UI/MCP, while library remains global.

Print production constraints are also included next to the user brief via `buildPrintArtworkPrompt`, retained as `apiPrompt` in previews, live drafts and generation details. Import uses shared `importMediaToGallery` with `importMode: "print"`/optional `printFormat`. Shared settings writes are serialized in renderer invocation order; failed disk writes do not publish new settings.

Print format selection uses the canonical catalog and live draft. DIN A uses A4 as the representative ratio; DIN lang 99/105 mm and business cards offer both orientations, with a 105 mm square. Preserve legacy format IDs for saved media and settings. MCP discovery exposes dimensions, the effective ratio and legacy status from the same registry.


### Reusing reference images
Prompt reuse in UI and MCP accepts both embedded image snapshots from the current session and internal attachment files from migrated histories. Do not treat data URLs as filesystem paths. Reference images are already retained in app history independently of desktop originals; they do not need additional generated-gallery entries. Preserve saved attachment labels and order when restoring references, including images not mentioned in the prompt.


## Thumbnail Photoshop-Look
ThumbnailControls exposes the default-on **Photoshop-Look** switch. The shared `thumbnailCompositing` boolean persists through the ordinary settings service (missing values default to true; explicit false survives restart). UI generation, MCP `generate`, `update_draft` / `generate_draft`, settings and capability discovery use the same value and `shared/thumbnail-prompt.ts` builder. Direct generation accepts a per-request override without changing the saved setting; editing the live draft changes the same saved switch as the UI.

When enabled, a dedicated photo-plus-vector montage base replaces the photographic base and uses a matching style block: flat colour fields/panels by default, independently masked photographic assets, readable offset shadows, negative space and clean solid typesetting. Explicit scene and design requests override these defaults. Do not invent lettering on props; preserve existing reference logos. Custom channel rules retain precedence. This is a visual treatment of one flat image; real, movable layers come from the layers follow-up or the workbench. The resolved boolean stays in gallery/job metadata; prompt reuse restores recorded thumbnail settings. Never rewrite historical images to pretend this treatment was active.

Thumbnail compositing defaults to calm flat colour fields and restrained graphic panels. Photographic scenes and background references/screenshots remain supported when explicitly requested, supplied for that role, or clearly essential to the concrete visual idea. If both approaches work, prefer the calm graphic layout.


### Cross-mode folder contents
Opening a working folder shows every assigned image, thumbnail, logo and Print design, including thumbnails without a video project. Folder scope takes precedence over the creation-mode filter; explicit search/gallery filters still apply. Mode and global-library overviews remain independent of folders. UI folder selection and MCP `workspaces` action `select` use the same navigation action and clear gallery filters. Project selection likewise shares sidebar navigation through MCP `projects` action `select`. MCP `list_images` with only `workspaceId` lists the same complete folder contents; an explicit `mode` narrows the query.


### Projects overview layout and sorting
Projects defaults to the existing grid and newest-created-first order. A compact row view retains preview, name, media count, date and management actions. The custom sort menu supports newest/oldest creation date, newest retained media and name A–Z. Newest media uses the maximum of organization creation and assigned completed media timestamps; it does not claim to track rename or reassignment time. View and sort selections survive navigation during the current session; fresh launches default to grid/newest. UI and MCP use `projects-view-store.ts` and `shared/organization.ts`; MCP `navigate` accepts `projectsLayout` and `projectsSort`, `get_status.view` exposes both, and organization lists use the same sorting.


### Unsigned macOS self-updates
Writable installed macOS bundles can use `installMode: "replace-app"`: select the architecture-matching GitHub ZIP with a SHA-256 asset digest, stream the download, verify its digest, bundle ID, release version, Mach-O architecture and existing ad-hoc code integrity, then stage beside the current app. The detached positional-argument helper waits for app exit, preserves `previous.app`, moves the staged app into place and asks LaunchServices to reopen it. Rename/open failures attempt rollback; this is not a crash-health rollback or a single atomic swap. The previous bundle remains until the next successfully staged update. No privilege elevation, Gatekeeper bypass or Apple Developer certificate is required. Read-only/translocated apps or missing verified ZIP assets retain the manual installer with an explicit reason. Windows and Developer ID builds retain electron-updater.

UI and MCP `app_updates` share install modes, progress, `installing`, errors and `installReason`; MCP downloads return immediately and are polled via `app_updates` status. Install is explicit and disconnects MCP when the app quits. Startup reads helper failure results even if automatic network checks are disabled. Versions predating this updater need one final manual upgrade. `tests/mac-update.test.mjs` uses disposable ad-hoc bundles and real filesystem helper operations with mocked LaunchServices; `tests/updater.test.mjs` covers lifecycle and fallback paths, and the UI surface suite mocks installation to verify the restart control without replacing the installed app.


### Large-history startup reliability
History stores request only their own session. The shared preload/main transport reads and writes bounded chunks instead of copying the entire history catalog into every startup request. Writes use a temporary file and atomic rename, so interrupted transfers preserve the previous history. UI and MCP still read the same live stores; embedded reference snapshots and legacy histories remain intact. `node scripts/test-large-history-app.mjs` checks startup with a synthetic 260 MiB gallery, exact large-history save/read, and live UI/MCP visibility without paid requests.


### Reference memory and renderer recovery
Gallery metadata retains reference paths instead of inline image bytes. Startup migrates gallery and generation-option reference snapshots to content-addressed internal files without re-encoding, preserving labels/order and a byte-exact pre-migration history backup. The shared generation hooks retain new references once before submission and hydrate only active references for providers. Gallery saves coalesce overlapping requests; legacy dimension inspection decodes one original at a time. UI and MCP use the same paths, reuse and metadata. A renderer-process crash records only reason/time/exit code and offers a native reload dialog; it never replays paid requests. In-flight provider jobs are not automatically restored by reloading. `node scripts/test-reference-history-app.mjs` verifies a synthetic 260 MiB migration, exact reference bytes, repeated mocked generation/persistence/reuse and the recovery notice.
