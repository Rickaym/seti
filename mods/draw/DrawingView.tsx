import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ModFileSave, UiModApi } from '@seti/mod-api'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ChangedBar, FailedBar } from './DrawingBars.js'
import { CanvasContext, type Drawn } from './canvas-context.js'
import { canvasElements, canvasFiles, fileList, sceneOf, unsavedStore, type ExcalidrawLib } from './canvas-scene.js'
import { DrawingDoc } from './drawing-doc.js'
import { parseScene, serializeScene, type Scene } from './scene.js'

const SAVE_DELAY_MS = 1000
const RETRY_MS = 5000

/** The canvas shows no background of its own, so Seti's own background shows through it. */
const CANVAS_STATE = { viewBackgroundColor: 'transparent' }

const UI_OPTIONS = {
  canvasActions: {
    changeViewBackgroundColor: false,
    clearCanvas: true,
    export: false as const,
    loadScene: false,
    saveAsImage: false,
    saveToActiveFile: false,
    toggleTheme: false,
  },
  tools: { image: true },
}

/** One drawing the canvas draws: a file in an agent's folder or one of the user's own. */
interface CanvasSource {
  /** Names the drawing for this browser's unsaved copy; a new key starts a new canvas. */
  key: string
  name: string
  text: string | null
  hash: string | null
  save: ModFileSave | null
  dark: boolean
}

/** One DrawingDoc for the drawing while it shows, saving with the latest save it was given. */
function useDoc(api: UiModApi, props: CanvasSource): DrawingDoc {
  const [doc] = useState(
    () =>
      new DrawingDoc({
        writable: props.save !== null,
        unsaved: unsavedStore(props.key),
        delayMs: SAVE_DELAY_MS,
        retryMs: RETRY_MS,
        errorText: api.kit.errorText,
      }),
  )
  useEffect(() => {
    doc.setSave(props.save)
  }, [doc, props.save])
  useEffect(() => {
    doc.attach()
    const flush = () => {
      void doc.flush()
    }
    const hidden = () => {
      if (document.visibilityState === 'hidden') {
        flush()
      }
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', hidden)
      flush()
      doc.detach()
    }
  }, [doc])
  return doc
}

interface CanvasProps {
  api: UiModApi
  lib: ExcalidrawLib
  file: CanvasSource
  first: Scene
  doc: DrawingDoc
  actions: ReactNode
}

/** The Excalidraw canvas of one drawing, kept in step with where it is kept both ways. */
function Canvas({ api, lib, file, first, doc, actions }: CanvasProps) {
  const { Excalidraw, MainMenu, WelcomeScreen } = lib
  const [canvas, setCanvas] = useState<ExcalidrawImperativeAPI | null>(null)
  const [full, setFull] = useState(false)
  const [count, setCount] = useState<number | null>(null)
  const scene = useRef(first)
  const shownVersion = useRef<number | null>(null)
  const show = useCallback(
    (text: string) => {
      const parsed = parseScene(text)
      if (canvas === null || !parsed.ok) {
        return
      }
      scene.current = parsed.scene
      shownVersion.current = null
      canvas.addFiles(fileList(canvasFiles(parsed.scene)))
      canvas.updateScene({
        elements: canvasElements(lib, parsed.scene.elements),
        captureUpdate: lib.CaptureUpdateAction.NEVER,
      })
      const { history } = canvas as { history: { clear: () => void } }
      history.clear()
    },
    [canvas, lib],
  )
  useEffect(() => {
    canvas?.scrollToContent(undefined, { fitToContent: true, viewportZoomFactor: 0.9 })
  }, [canvas])
  useEffect(() => {
    if (canvas !== null && file.text !== null && doc.incoming(file.text, file.hash) === 'load') {
      show(file.text)
    }
  }, [canvas, doc, file.text, file.hash, show])
  const onChange = (elements: readonly ExcalidrawElement[], _state: unknown, files: BinaryFiles) => {
    setCount(elements.filter((element) => !element.isDeleted).length)
    const version = lib.hashElementsVersion(elements)
    if (shownVersion.current === null || version === shownVersion.current) {
      shownVersion.current = version
      return
    }
    shownVersion.current = version
    scene.current = sceneOf(scene.current, elements, files)
    doc.edit(serializeScene(scene.current))
  }
  const drawn: Drawn = {
    scene: () =>
      canvas === null ? scene.current : sceneOf(scene.current, canvas.getSceneElements(), canvas.getFiles()),
    flush: async () => doc.flush(),
  }
  return (
    <div
      data-drawing=""
      {...api.panels.markers.CHORDS_FIRST}
      className={api.kit.cn('seti-draw flex min-h-0 flex-col', full ? 'fixed inset-0 z-50 bg-background' : 'h-full')}
    >
      <CanvasContext value={{ drawn, full, setFull }}>{actions}</CanvasContext>
      <DocBars api={api} doc={doc} onReload={show} />
      {count !== null && (
        <p className="sr-only" data-element-count="">
          {count === 1 ? '1 element' : `${String(count)} elements`}
        </p>
      )}
      <div className="relative min-h-0 flex-1 bg-background">
        <Excalidraw
          excalidrawAPI={setCanvas}
          initialData={{
            elements: canvasElements(lib, first.elements),
            files: canvasFiles(first),
            appState: CANVAS_STATE,
            scrollToContent: true,
          }}
          onChange={onChange}
          theme={file.dark ? 'dark' : 'light'}
          viewModeEnabled={file.save === null}
          UIOptions={UI_OPTIONS}
          aiEnabled={false}
          validateEmbeddable={false}
          name={file.name}
        >
          <MainMenu>
            <MainMenu.DefaultItems.ClearCanvas />
            <MainMenu.DefaultItems.Help />
          </MainMenu>
          <WelcomeScreen>
            <WelcomeScreen.Hints.ToolbarHint />
            <WelcomeScreen.Hints.HelpHint />
          </WelcomeScreen>
        </Excalidraw>
      </div>
    </div>
  )
}

/** Says when saves fail, and offers Reload or Keep when the file changed under unsaved work. */
function DocBars({ api, doc, onReload }: { api: UiModApi; doc: DrawingDoc; onReload: (text: string) => void }) {
  const state = useSyncExternalStore(doc.subscribe, doc.get)
  if (state.status === 'failed') {
    return <FailedBar reason={state.failure ?? ''} />
  }
  if (state.status !== 'changed') {
    return null
  }
  return (
    <ChangedBar
      api={api}
      canKeep={doc.canKeep()}
      onReload={() => {
        const text = doc.takeTheirs()
        if (text !== null) {
          onReload(text)
        }
      }}
      onKeep={() => void doc.keepMine()}
    />
  )
}

interface DrawingCanvasProps {
  api: UiModApi
  lib: ExcalidrawLib
  source: CanvasSource
  actions: ReactNode
}

/** A drawing: the canvas, or why its text is not a drawing. */
function DrawingOf({ api, lib, source, actions }: DrawingCanvasProps) {
  const doc = useDoc(api, source)
  const [opened] = useState(() => parseScene(doc.open(source.text ?? '', source.hash)))
  if (!opened.ok) {
    return (
      <p role="alert" className="p-4 text-sm text-destructive">
        This is not a drawing Seti can open. {opened.reason}.
      </p>
    )
  }
  return <Canvas api={api} lib={lib} file={source} first={opened.scene} doc={doc} actions={actions} />
}

/** One drawing on a canvas, started afresh whenever the source names another drawing. */
export function DrawingCanvas(props: DrawingCanvasProps) {
  return <DrawingOf key={props.source.key} {...props} />
}
