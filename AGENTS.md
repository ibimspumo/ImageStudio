# ImageStudio development instructions

## Required: complete UI and MCP feature parity

ImageStudio has two equal interfaces: the human-facing app and the local AI/MCP connection. Every feature must work through both interfaces with **100% functional parity**. This requirement applies to new features, changes, fixes, defaults, validation, supported models, pricing, status, media formats, and removal or deprecation of existing features.

- Implement domain behavior once in shared services, actions, registries or hooks. Both UI and MCP must call that implementation. Do not create a separate agent-only generation, persistence, pricing or prompt pipeline.
- A feature is incomplete until both interfaces can discover it, execute it, read its result, and handle its errors. Update the corresponding MCP tool schema and description whenever UI capabilities change, and update the UI whenever MCP capabilities change.
- Use the running application's live state. Agent operations must appear immediately in the same gallery, jobs, projects, folders/workspaces, collections, presets, settings and canvas the user sees. Human changes must immediately be readable by agents. Persist both through the same storage path.
- Expose the model and its actual options, constraints, aspect ratios, resolutions, reference limits, formats, pricing and defaults from the canonical registries. Expose the actual composed logo/thumbnail prompts, including custom meta-prompts, styles and reference rules. Never maintain a manually copied capability list.
- Cover the entire media lifecycle: import images from files and supported URLs; use them as references; edit and generate; inspect metadata and previews; retrieve and export completed media. Return MIME types and usable paths/links or MCP image/resource content so compatible tools can display results in chat. Be explicit when a client cannot render a format.
- Keep inline reference context identical: explain how to attach media and place its exact `promptReference` in the relevant prompt sentence. Use shared markers/labels for collections and individual images, including imports and earlier results. A video link or PDF is context the model reads, not a reference with a marker; describe it in words.
- Describe tools for an agent unfamiliar with the app: explain scope, required IDs, valid options, defaults, side effects, paid actions, result structure and recovery from errors. Return actionable validation failures. Do not require agents to infer hidden UI state or undocumented sequences.
- Return job IDs immediately for long operations. Expose progress, completion, errors, elapsed time, historical duration estimates and costs with units and provenance. Never present a list-price estimate as the provider's actual bill or an estimated duration as a guarantee.
- Keep credentials out of ordinary discovery, status, logs and result payloads. Explicit credential retrieval is a separate, clearly described operation. The local MCP connection requires its own revocable token and only binds to loopback.
- Treat parity verification as part of completion: check affected behavior through UI and MCP against the same state. Test shared business logic and meaningful transport/validation cases; avoid redundant tests. A passing build alone does not establish parity.
- Document any discovered parity gap explicitly and resolve it as part of the affected feature; never silently claim complete coverage while shipping a one-sided feature.

## Documentation and checks

Keep `README.md`, `CLAUDE.md` and this file current when behavior or architecture changes. `CLAUDE.md` contains the architecture and model-specific implementation guidance. Use `npm run build` and the relevant TypeScript and automation tests for changed functionality. Do not run paid provider requests just to validate wiring unless the user has asked for those generations.

## One model, one request pipeline

Everything runs on Nano Banana 3 (`google/nano-banana-3` on fal.ai). `src/shared/image-models.ts` is the registry and `src/shared/image-jobs.ts` defines every request as a validated job; `buildJobInput` produces the exact endpoint and payload. UI and MCP build the same jobs and send them through `useImageGeneration` (`generate`, `runImageTool`). Never hand-copy option lists, limits or prices into a component or a tool schema, and never add an option an endpoint lacks. There is no model choice, no quality tier, no pixel size, no compression, no negative prompt and no video generation.

Tools on an existing image (upscale, cutout, layers, maps) are prepared with `prepareImageTool`, which reads the measured original and uploads nothing; edits with `prepareImageEdit`; vector rebuilds with `prepareVectorize`. Only running them costs money. Arranging layers, saving a composite, editing SVG text and everything in the depth and light view is local and free; expose those through the same shared functions (`layer-stack-store`, `saveArrangedStack`, `saveVectorEdits`).

Costs have three provenances: an estimate before the request, the list price fal.ai computes from the request's token usage (`usage.cost`) after it, and the billed amount from Billing Events. Label each as what it is.

## Retired features

Video generation, all other image models (GPT Image, earlier Nano Banana, Topaz, BRIA), Chat and Inpaint are retired in both UI and MCP. Do not expose their former tools, options, draft modes or navigation targets. Preserve existing media, history files and source-link metadata; removing a feature is not permission to delete user data. Videos stay on disk and their gallery entries are kept in the history file without being shown.

The top bar is the navigation: four mode tabs, and one menu for library, projects, references, styles, activity and settings. Clicking a picture opens the editor, where one image is changed and taken apart. Keep agent navigation and the live `get_status.view` (`section`, `workbenchImageId`, `workbenchTool`) synchronized with both. `npm run test:automation:app` checks real Electron/MCP parity with a disposable profile and mocked providers.

## Navigation and cost provenance
Mode tabs and MCP mode navigation open all results for that mode; folder/project selection is separate. Thumbnail/library overviews must not inherit hidden workspace filters. Preserve unsaved settings drafts across navigation.

Use the shared billing reconciliation service for UI and MCP. Only matching fal.ai Billing Events may become provider-reported costs. Keep original estimates and missing/denied/pending states explicit. Billing needs an Admin key; the optional separate billing credential must never leak through ordinary settings, status or logs. Retained-gallery totals are not a provider account ledger. Include the disposable UI surface suite when affected navigation or management controls change.

## Design
The interface follows one design system, described at the top of `src/renderer/src/app.css` and in CLAUDE.md. Less is more: add no control, label or paragraph that the screen works without. Build from the existing primitives; never style the same kind of control differently in two places. An option the UI drops is dropped from MCP too, and the other way round.


## Print design mode
Print shares the generation pipeline. Keep formats, styles, meta-prompt composition and ratio preparation canonical in `src/shared/print-prompt.ts`; both UI and MCP discover and use them. Persist `defaultPrintFormat`, `defaultPrintStyle` and `printPrompt` through shared settings, and retain Print metadata through variants, edits and tools. Print artwork bypasses the anti-detection scrub. Format millimetres describe intended trim size; the request uses the nearest preset ratio, so disclose the effective ratio, pixels and ppi. Do not imply CMYK or a press-ready PDF with bleed; only the vector output has editable text. Paid acceptance scripts require explicit generation authorization.


### Reusing reference images
Prompt reuse in UI and MCP accepts both embedded image snapshots from the current session and internal attachment files from migrated histories. Do not treat data URLs as filesystem paths. Reference images are already retained in app history independently of desktop originals; they do not need additional generated-gallery entries. Preserve saved attachment labels and order when restoring references, including images not mentioned in the prompt.


## Thumbnail options
The **Photoshop-Look** switch (`thumbnailCompositing`, default on) and the follow-up **Danach in Ebenen trennen** (`thumbnailFollowUp`, default `none`) are saved settings shared by UI generation, MCP `generate`, the draft tools and capability discovery. The follow-up is a second, separately billed job; say so wherever it can be switched on and show its estimate. Compose rules only through `shared/thumbnail-prompt.ts`. Custom channel rules retain precedence. Never rewrite historical images to pretend a treatment was active. Paid visual comparison requires explicit generation authorization.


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
