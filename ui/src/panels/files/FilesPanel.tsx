import { FILES_TREE_ROOT, type FileListing, type FileRoot, type FileSort, type RecentFiles } from '@seti/shared'
import { useContext, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { apiGet, errorText } from '@/api'
import { isFindShortcut } from '@/components/shortcuts/find'
import { mayLeave } from '@/lib/leave-guard'
import { PANEL } from '@/lib/panels'
import { startPolling } from '@/lib/poll-loop'
import { toast } from '@/lib/toast'
import { Breadcrumb } from '@/panels/files/Breadcrumb'
import { BrowseBody, RECENT, type Listing } from '@/panels/files/BrowseBody'
import type { ListedEntry } from '@/panels/files/FileList'
import { SearchBar, SearchResults } from '@/panels/files/FileSearch'
import { FileViewer, type OpenFile } from '@/panels/files/FileViewer'
import { CloseFiles, FilesToolbar } from '@/panels/files/FilesToolbar'
import { NewFileButton, type NewFileKind } from '@/panels/files/NewFileButton'
import { NewFileForm } from '@/panels/files/NewFileForm'
import { PinnedFiles } from '@/panels/files/PinnedFiles'
import { useSeenWhileOpen } from '@/panels/files/file-pins'
import { filesPath, parentOf, type FileTarget } from '@/panels/files/files-api'
import { storedShowSetiFiles, storeShowSetiFiles } from '@/panels/files/seti-files'
import { firstPick, useFileSearch, type SearchPick } from '@/panels/files/useFileSearch'
import { useFileWatch } from '@/panels/files/useFileWatch'
import { BranchFooter, ChangedFiles, FileDiffButton } from './FileChanges'
import { PanelChanges } from './panel-changes'

const RECENT_LIMIT = 100
const RECENT_POLL_MS = 15_000

/** What the panel was asked to show: a file or folder, or null for the recent files. */
export interface FilesRequest {
  target: FileTarget | null
  /** Grows with every request, so asking for the same file again still navigates. */
  seq: number
}

interface Place {
  root: string
  dir: string
}

const placeOf = (target: FileTarget | null): Place =>
  target === null
    ? { root: RECENT, dir: '' }
    : { root: target.root, dir: target.type === 'dir' ? target.path : parentOf(target.path) }

const fileOf = (target: FileTarget | null): OpenFile | null =>
  target?.type === 'file' ? { target, creating: false } : null

const byName = (a: ListedEntry, b: ListedEntry) =>
  a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' })

interface ListingQuery {
  taskId: string
  place: Place
  sort: FileSort
  dotfiles: boolean
  setiFiles: boolean
  /** The list is on screen rather than an open file. */
  showing: boolean
}

/** The recent files or a folder's entries, kept fresh while the list shows. */
function useListing({ taskId, place, sort, dotfiles, setiFiles, showing }: ListingQuery): Listing {
  const [state, setState] = useState<Omit<Listing, 'refresh'>>({ entries: null, error: null })
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => {
    setTick((n) => n + 1)
  }, [])

  useEffect(() => {
    if (place.root === FILES_TREE_ROOT) {
      return undefined
    }
    let live = true
    const loading =
      place.root === RECENT
        ? apiGet<RecentFiles>(filesPath(taskId, 'recent', { limit: String(RECENT_LIMIT), seti_files: setiFiles })).then(
            (recent): ListedEntry[] => (sort === 'name' ? recent.files.toSorted(byName) : recent.files),
          )
        : apiGet<FileListing>(
            filesPath(taskId, 'list', { root: place.root, path: place.dir, sort, dotfiles, seti_files: setiFiles }),
          ).then((listing) => listing.entries.map((entry) => ({ ...entry, root: place.root })))
    loading.then(
      (entries) => {
        if (live) {
          setState({ entries, error: null })
        }
      },
      (e: unknown) => {
        if (live) {
          setState({ entries: null, error: errorText(e) })
        }
      },
    )
    return () => {
      live = false
    }
  }, [taskId, place, sort, dotfiles, setiFiles, tick])

  const browsing = showing && place.root !== RECENT && place.root !== FILES_TREE_ROOT
  useFileWatch(browsing ? { taskId, root: place.root, path: place.dir, dotfiles } : null, refresh)
  useEffect(() => {
    if (!showing || place.root !== RECENT) {
      return undefined
    }
    return startPolling(refresh, RECENT_POLL_MS)
  }, [showing, place.root, refresh])

  return { ...state, refresh }
}

