import type { ModFileSave, UiModApi } from '@seti/mod-api'
import { ArrowLeft, FolderInput, Send } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { ActionBar, BarButton, ExportMenu, FullToggle, SendDialog } from './DrawingActions.js'
import { DrawingCanvas } from './DrawingView.js'
import { useAgentChoice, type ChosenAgent } from './agent-choice.js'
import { useCanvas } from './canvas-context.js'
import { previewOf, type ExcalidrawLib } from './canvas-scene.js'
import type { DrawingsClient } from './drawings-client.js'
import type { OpenDrawing } from './drawings.js'
import { drawingPrompt, exportName, folderPath } from './names.js'
import { parseScene, serializeScene } from './scene.js'

/** How many names Save to folder tries before it gives up. */
const ATTEMPTS = 20

interface OwnProps {
  api: UiModApi
  lib: ExcalidrawLib
  client: DrawingsClient
  id: string
}

/** Writes a copy of the drawing under docs/ in the agent's folder, and offers to open it there. */
async function saveToFolder(api: UiModApi, agent: ChosenAgent, name: string, text: string): Promise<void> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const place = await api.agents.createFile(agent.id, folderPath(name, attempt), text)
    if (place !== null) {
      api.kit.toast(`Saved a copy as ${place.path} for ${agent.title}`, {
        action: {
          label: 'Open',
          onClick: () => {
            api.agents.openFile(place)
          },
        },
      })
      return
    }
  }
  throw new Error('Every name for this drawing is taken in that folder')
}

/** A save that also refreshes the list's preview of the drawing. */
function useOwnSave(lib: ExcalidrawLib, client: DrawingsClient, id: string): ModFileSave {
  return useMemo(
    () => async (text: string, base: string | null) => {
      const parsed = parseScene(text)
      const preview = parsed.ok ? await previewOf(lib, parsed.scene).catch(() => null) : null
      return client.save(id, text, base, preview)
    },
    [lib, client, id],
  )
}

/** The bar over one of the user's drawings: back to the list, send, save to a folder, export. */
function OwnActions({ api, lib, client, drawing }: OwnProps & { drawing: OpenDrawing }) {
  const { drawn, full, setFull: onFull } = useCanvas()
  const [sending, setSending] = useState<ChosenAgent | null>(null)
  const sendTo = useAgentChoice(api, 'The drawing goes to this agent as a picture in its chat.')
  const saveTo = useAgentChoice(api, "A copy goes under docs/ in this agent's folder, for it to read or edit.")
  const back = (
    <BarButton
      api={api}
      label="All drawings"
      hint="Back to the list of drawings"
      onClick={() => {
        client.show(null)
      }}
    >
      <ArrowLeft />
    </BarButton>
  )
  return (
    <ActionBar
      start={
        <>
          {back}
          <span className="min-w-0 truncate text-sm font-medium">{drawing.name}</span>
        </>
      }
    >
      <BarButton
        api={api}
        label="Send to agent"
        hint="Send a picture of it to an agent's chat"
        onClick={() => {
          sendTo.choose(setSending)
        }}
      >
        <Send />
      </BarButton>
      <BarButton
        api={api}
        label="Save to agent's folder"
        hint="Save a copy as an .excalidraw file an agent can edit"
        onClick={() => {
          saveTo.choose((agent) => {
            void drawn
              .flush()
              .then(async () => saveToFolder(api, agent, drawing.name, serializeScene(drawn.scene())))
              .catch((e: unknown) => {
                api.kit.fail('Could not save the copy', api.kit.errorText(e))
              })
          })
        }}
      >
        <FolderInput />
      </BarButton>
      <ExportMenu api={api} lib={lib} drawn={drawn} name={drawing.name} />
      <FullToggle api={api} full={full} onFull={onFull} />
      {sendTo.picker}
      {saveTo.picker}
      {sending !== null && (
        <SendDialog
          api={api}
          lib={lib}
          drawn={drawn}
          agent={sending}
          picture={exportName(drawing.name, 'png')}
          prompt={(note, picture) => drawingPrompt(note, drawing.name, picture)}
          onClose={() => {
            setSending(null)
          }}
        />
      )}
    </ActionBar>
  )
}

/** One of the user's drawings, loaded from the mod's store and saved back as it changes. */
export function OwnDrawing(props: OwnProps) {
  const { api, lib, client, id } = props
  const [drawing, setDrawing] = useState<OpenDrawing | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const theme = api.app.useTheme()
  const save = useOwnSave(lib, client, id)
  useEffect(() => {
    let live = true
    client.open(id).then(
      (opened) => {
        if (live) {
          setDrawing(opened)
        }
      },
      (e: unknown) => {
        if (live) {
          setFailure(api.kit.errorText(e))
        }
      },
    )
    return () => {
      live = false
    }
  }, [api, client, id])
  if (failure !== null) {
    return <p className="p-4 text-sm text-destructive">{failure}</p>
  }
  if (drawing === null) {
    return <p className="p-4 text-sm text-muted-foreground">Loading...</p>
  }
  const source = {
    key: `own/${id}`,
    name: drawing.name,
    text: drawing.text,
    hash: drawing.hash,
    save,
    dark: theme.dark,
  }
  return <DrawingCanvas api={api} lib={lib} source={source} actions={<OwnActions {...props} drawing={drawing} />} />
}
