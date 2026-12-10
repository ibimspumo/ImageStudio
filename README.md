<p align="center"><img src="resources/icon.png" width="96" alt="ImageStudio icon" /></p>
<h1 align="center">ImageStudio</h1>
<p align="center">An open-source desktop studio built around one model: Nano Banana 3, on your fal.ai key.</p>

## The studio

ImageStudio runs locally on macOS and Windows. The interface is one bar, a wall of pictures and a prompt. It generates images and then lets you take them apart: edit by instruction, cut subjects out onto real transparency, split a picture into movable layers, light it from a depth map, rebuild it as an SVG with live text, and upscale to 8K. Everything goes through [Nano Banana 3](https://fal.ai/nano-banana-3) on fal.ai; there is no model to choose and no second provider.

| Area | What you can do |
|---|---|
| **Bild** | Generate up to 8K with references, exact copy, HEX colours and named typefaces; transparent output; web and image search grounding; a video link or PDF as context. |
| **Thumbnail** | 16:9 thumbnails with project context, styles, face fidelity and saved meta-prompts; optionally split into background, subject and lettering right after generation; export at 1920 × 1080. |
| **Logo** | Transparent PNG logos, or a layered SVG with editable text. |
| **Print** | Posters, flyers and business cards with typography-focused art direction and saved custom rules. |
| **Editor** | Click any picture: change it by description, pin changes to places, move and recolour its objects, erase, re-frame, light it. |
| **Mediathek** | Browse, search, filter, favourite, tag, import and organize images. |
| **Referenzen** | Manage named image collections and use their exact @-mentions in prompts. |
| **Stile & Vorlagen** | Manage reusable prompt presets. |
| **Projekte** | Manage working folders and thumbnail video projects. |
| **Aktivität** | Running, completed and failed jobs, costs with their provenance and the sequential queue. |
| **Einstellungen** | Provider key, generation defaults, local AI connection and app updates. |

### The editor

Click a picture and it opens on its own. Type under it to change it. The rail on the left has six tools; every result joins the row of versions below.

| Tool | What happens | Cost |
|---|---|---|
| **Ändern** | Click a spot and write what should change there. Several spots go out together. | paid |
| **Auswählen** | The picture is split into objects with a point of light on each. Drag, resize, recolour, hide or rewrite one; save the arrangement as a new image. | detecting paid, arranging free |
| **Entfernen** | Paint over what should go, or say what should take its place. | paid |
| **Größe ändern** | Another aspect ratio, or the same scene from further away. | paid |
| **Tiefe & Licht** | Depth and surface maps make the picture spatial: tilt it, move a light across it, refocus it. | maps paid, everything after free |
| **Mehr** | Cut out subjects, edit the live text of an SVG, upscale to 8K, details. | as stated on each button |

Every paid button shows its estimate before you click.

**Video generation and all other image models have been removed.** Existing media and history files stay on disk; videos are no longer listed in the app but remain in `ImageStudio/videos/` in the app data folder. Older images keep the name of the model that made them.

## Download

Download the latest release for your platform from the [Releases](https://github.com/ibimspumo/ImageStudio/releases) page.

| Platform | File | Notes |
|---|---|---|
| **Windows** | `.exe` installer or `.zip` portable | SmartScreen may warn on first launch — click "More info" → "Run anyway" |
| **macOS** | `.dmg` disk image | Unsigned — see below |

> **macOS note:** ImageStudio is not signed with an Apple Developer certificate. macOS will block it on first launch. To fix this, open Terminal and run:
>
> ```bash
> xattr -r -d com.apple.quarantine /Applications/ImageStudio.app
> ```
>
> Then open ImageStudio normally from your Applications folder.

### Build from source

```bash
git clone https://github.com/ibimspumo/ImageStudio.git
cd ImageStudio
npm install
npm run dev          # Development with hot reload
npm run build:mac    # Build distributable .dmg (macOS)
npm run build:win    # Build distributable .exe (Windows)
```

---

## Getting started

On first launch without a key, **Einstellungen → Anbieter** opens. Paste your [fal.ai API key](https://fal.ai/dashboard/keys) and save.

Pick a mode at the top, write a prompt and press **⌘/Ctrl Enter** or **Generieren**. Format, resolution, count and the cost estimate sit under the prompt. **Optionen** holds four more choices: result (image, transparent or vector with editable text), care, look-up on the web, and seed. The **+** adds what the prompt should work with: pictures, a collection, a sketch, or a video link or PDF.

What works well with this model:

- Put every piece of copy in quotation marks and say what it is: `Headline "In your own world.", subline "Noise-canceling headphones"`.
- Name typefaces and give colours as HEX values instead of "a clean serif" or "brand red".
- Draft at 1K–2K, pick the best one, upscale last. 8K files are around 100 MB as PNG and take minutes.

Attach images from files, the gallery or collections. Place their markers in the relevant sentence:

> Use the person from [@Timo], wearing the outfit from [Image 1], in the room from [Image 2].

Mentioning an image does not attach it: both the media and its marker are required. Up to 14 reference images go along; beyond that the largest groups are merged into numbered collages.

The menu at the top right opens library, projects, references, styles, activity and settings. An open folder or project shows as a chip next to the logo.

## Costs

fal.ai bills Nano Banana 3 by token. The app shows three different things and labels each:

| Label | What it is |
|---|---|
| Schätzung (Listenpreis) | Before a request: computed from the published rates. An image is 1,120 / 1,680 / 3,780 / 11,340 output tokens at 1K / 2K / 4K / 8K, at $35.294 per million (about $0.04 / $0.06 / $0.13 / $0.40). Thinking and reference tokens are assumed. |
| Listenpreis laut Token-Verbrauch | After a request: the list price fal.ai computes from the request's real token usage. |
| Von fal.ai abgerechnet | The billed amount from [fal.ai Billing Events](https://fal.ai/docs/platform-apis/v1/models/billing-events), which needs an **Admin API key** (optionally a separate one under **Einstellungen → Anbieter**). |

Confirmed amounts replace the displayed estimate while retaining the original estimate and provenance. Missing events, unavailable permissions and older results without a request ID remain labeled as estimated/unknown. Before generation, prices remain estimates. Activity separates confirmed and unconfirmed subtotals for the retained gallery; this is not your full fal.ai account statement. MCP uses the same `refresh_costs` action and state.

## Print design

Choose **Print** for posters, flyers and business cards. Presets cover DIN A, DIN lang, business cards and squares. Nano Banana 3 works with fixed aspect ratios, so a format's trim proportions map to the nearest one (DIN A lies between 2:3 and 3:4) and the artwork has to be cropped to the final format. The composer shows the effective ratio and approximate ppi; the default resolution is 4K.

The shared design prompt emphasizes reading order, deliberate typography, flat colour areas, whitespace and one visual idea. With the vector output the copy stays editable text. The result is artwork, not a press file: no CMYK conversion, bleed or PDF/X.

MCP discovers formats/styles/defaults in `get_capabilities`. Use `preview_generation` / `generate` with `mode: "print"`, `printFormat`, `printStyle` and optional `customMetaPrompt`; omit custom rules to use the saved `printPrompt`, or send an empty string to disable them.

## Connect an AI tool

Open **Einstellungen → KI-Verbindung**, enable the local connection and choose **Einrichtung kopieren**. Paste the setup prompt into a local MCP-capable client. It contains the connection details and a direct HTTP fallback if a new client session is required to discover MCP tools.

Agents use the same running app, stores, reference markers and generation pipeline. They can discover capabilities, preview composed prompts/costs, import media, edit live drafts, generate and edit images, run every editor tool, arrange and recolour objects, inspect jobs, organize files and export results. `get_draft`, `update_draft` and `generate_draft` operate on the actual mounted editor. `navigate` exposes creation modes plus `library`, `references`, `styles`, `projects`, `activity` and `settings`; `collections`, `presets` and `queue` remain navigation aliases. `navigate` with `target: "create_variant"` prepares a completed image for editing without a paid request.

`collections` returns each collection's exact `promptReference`; pass its ID in `collectionIds` and use that marker in your prompt. Individual `references` map to `[Image 1]`, `[Image 2]`, etc. Collections do not change that numbering. `preview_generation` reports composed rules and whether supplied references are mentioned. Completed images can be returned as native MCP image content; resource links and local paths depend on the client's rendering support.

Keep the app running. The connection is disabled by default, binds only to `127.0.0.1` (default port `48765`) and requires a separate revocable token. The local endpoint is not reachable through a remote cloud runner's own loopback address. Connected clients can perform the same paid generations as the UI. Provider credentials are redacted from ordinary discovery/status and require an explicit credential tool.

Both standard Streamable HTTP MCP (`/mcp`) and authenticated HTTP fallback (`GET /health`, `GET /api/tools`, `POST /api/call`) share tool implementations. See [AGENTS.md](AGENTS.md) for mandatory UI/MCP parity and [CLAUDE.md](CLAUDE.md) for architecture and model implementation guidance.

## Development and verification

```bash
npm run build
npx tsc --noEmit -p tsconfig.web.json
npx tsc --noEmit -p tsconfig.node.json
npm run test:automation
npm run test:automation:app
npm run test:ui:surfaces
```

The automation suite covers the registry, cost arithmetic, the exact provider payload of every job, the provider layer with a mocked fal client, transport and the renderer lifecycle. The app tests launch real Electron with a disposable profile and mocked providers. None of them makes a paid request.

## Architecture

- `src/shared/`: the Nano Banana 3 registry, the job definitions that produce every provider payload, reference markers and thumbnail/logo/print prompt composition.
- `src/main/`: Electron IPC, the fal.ai job runner, uploads, media storage/export, updates and authenticated local automation.
- `src/preload/`: typed `window.api` bridge.
- `src/renderer/src/App.tsx` and `components/layout/`: the top bar, the wall and the prompt; support sections open as sheets.
- `src/renderer/src/components/workbench/`: the editor with its tools and the WebGL depth stage.
- `src/renderer/src/app.css`: the design system.
- `src/renderer/src/automation/`: live tool registry, draft bridge and shared queue runner.
- `src/renderer/src/components/`: creation controls, gallery/viewer, references, projects, presets, activity, settings and canvas.
- `src/renderer/src/lib/`: tool and edit preparation, layer compositing, vector text, depth decoding, media actions, cost totals, reference packing and export.
- `src/renderer/src/stores/`: Zustand state backed by the same local histories for UI and MCP.

The stack is Electron, React 19, TypeScript, Tailwind CSS v4, Zustand, Lucide and Sharp. GitHub Actions packages releases when a version tag is pushed. Updates are checked from settings; downloads start only after user action.

## Data and privacy

Credentials and histories are stored locally. Generated/imported media live as files on disk. Prompts and reference images go to fal.ai for requested generations; URL imports contact the supplied source, and update checks/downloads contact GitHub. Local AI access is opt-in. Existing data migrations remain available, including legacy histories from removed features. There is no analytics or tracking.

## License and contributions

MIT. Issues and pull requests are welcome; discuss major changes before implementing them.

### Projects overview layout and sorting
Projects defaults to the existing grid and newest-created-first order. A compact row view retains preview, name, media count, date and management actions. The custom sort menu supports newest/oldest creation date, newest retained media and name A–Z. Newest media uses the maximum of organization creation and assigned completed media timestamps; it does not claim to track rename or reassignment time. View and sort selections survive navigation during the current session; fresh launches default to grid/newest. UI and MCP use `projects-view-store.ts` and `shared/organization.ts`; MCP `navigate` accepts `projectsLayout` and `projectsSort`, `get_status.view` exposes both, and organization lists use the same sorting.


### Unsigned macOS self-updates
Writable installed macOS bundles can use `installMode: "replace-app"`: select the architecture-matching GitHub ZIP with a SHA-256 asset digest, stream the download, verify its digest, bundle ID, release version, Mach-O architecture and existing ad-hoc code integrity, then stage beside the current app. The detached positional-argument helper waits for app exit, preserves `previous.app`, moves the staged app into place and asks LaunchServices to reopen it. Rename/open failures attempt rollback; this is not a crash-health rollback or a single atomic swap. The previous bundle remains until the next successfully staged update. No privilege elevation, Gatekeeper bypass or Apple Developer certificate is required. Read-only/translocated apps or missing verified ZIP assets retain the manual installer with an explicit reason. Windows and Developer ID builds retain electron-updater.

UI and MCP `app_updates` share install modes, progress, `installing`, errors and `installReason`; MCP downloads return immediately and are polled via `app_updates` status. Install is explicit and disconnects MCP when the app quits. Startup reads helper failure results even if automatic network checks are disabled. Versions predating this updater need one final manual upgrade. `tests/mac-update.test.mjs` uses disposable ad-hoc bundles and real filesystem helper operations with mocked LaunchServices; `tests/updater.test.mjs` covers lifecycle and fallback paths, and the UI surface suite mocks installation to verify the restart control without replacing the installed app.


### Large-history startup reliability
History stores request only their own session. The shared preload/main transport reads and writes bounded chunks instead of copying the entire history catalog into every startup request. Writes use a temporary file and atomic rename, so interrupted transfers preserve the previous history. UI and MCP still read the same live stores; embedded reference snapshots and legacy histories remain intact. `node scripts/test-large-history-app.mjs` checks startup with a synthetic 260 MiB gallery, exact large-history save/read, and live UI/MCP visibility without paid requests.


### Reference memory and renderer recovery
Gallery metadata retains reference paths instead of inline image bytes. Startup migrates gallery and generation-option reference snapshots to content-addressed internal files without re-encoding, preserving labels/order and a byte-exact pre-migration history backup. The shared generation hooks retain new references once before submission and hydrate only active references for providers. Gallery saves coalesce overlapping requests; legacy dimension inspection decodes one original at a time. UI and MCP use the same paths, reuse and metadata. A renderer-process crash records only reason/time/exit code and offers a native reload dialog; it never replays paid requests. In-flight provider jobs are not automatically restored by reloading. `node scripts/test-reference-history-app.mjs` verifies a synthetic 260 MiB migration, exact reference bytes, repeated mocked generation/persistence/reuse and the recovery notice.