function usePanelSearch(taskId: string, dotfiles: boolean, setiFiles: boolean) {
  const search = useFileSearch(taskId, { dotfiles, setiFiles })
  const [resultsShown, setResultsShown] = useState(false)
  const [searching, setSearching] = useState(false)
  const [focusAsks, setFocusAsks] = useState(0)
  const showResults = searching && resultsShown && search.query.trim() !== ''
  const section = useRef<HTMLElement>(null)
  const field = useRef<HTMLInputElement>(null)

  const openSearch = useCallback(() => {
    setSearching(true)
    setFocusAsks((n) => n + 1)
  }, [])
  const closeSearch = () => {
    search.setQuery('')
    setSearching(false)
    setResultsShown(false)
    section.current?.focus()
  }

  useEffect(() => {
    if (focusAsks > 0) {
      field.current?.focus()
      field.current?.select()
    }
  }, [focusAsks])

  useEffect(() => {
    const element = section.current
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && isFindShortcut(e)) {
        e.preventDefault()
        openSearch()
      }
    }
    element?.addEventListener('keydown', onKeyDown)
    return () => {
      element?.removeEventListener('keydown', onKeyDown)
    }
  }, [openSearch])

  return { search, section, field, openSearch, closeSearch, showResults, setResultsShown, searching, setSearching }
}

function fileViews(open: OpenFile | null, results: boolean, changed: boolean) {
  const browsing = open === null && !results
  return {
    browsing,
    listing: browsing && !changed,
    changes: browsing && changed,
    seen: open === null || open.creating ? null : open.target,
  }
}

interface FilesPanelProps {
  taskId: string
  request: FilesRequest
  /** An archived agent's files are shown but not saved. */
  readOnly: boolean
  /** Closes Files from its own bar; none where the frame around it has its own close. */
  onClose?: (() => void) | undefined
}

