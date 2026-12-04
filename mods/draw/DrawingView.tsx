import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ModFileViewProps, UiModApi } from '@seti/mod-api'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { DrawingActions, type Drawn } from './DrawingActions.js'
import { ChangedBar, FailedBar } from './DrawingBars.js'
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
  tools: { image: false },
}

/** One DrawingDoc for the file while it shows, saving with the viewer's latest save. */
function useDoc(api: UiModApi, props: ModFileViewProps): DrawingDoc {
  const [doc] = useState(
    () =>
      new DrawingDoc({
        writable: props.save !== null,
        unsaved: unsavedStore(props.place),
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
  file: ModFileViewProps
  first: Scene
  doc: DrawingDoc
}

/** The Excalidraw canvas of one drawing, kept in step with the file both ways. */
function Canvas({ api, lib, file, first, doc }: CanvasProps) {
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
      <DrawingActions api={api} lib={lib} place={file.place} drawn={drawn} full={full} onFull={setFull} />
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
          theme={file.theme.dark ? 'dark' : 'light'}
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

/** A drawing file: the canvas, or why the file is not a drawing. */
function DrawingFile({ api, lib, file }: { api: UiModApi; lib: ExcalidrawLib; file: ModFileViewProps }) {
  const doc = useDoc(api, file)
  const [opened] = useState(() => parseScene(doc.open(file.text ?? '', file.hash)))
  if (!opened.ok) {
    return (
      <p role="alert" className="p-4 text-sm text-destructive">
        This file is not a drawing Seti can open. {opened.reason}. Source shows its text.
      </p>
    )
  }
  return <Canvas api={api} lib={lib} file={file} first={opened.scene} doc={doc} />
}

/** The viewer of one .excalidraw file, with Seti's kit and the library once both have loaded. */
export function DrawingViewer({ api, lib, file }: { api: UiModApi; lib: ExcalidrawLib; file: ModFileViewProps }) {
  return (
    <DrawingFile key={`${file.place.agent}/${file.place.root}/${file.place.path}`} api={api} lib={lib} file={file} />
  )
}
