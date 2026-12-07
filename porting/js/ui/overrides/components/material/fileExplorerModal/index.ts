import { mount, tick, unmount, type Component } from 'svelte'

import { closeMessageBoxEvent } from '@ui/shared/ipc/app/event'
import type { FileExplorerOptions, FileSaveOptions } from '@ui/components/material/fileExplorerModal/shared'

type DialogProps<Result> = { onafterleave: () => void; onsubmit: (result: Result) => void }
type DialogInstance<Options> = { show: (options: Options) => Promise<void> }

function showFileDialog<Options extends { key?: string }, Result>(
  options: Options,
  canceled: Result,
  load: () => Promise<{ default: unknown }>,
) {
  return new Promise<Result>((resolve, reject) => {
    let app: DialogInstance<Options> | undefined
    let settled = false
    const settle = () => {
      if (settled) return false
      settled = true
      unsubscribe?.()
      return true
    }
    const dispose = (outro = false) => {
      if (!app) return
      const instance = app
      app = undefined
      void unmount(instance, { outro })
    }
    const unsubscribe = options.key === undefined ? undefined : closeMessageBoxEvent.on((key) => {
      if (key !== options.key || !settle()) return
      resolve(canceled)
      dispose(true)
    })

    void load().then(async ({ default: App }) => {
      if (settled) return
      app = mount(App as Component<DialogProps<Result>, DialogInstance<Options>>, {
        target: document.getElementById('root')!,
        props: {
          onafterleave() {
            if (settle()) resolve(canceled)
            dispose()
          },
          onsubmit(result) {
            if (settle()) resolve(result)
          },
        },
      })
      await tick()
      if (!settled) await app?.show(options)
    }).catch((error: unknown) => {
      if (settle()) reject(error)
      dispose()
    })
  })
}

export const showFileExplorerModal = (options: FileExplorerOptions) =>
  showFileDialog<FileExplorerOptions, AnyListen.OpenDialogResult>(
    options,
    { canceled: true, filePaths: [] },
    () => import('@ui/components/material/fileExplorerModal/Open.svelte'),
  )

export const showFileSaveModal = (options: FileSaveOptions) =>
  showFileDialog<FileSaveOptions, AnyListen.SaveDialogResult>(
    options,
    { canceled: true, filePath: '' },
    () => import('@porting/ui/overrides/components/material/fileExplorerModal/Save.svelte'),
  )