/** The agent's files: what changed lately or a folder of one of its roots, and one open file. */
export function FilesPanel({ taskId, request, readOnly, onClose }: FilesPanelProps) {
  const panel = useContext(PanelChanges)
  const [changed, setChanged] = useState(false)
  const [roots, setRoots] = useState<FileRoot[]>([])
  const [place, setPlace] = useState<Place>(() => placeOf(request.target))
  const [open, setOpen] = useState<OpenFile | null>(() => fileOf(request.target))
  const [sort, setSort] = useState<FileSort>('recent')
  const [dotfiles, setDotfiles] = useState(false)
  const [setiFiles, setSetiFiles] = useState(storedShowSetiFiles)
  const [naming, setNaming] = useState<NewFileKind | null>(null)
  const [refreshes, setRefreshes] = useState(0)
  const listing = useListing({ taskId, place, sort, dotfiles, setiFiles, showing: open === null })
  const { search, section, field, openSearch, closeSearch, showResults, setResultsShown, searching, setSearching } =
    usePanelSearch(taskId, dotfiles, setiFiles)
  useEffect(() => {
    apiGet<FileRoot[]>(filesPath(taskId, 'roots')).then(setRoots, (e: unknown) => {
      toast.error(errorText(e))
    })
  }, [taskId])

  const go = async (next: Place, file: OpenFile | null): Promise<boolean> => {
    if (!(await mayLeave())) {
      return false
    }
    if (next !== place) {
      setChanged(false)
    }
    setNaming(null)
    setResultsShown(false)
    setPlace(next)
    setOpen(file)
    return true
  }

  const follow = useEffectEvent((next: FilesRequest) => {
    void go(placeOf(next.target), fileOf(next.target))
  })
  const seen = useRef(request.seq)
  useEffect(() => {
    if (request.seq !== seen.current) {
      seen.current = request.seq
      follow(request)
    }
  }, [request])

  const views = fileViews(open, showResults, changed)
  useSeenWhileOpen(taskId, views.seen)

  const root = roots.find((entry) => entry.id === place.root)
  const writableRoot = (id: string) => !readOnly && roots.find((entry) => entry.id === id)?.writable === true
  const openEntry = (entry: ListedEntry) => {
    const target: FileTarget = { root: entry.root, path: entry.path, type: entry.type }
    void go(entry.type === 'dir' ? { root: entry.root, dir: entry.path } : place, fileOf(target))
  }

  /** A picked file opens with the search put away, its query kept for the next Ctrl+F. */
  const pick = ({ line, ...target }: SearchPick) => {
    const file = target.type === 'file' ? { target, creating: false, line } : null
    void go(placeOf(target), file).then((went) => {
      if (went && file !== null) {
        setSearching(false)
      }
    })
  }

  const searchBar = searching && (
    <SearchBar
      search={search}
      field={field}
      onActive={() => {
        setResultsShown(true)
      }}
      onSubmit={() => {
        const first = firstPick(search.result)
        if (first !== null) {
          pick(first)
        }
      }}
      onClose={closeSearch}
    />
  )
  const results = showResults ? <SearchResults search={search} roots={roots} onPick={pick} /> : null

  const view = {
    sort,
    dotfiles,
    setiFiles,
    setSort,
    setDotfiles,
    setSetiFiles: (show: boolean) => {
      storeShowSetiFiles(show)
      setSetiFiles(show)
    },
  }

  return (
    <section
      ref={section}
      aria-label="Files"
      {...PANEL}
      tabIndex={-1}
      className="flex h-full min-h-0 flex-col bg-background outline-none"
    >
      {open === null && (
        <>
          {searchBar}
          <FilesToolbar
            changed={changed}
            onChanged={() => {
              setNaming(null)
              setChanged(true)
              closeSearch()
              panel?.state.refresh()
            }}
            roots={roots}
            root={place.root}
            view={view}
            searching={searching}
            newFile={writableRoot(place.root) && <NewFileButton onPick={setNaming} />}
            onRoot={(next) => void go({ root: next, dir: '' }, null)}
            onSearch={(show) => {
              if (show) {
                openSearch()
              } else {
                closeSearch()
              }
            }}
            onRefresh={() => {
              panel?.state.refresh()
              listing.refresh()
              setRefreshes((n) => n + 1)
            }}
            onClose={onClose}
          />
          {views.listing && <PinnedFiles taskId={taskId} onOpen={openEntry} />}
          {!changed && (
            <Breadcrumb
              root={root}
              dir={place.dir}
              onGo={(dir) => {
                void go({ root: place.root, dir }, null).then(() => {
                  if (dir === '') {
                    // The folder row leaves at the top, so keep focus in the panel rather than on body.
                    section.current?.focus()
                  }
                })
              }}
            />
          )}
          {views.changes && <ChangedFiles onPick={(target) => void go(place, fileOf(target))} />}
          {naming !== null && (
            <NewFileForm
              extension={naming.extension}
              onCancel={() => {
                setNaming(null)
              }}
              onCreate={(name) => {
                const path = place.dir === '' ? name : `${place.dir}/${name}`
                void go(place, { target: { root: place.root, path, type: 'file' }, creating: true })
              }}
            />
          )}
          {results}
        </>
      )}
      <div className={showResults && open === null ? 'hidden' : 'contents'}>
        <BrowseBody
          taskId={taskId}
          listing={listing}
          roots={roots}
          place={place.root}
          hidden={!views.listing}
          tree={{ dotfiles, setiFiles, refreshes }}
          onOpen={openEntry}
        />
        {open !== null && (
          <FileViewer
            key={`${open.target.root}:${open.target.path}`}
            taskId={taskId}
            file={open}
            writable={writableRoot(open.target.root)}
            dotfiles={dotfiles}
            finding={
              <>
                {searchBar}
                {results}
              </>
            }
            covered={results !== null}
            end={
              <>
                <FileDiffButton target={open.target} />
                <CloseFiles onClose={onClose} />
              </>
            }
            onBack={() => void go(place, null)}
            onCreated={() => {
              setOpen({ ...open, creating: false })
            }}
          />
        )}
      </div>
      {views.browsing && <BranchFooter />}
    </section>
  )
}
