import type { ModFileViewProps, UiModApi } from '@seti/mod-api'
import { CopyPlus, Send } from 'lucide-react'
import { useState } from 'react'
import { ActionBar, BarButton, ExportMenu, FullToggle, SendDialog } from './DrawingActions.js'
import { DrawingCanvas } from './DrawingView.js'
import { useCanvas } from './canvas-context.js'
import type { ExcalidrawLib } from './canvas-scene.js'
import type { DrawingsClient } from './drawings-client.js'
import { exportName, filePrompt, nameOfPath } from './names.js'
import { serializeScene } from './scene.js'

interface FileParts {
  api: UiModApi
  lib: ExcalidrawLib
  client: DrawingsClient
  file: ModFileViewProps
}

/** The bar over a drawing file: send it to its agent, copy it to the user's drawings, export. */
function FileActions({ api, lib, client, file }: FileParts) {
  const { drawn, full, setFull: onFull } = useCanvas()
  const [sending, setSending] = useState(false)
  const agent = api.agents.useList().find((task) => task.id === file.place.agent)
  const name = nameOfPath(file.place.path)
  const copy = async () => {
    try {
      await drawn.flush()
      await client.create({ name, text: serializeScene(drawn.scene()) })
      api.kit.succeed(`Saved a copy to your drawings as ${name}`)
    } catch (e) {
      api.kit.fail('Could not save the copy', api.kit.errorText(e))
    }
  }
  return (
    <ActionBar>
      <BarButton
        api={api}
        label="Send to agent"
        hint="Send a picture of it to this agent, with its path"
        onClick={() => {
          setSending(true)
        }}
      >
        <Send />
      </BarButton>
      <BarButton
        api={api}
        label="Save to my drawings"
        hint="Save a copy among your own drawings"
        onClick={() => void copy()}
      >
        <CopyPlus />
      </BarButton>
      <ExportMenu api={api} lib={lib} drawn={drawn} name={name} />
      <FullToggle api={api} full={full} onFull={onFull} />
      {sending && (
        <SendDialog
          api={api}
          lib={lib}
          drawn={drawn}
          agent={{ id: file.place.agent, title: agent?.title ?? 'the agent' }}
          picture={exportName(file.place.path, 'png')}
          prompt={(note, picture) => filePrompt(note, file.place, picture)}
          onClose={() => {
            setSending(false)
          }}
        />
      )}
    </ActionBar>
  )
}

/** A `.excalidraw` file in an agent's folder, drawn in Files and saved back to the file. */
export function FileDrawing(props: FileParts) {
  const { api, lib, file } = props
  const { agent, root, path } = file.place
  const source = {
    key: `file/${agent}/${root}/${path}`,
    name: file.name,
    text: file.text,
    hash: file.hash,
    save: file.save,
    dark: file.theme.dark,
  }
  return <DrawingCanvas api={api} lib={lib} source={source} actions={<FileActions {...props} />} />
}
