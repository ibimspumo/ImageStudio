import { useMemo, useState, type FormEvent } from 'react'
import { Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { useThumbnailProjectsStore } from '../../stores/thumbnail-projects-store'
import { useGalleryStore, isBuildingBlock, toDisplayUrl, type GalleryImage } from '../../stores/gallery-store'
import { useUiRecentsStore } from '../../stores/ui-recents-store'
import { useProjectsViewStore } from '../../stores/projects-view-store'
import { sortOrganizations } from '../../../../shared/organization'
import { deleteProjectRetainingMedia, deleteWorkspaceRetainingMedia } from '../../lib/organization-actions'
import { LiquidTabs } from '../shared/LiquidTabs'
import { EmptyLine, Modal, ModalActions, SheetPage, SheetSection, Switch, Toggle } from '../shared/sheet'
import { Field } from '../workbench/parts'
import { ProjectsViewMenu } from './ProjectsViewMenu'

export interface ProjectsPageProps {
  onSelectWorkspace: (id: string | null) => void
  onSelectProject: (id: string | null) => void
}
type Kind = 'workspace' | 'project'
type Editor = { kind: Kind; id?: string; name: string; angle: string; videoUrl: string; heroImageId: string; archived: boolean }
/** A working folder or a video project, as one card. */
interface Entry { kind: Kind; id: string; name: string; note?: string; images: GalleryImage[]; heroImageId?: string; archived?: boolean; createdAt: number; edit: Editor }

const KIND_LABELS: Record<Kind, string> = { workspace: 'Arbeitsordner', project: 'Videoprojekt' }
const countLabel = (count: number): string => (count === 1 ? '1 Bild' : `${count} Bilder`)

function useCover(entry: Entry): string | undefined {
  const hero = useGalleryStore(state => (entry.heroImageId ? state.images.find(image => image.id === entry.heroImageId) : undefined))
  const cover = hero && !hero.isLoading && !hero.error && hero.filePath ? hero : entry.images[0]
  const path = cover?.previewPath ?? cover?.filePath
  return path ? toDisplayUrl(path) : undefined
}

function EntryCard({ entry, compact, onOpen, onEdit, onDelete }: { entry: Entry; compact: boolean; onOpen: () => void; onEdit: () => void; onDelete: () => void }) {
  const cover = useCover(entry)
  const editLabel = `${entry.name} ${entry.kind === 'workspace' ? 'umbenennen' : 'bearbeiten'}`
  const open = <button type="button" className="absolute inset-0 rounded-[inherit]" aria-label={`${entry.name} öffnen`} onClick={onOpen} />
  if (compact) return <article className="panel-row group relative" title={entry.note}>
    <span className="panel-thumb bg-white/[0.06]">{cover && <img src={cover} alt="" loading="lazy" className="!object-cover" />}</span>
    <span className="min-w-0 flex-1">
      <h3 className="truncate text-[14px] font-medium text-text-primary">{entry.name}</h3>
      <p className="truncate text-[12px] text-text-muted">{countLabel(entry.images.length)} · {new Date(entry.createdAt).toLocaleDateString('de-DE')}{entry.archived && ' · Archiviert'}</p>
    </span>
    {open}
    <span className="relative flex opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100">
      <button type="button" className="icon-btn" aria-label={editLabel} onClick={onEdit}><Pencil className="h-4 w-4" /></button>
      <button type="button" className="icon-btn" aria-label={`${entry.name} entfernen`} onClick={onDelete}><Trash2 className="h-4 w-4" /></button>
    </span>
  </article>
  return <article className="img-card group relative aspect-[4/3] overflow-hidden bg-white/[0.06]" title={entry.note}>
    {cover
      ? <img src={cover} alt="" loading="lazy" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
      : <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center font-[family-name:var(--font-display)] text-[96px] font-bold leading-none text-white/[0.07]">{entry.name.slice(0, 1).toUpperCase()}</span>}
    <div className={`pointer-events-none absolute inset-x-0 bottom-0 px-4 pb-3.5 pt-12 ${cover ? 'gallery-card-caption' : ''}`}>
      <h3 className="truncate text-[15px] font-semibold">{entry.name}</h3>
      <p className="mt-0.5 text-[12px] text-white/70">{countLabel(entry.images.length)}</p>
    </div>
    {entry.archived && <span className="kind-badge absolute left-3 top-3">Archiviert</span>}
    {open}
    <div className="img-overlay absolute right-2.5 top-2.5 flex gap-1.5 opacity-0">
      <button type="button" className="round-btn on-picture" aria-label={editLabel} onClick={onEdit}><Pencil className="h-4 w-4" /></button>
      <button type="button" className="round-btn on-picture" aria-label={`${entry.name} entfernen`} onClick={onDelete}><Trash2 className="h-4 w-4" /></button>
    </div>
  </article>
}

export function ProjectsPage({ onSelectWorkspace, onSelectProject }: ProjectsPageProps) {
  const workspaces = useWorkspaceStore(state => state.workspaces)
  const projects = useThumbnailProjectsStore(state => state.projects)
  const images = useGalleryStore(state => state.images)
  const { layout, setLayout, sort, setSort } = useProjectsViewStore()
  const [query, setQuery] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [deleting, setDeleting] = useState<Entry | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const complete = useMemo(() => images.filter(image => image.filePath && !image.isLoading && !image.error && !isBuildingBlock(image)), [images])
  const media = useMemo(() => {
    const byFolder = new Map<string, GalleryImage[]>()
    const byProject = new Map<string, GalleryImage[]>()
    const add = (map: Map<string, GalleryImage[]>, id: string | undefined, image: GalleryImage): void => { if (id) map.set(id, [...(map.get(id) ?? []), image]) }
    for (const image of complete) { add(byFolder, image.workspaceId, image); add(byProject, image.projectId, image) }
    return { byFolder, byProject }
  }, [complete])
  const search = query.trim().toLocaleLowerCase('de')
  const folders: Entry[] = sortOrganizations(workspaces.filter(folder => folder.name.toLocaleLowerCase('de').includes(search)), sort, complete, 'workspaceId').map(folder => ({
    kind: 'workspace', id: folder.id, name: folder.name, images: media.byFolder.get(folder.id) ?? [], createdAt: folder.createdAt,
    edit: { kind: 'workspace', id: folder.id, name: folder.name, angle: '', videoUrl: '', heroImageId: '', archived: false },
  }))
  const videos: Entry[] = sortOrganizations(projects.filter(project => (showArchived || !project.archived) && `${project.title} ${project.angle ?? ''}`.toLocaleLowerCase('de').includes(search)), sort, complete, 'projectId').map(project => ({
    kind: 'project', id: project.id, name: project.title, note: project.angle, images: media.byProject.get(project.id) ?? [], heroImageId: project.heroImageId, archived: project.archived, createdAt: project.createdAt,
    edit: { kind: 'project', id: project.id, name: project.title, angle: project.angle ?? '', videoUrl: project.videoUrl ?? '', heroImageId: project.heroImageId ?? '', archived: !!project.archived },
  }))
  const hasArchived = projects.some(project => project.archived)

  const openEntry = (entry: Entry): void => {
    if (entry.kind === 'workspace') { useWorkspaceStore.getState().setActiveWorkspace(entry.id); useUiRecentsStore.getState().bumpWorkspace(entry.id); onSelectWorkspace(entry.id) }
    else { useThumbnailProjectsStore.getState().setActiveProject(entry.id); useUiRecentsStore.getState().bumpProject(entry.id); onSelectProject(entry.id) }
  }
  const edit = (next: Editor): void => { setError(''); setEditor(next) }
  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (!editor || !editor.name.trim()) return
    setBusy(true); setError('')
    try {
      if (editor.kind === 'workspace') {
        const store = useWorkspaceStore.getState()
        if (editor.id) {
          if (!store.workspaces.some(folder => folder.id === editor.id)) throw new Error('Dieser Arbeitsordner wurde inzwischen entfernt.')
          store.renameWorkspace(editor.id, editor.name.trim())
        } else useUiRecentsStore.getState().bumpWorkspace(store.createWorkspace(editor.name.trim()))
        await store.persistToDisk()
      } else {
        const store = useThumbnailProjectsStore.getState()
        if (editor.id && !store.projects.some(project => project.id === editor.id)) throw new Error('Dieses Videoprojekt wurde inzwischen entfernt.')
        if (editor.heroImageId && !useGalleryStore.getState().images.some(image => image.id === editor.heroImageId)) throw new Error('Das gewählte Titelbild wurde inzwischen entfernt.')
        const videoUrl = editor.videoUrl.trim()
        if (videoUrl && !/^https?:\/\/\S+$/.test(videoUrl)) throw new Error('Der Video-Link muss mit http:// oder https:// beginnen.')
        const id = editor.id ?? store.createProject(editor.name.trim(), editor.angle.trim())
        store.updateProject(id, { title: editor.name.trim(), angle: editor.angle.trim() || undefined, videoUrl: videoUrl || undefined, archived: editor.archived, heroImageId: editor.heroImageId || undefined })
        if (!editor.id) useUiRecentsStore.getState().bumpProject(id)
        await store.persistToDisk()
      }
      setEditor(null)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Das Speichern hat nicht geklappt. Bitte versuche es erneut.') } finally { setBusy(false) }
  }
  const remove = async (): Promise<void> => {
    if (!deleting) return
    setBusy(true); setError('')
    try {
      await (deleting.kind === 'workspace' ? deleteWorkspaceRetainingMedia(deleting.id) : deleteProjectRetainingMedia(deleting.id))
      setDeleting(null)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Das Entfernen hat nicht geklappt.') } finally { setBusy(false) }
  }

  const wall = (entries: Entry[]) => <div className={`stagger ${layout === 'list' ? 'flex flex-col gap-2' : 'grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-4'}`}>
    {entries.map(entry => <EntryCard key={entry.id} entry={entry} compact={layout === 'list'} onOpen={() => openEntry(entry)} onEdit={() => edit(entry.edit)} onDelete={() => { setError(''); setDeleting(entry) }} />)}
  </div>
  const heroChoices = editor?.id && editor.kind === 'project' ? (media.byProject.get(editor.id) ?? []).slice(0, 14) : []
  const empty = !workspaces.length && !projects.length

  return <main className="flex h-full min-h-0 flex-col" aria-label="Projekte">
    <SheetPage title="Projekte" actions={<>
      {!empty && <label className="topbar-search" data-filled={!!query}>
        <Search className="h-[18px] w-[18px]" />
        <input type="search" aria-label="Projekte durchsuchen" value={query} onChange={event => setQuery(event.target.value)} placeholder="Suchen" />
      </label>}
      {!empty && <ProjectsViewMenu sort={sort} onSort={setSort} layout={layout} onLayout={setLayout} />}
      <button type="button" className="send-btn !px-5" onClick={() => edit({ kind: 'workspace', name: '', angle: '', videoUrl: '', heroImageId: '', archived: false })}><Plus className="h-4 w-4" />Neu</button>
    </>}>
      {empty && <EmptyLine>Gib deinen Bildern einen Platz: Arbeitsordner sammeln alles zu einem Thema, Videoprojekte die Thumbnails zu einem Video.</EmptyLine>}
      {!empty && search && !folders.length && !videos.length && <EmptyLine>Nichts gefunden.</EmptyLine>}
      {folders.length > 0 && <SheetSection title="Arbeitsordner" id="folders-heading">{wall(folders)}</SheetSection>}
      {(videos.length > 0 || (hasArchived && !search)) && <SheetSection title="Videoprojekte" id="videos-heading"
        aside={hasArchived && <label className="flex cursor-pointer items-center gap-1 text-[13px] text-text-secondary"><span aria-hidden="true">Archivierte zeigen</span><Switch label="Archivierte zeigen" checked={showArchived} onChange={setShowArchived} /></label>}>
        {wall(videos)}
      </SheetSection>}
    </SheetPage>

    {editor && <Modal label={editor.id ? `${KIND_LABELS[editor.kind]} bearbeiten` : 'Neu anlegen'} onClose={() => setEditor(null)} onSubmit={save} busy={busy}>
      {editor.id
        ? <h2 className="text-[22px] font-semibold tracking-tight">{KIND_LABELS[editor.kind]}</h2>
        : <LiquidTabs label="Art" className="self-start" value={editor.kind} onChange={kind => setEditor({ ...editor, kind })} tabs={[{ value: 'workspace', label: KIND_LABELS.workspace, title: 'Sammelt Bilder, Logos, Thumbnails und Print-Designs zu einem Thema' }, { value: 'project', label: KIND_LABELS.project, title: 'Sammelt die Thumbnails zu einem Video und gibt ihnen denselben Kontext' }]} />}
      <Field label={editor.kind === 'workspace' ? 'Name' : 'Videotitel'}>
        <input autoFocus required maxLength={200} className="field" value={editor.name} onChange={event => setEditor({ ...editor, name: event.target.value })} />
      </Field>
      {editor.kind === 'project' && <>
        <Field label="Blickwinkel"><textarea rows={2} className="field resize-none" value={editor.angle} onChange={event => setEditor({ ...editor, angle: event.target.value })} placeholder="Welche Geschichte erzählt das Thumbnail?" /></Field>
        <Field label="Video-Link"><input type="url" inputMode="url" className="field" title="Das Modell sieht sich dieses Video bei jedem Thumbnail des Projekts als Kontext an." value={editor.videoUrl} onChange={event => setEditor({ ...editor, videoUrl: event.target.value })} placeholder="https://www.youtube.com/watch?v=…" /></Field>
        {heroChoices.length > 0 && <div>
          <span className="field-label">Titelbild</span>
          <div role="group" aria-label="Titelbild" className="versions !justify-start !p-1">
            {heroChoices.map(image => <button key={image.id} type="button" className="family-thumb" title="Als Titelbild wählen. Ohne Auswahl gilt das neueste Bild."
              aria-label={`Titelbild: ${image.prompt.slice(0, 60) || 'Ohne Titel'}`} aria-pressed={editor.heroImageId === image.id} aria-current={editor.heroImageId === image.id ? 'true' : undefined}
              onClick={() => setEditor({ ...editor, heroImageId: editor.heroImageId === image.id ? '' : image.id })}><img src={toDisplayUrl(image.previewPath ?? image.filePath)} alt="" /></button>)}
          </div>
        </div>}
        {editor.id && <Toggle label="Archiviert" checked={editor.archived} onChange={archived => setEditor({ ...editor, archived })} hint="Archivierte Projekte verschwinden aus der Übersicht; ihre Bilder bleiben." />}
      </>}
      {error && <p role="alert" className="notice">{error}</p>}
      <ModalActions>
        <button type="button" className="btn-quiet" disabled={busy} onClick={() => setEditor(null)}>Abbrechen</button>
        <button type="submit" className="send-btn !px-5" disabled={busy || !editor.name.trim()}>{busy ? 'Speichert …' : 'Speichern'}</button>
      </ModalActions>
    </Modal>}

    {deleting && <Modal alert label="Entfernen bestätigen" onClose={() => setDeleting(null)} busy={busy}>
      <h2 className="text-[22px] font-semibold tracking-tight">„{deleting.name}“ entfernen?</h2>
      <p className="text-[14px] text-text-secondary">Die Bilder bleiben in deiner Mediathek.</p>
      {error && <p role="alert" className="notice">{error}</p>}
      <ModalActions>
        <button type="button" className="btn-quiet" disabled={busy} onClick={() => setDeleting(null)}>Abbrechen</button>
        <button type="button" className="send-btn !px-5" disabled={busy} onClick={remove}>{busy ? 'Entfernt …' : 'Entfernen'}</button>
      </ModalActions>
    </Modal>}
  </main>
}
