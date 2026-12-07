import { EXTENSION } from '@any-listen/common/constants'
import { randomUUID } from '@any-listen/nodejs'
import { createSimpleLogcat } from '@any-listen/nodejs/logs'
import { createMessage2Call } from 'message2call'

import { extensionEvent } from '@any-listen/app/modules/worker/extensionService/event'
import { createExposeObject } from '@any-listen/app/modules/worker/extensionService/vm/hostContext/apis/exposeFuncs'
import { clearExtensionTimeout, clear_timeout, set_timeout } from '@any-listen/app/modules/worker/extensionService/vm/hostContext/hostFuncs'
import { contextState, type VMState } from '@any-listen/app/modules/worker/extensionService/vm/hostContext/state'
import { callbackRegistration, createContext as createVmContext, destroyContext as disposeVmContext, type VmContext } from '@porting/shims/vm'

type MessageHandler = (key: string, data: unknown) => void

export const createContext = async (extension: AnyListen.Extension.Extension): Promise<VMState> => {
  const { id } = extension
  const key = randomUUID()
  const logcat = await createSimpleLogcat(extension.dataDirectory, EXTENSION.logFileName)
  const exposeObj = createExposeObject(extension, logcat)
  let receiveMessage: MessageHandler | undefined
  let receiveTimeout: ((id: string) => void) | undefined
  let ready = false
  let closed = false
  const pendingMessages: unknown[] = []

  const deliver = (data: unknown) => {
    if (closed) return
    try {
      receiveMessage?.(key, data)
    } catch (error) {
      closed = true
      // The callback can fail during re-entry. Let the stack unwind before freeing QuickJS.
      queueMicrotask(() => {
        if (contextState.vmContexts.get(id) !== state) return
        const message = (error as Error).message
        extension.loaded = false
        extension.errorMessage = message
        extensionEvent.stoping(id)
        void destroyContext(id).catch(console.error)
        extensionEvent.loadError(id, message)
      })
    }
  }
  const msg2call = createMessage2Call<VMState['preloadFuncs']>({
    exposeObj,
    isSendErrorStack: true,
    timeout: 0,
    sendMessage(data) {
      if (closed) return
      if (ready) deliver(data)
      else pendingMessages.push(data)
    },
  })

  const handleTimeout = (timerId: string) => {
    if (closed) return
    try {
      receiveTimeout?.(timerId)
    } catch (error) {
      clear_timeout(id, timerId)
      console.error(`[extension ${id}] timer callback failed`, error)
    }
  }
  const sandbox = {
    onmessage: callbackRegistration((channel: string, handler: MessageHandler) => {
      if (channel !== key) throw new Error('host call illegal')
      receiveMessage = handler
      if (ready) return
      // env_setup still has to finish initializing the preload message peer.
      queueMicrotask(() => {
        if (closed || ready) return
        ready = true
        for (const data of pendingMessages.splice(0)) deliver(data)
      })
    }, 1),
    postmessage(channel, data) {
      if (channel !== key) throw new Error('host call illegal')
      if (!closed) msg2call.message(data)
    },
    vmFeature: {
      timer: {
        set_timeout(timerId, type, ms) {
          if (!closed) set_timeout(id, timerId, type, ms, () => handleTimeout(timerId))
        },
        clear_timeout(timerId) {
          clear_timeout(id, timerId)
        },
        ontrigger_timeout: callbackRegistration((handler: (id: string) => void) => { receiveTimeout = handler }, 0),
      },
    },
  } satisfies AnyListen.ExtensionVM.VMContext
  const state: VMState = {
    extension,
    key,
    vmContext: createVmContext(sandbox, { codeGeneration: { strings: false, wasm: false } }) as unknown as VMState['vmContext'],
    preloadFuncs: msg2call.remote,
    unsubscribeEvents: [() => {
      closed = true
      receiveMessage = receiveTimeout = undefined
      pendingMessages.length = 0
      msg2call.destroy()
    }],
    logcat: exposeObj.logcat,
    handleTimeout,
  }
  contextState.vmContexts.set(id, state)
  return state
}

export async function destroyContext(id: string): Promise<void> {
  clearExtensionTimeout(id)
  const state = contextState.vmContexts.get(id)
  if (!state) return
  contextState.vmContexts.delete(id)
  const failures: unknown[] = []
  for (const unsubscribe of state.unsubscribeEvents.splice(0)) {
    try { unsubscribe() } catch (error) { failures.push(error) }
  }
  try { disposeVmContext(state.vmContext as unknown as VmContext) } catch (error) { failures.push(error) }
  if (failures.length) throw new AggregateError(failures, `extension ${id} cleanup failed`)
}
