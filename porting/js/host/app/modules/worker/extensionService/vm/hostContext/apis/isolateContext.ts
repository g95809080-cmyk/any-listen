import fs from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'

import { EXTENSION } from '@any-listen/common/constants'
import { generateId } from '@any-listen/common/utils'
import { joinPath, normalizePath } from '@any-listen/nodejs'
import { destroyContext as disposeVmContext, type VmContext } from '@porting/shims/vm'

import { sendIsolateContextMessage } from '@any-listen/app/modules/worker/extensionService/vm/hostContext/preloadFuncs'
import { contextState } from '@any-listen/app/modules/worker/extensionService/vm/hostContext/state'

interface IsolateContextObject {
  onmessage(message: string): void
  tiggerTimeout(id: string, type: 'timeout' | 'interval'): void
}

const handleCreateIsolateFuncs = (extension: AnyListen.Extension.Extension) => {
  const MAX_ISOLATE_CONTEXTS = 5

  const timeouts = new Map<string, Map<string, ['timeout' | 'interval', NodeJS.Timeout]>>()
  const DIR_PREFIXES = [EXTENSION.storageDirPrefix, EXTENSION.extensionDirPrefix] as const
  const isolateContexts = new Map<
    string,
    {
      context: vm.Context
      contextObj: IsolateContextObject
    }
  >()
  const getIsolateContextInfo = (contextId: string) => {
    const contextInfo = isolateContexts.get(contextId)
    if (!contextInfo) {
      throw new Error(`Isolate context with id ${contextId} not found for extension ${extension.id}`)
    }
    return contextInfo
  }
  let isListeningDestroyedEvent = false
  const clearContextTimeouts = (contextId: string) => {
    const contextTimeouts = timeouts.get(contextId)
    if (!contextTimeouts) return
    contextTimeouts.forEach((timeout) => {
      switch (timeout[0]) {
        case 'timeout':
          clearTimeout(timeout[1])
          break
        case 'interval':
          clearInterval(timeout[1])
          break
      }
    })
    contextTimeouts.clear()
    timeouts.delete(contextId)
  }
  const onExtensionDestroyed = () => {
    if (timeouts.size) {
      for (const id of timeouts.keys()) clearContextTimeouts(id)
    }
    for (const { context } of isolateContexts.values()) disposeVmContext(context as unknown as VmContext)
    isolateContexts.clear()
  }
  const listenDestroyedEvent = () => {
    if (isListeningDestroyedEvent) return
    const vmState = contextState.vmContexts.get(extension.id)
    if (!vmState) throw new Error(`Extension context not found for ${extension.id}`)
    isListeningDestroyedEvent = true
    vmState.unsubscribeEvents.push(onExtensionDestroyed)
  }
  return {
    async createIsolateContext() {
      if (isolateContexts.size >= MAX_ISOLATE_CONTEXTS) {
        throw new Error(`Maximum number of isolate contexts (${MAX_ISOLATE_CONTEXTS}) reached for extension ${extension.id}`)
      }
      listenDestroyedEvent()
      const id = generateId()
      const contextId = id
      const context = vm.createContext(
        {
          hostObj: {
            onmessage(message: string) {
              if (typeof message !== 'string') throw new Error('Illegal message type')
              sendIsolateContextMessage(extension.id, id, message)
            },
            runTimeout(timerId: string, type: 'timeout' | 'interval', delay: number) {
              if (delay < 0) delay = 0
              if (delay > 0x7fffffff) delay = 0x7fffffff
              let contextTimeouts = timeouts.get(contextId)
              if (!contextTimeouts) {
                contextTimeouts = new Map()
                timeouts.set(contextId, contextTimeouts)
              }
              if (contextTimeouts.size >= 1000) {
                throw new Error('Maximum number of timeouts (1000) reached')
              }
              const trigger = () => {
                try {
                  isolateContexts.get(contextId)?.contextObj.tiggerTimeout(timerId, type)
                } catch (error) {
                  if (type === 'interval') {
                    clearInterval(timeout)
                    contextTimeouts.delete(timerId)
                    if (!contextTimeouts.size) timeouts.delete(contextId)
                  }
                  console.error(`[extension ${extension.id}] isolate timer callback failed`, error)
                }
              }
              let timeout: NodeJS.Timeout
              switch (type) {
                case 'timeout':
                  timeout = setTimeout(() => {
                    contextTimeouts.delete(timerId)
                    if (!contextTimeouts.size) timeouts.delete(contextId)
                    trigger()
                  }, delay)
                  contextTimeouts.set(timerId, ['timeout', timeout])
                  break
                case 'interval':
                  timeout = setInterval(trigger, delay)
                  contextTimeouts.set(timerId, ['interval', timeout])
                  break
              }
            },
            clearTimeout(timerId: string) {
              const contextTimeouts = timeouts.get(contextId)
              if (!contextTimeouts) return
              const timeout = contextTimeouts.get(timerId)
              if (!timeout) return
              switch (timeout[0]) {
                case 'timeout':
                  clearTimeout(timeout[1])
                  break
                case 'interval':
                  clearInterval(timeout[1])
                  break
              }
              contextTimeouts.delete(timerId)
              if (!contextTimeouts.size) timeouts.delete(contextId)
            },
          },
        },
        {
          codeGeneration: {
            strings: false,
            wasm: false,
          },
          name: `isolate-${extension.id}.${id}.js`,
        }
      )
      try {
        vm.runInContext(
        `(() => {
          const hostObj = globalThis.hostObj
          delete globalThis.hostObj
          globalThis.postMessage = (message) => {
            hostObj.onmessage(JSON.stringify(message))
          }

          const timeouts = new Map()
          let handleMessage

          const contextObj = {
            onmessage: (message) => {
              message = JSON.parse(message)
              if (!handleMessage) return
              try {
                handleMessage(message)
              } catch {}
            },
            tiggerTimeout: (id, type) => {
              const timeout = timeouts.get(id)
              if (timeout) {
                if (type == 'timeout') timeouts.delete(id)
                try {
                  timeout()
                } catch {}
              }
            },
          }
          globalThis.contextObj = contextObj
          globalThis.onmessage = (listener) => {
            if (typeof listener !== 'function') {
              throw new TypeError('onmessage listener must be a function')
            }
            handleMessage = listener
            return () => {
              if (handleMessage === listener) handleMessage = undefined
            }
          }

          globalThis.setTimeout = (func, delay = 0) => {
            if (typeof func !== 'function') {
              throw new TypeError('setTimeout callback must be a function')
            }
            if (typeof delay !== 'number') {
              throw new TypeError('setTimeout delay must be a number')
            }
            const id = Math.random().toString(36).slice(2)
            timeouts.set(id, func)
            hostObj.runTimeout(id, 'timeout', delay)
            return id
          }
          globalThis.setInterval = (func, delay = 0) => {
            if (typeof func !== 'function') {
              throw new TypeError('setInterval callback must be a function')
            }
            if (typeof delay !== 'number') {
              throw new TypeError('setInterval delay must be a number')
            }
            const id = Math.random().toString(36).slice(2)
            timeouts.set(id, func)
            hostObj.runTimeout(id, 'interval', delay)
            return id
          }
          globalThis.clearTimeout = (id) => {
            if (typeof id !== 'string' || !timeouts.has(id)) return
            timeouts.delete(id)
            hostObj.clearTimeout(id)
          }
          globalThis.clearInterval = globalThis.clearTimeout
        })()`,
          context,
          { timeout: 10_000 },
        )
        const contextObj: IsolateContextObject = context.contextObj
        vm.runInContext('delete globalThis.contextObj', context)
        isolateContexts.set(id, { context, contextObj })
      } catch (error) {
        clearContextTimeouts(id)
        disposeVmContext(context as unknown as VmContext)
        throw error
      }
      return id
    },
    async sendMessageToIsolateContext(contextId: string, message: string) {
      if (typeof message !== 'string') throw new Error('Illegal message type')
      const contextInfo = getIsolateContextInfo(contextId)
      contextInfo.contextObj.onmessage(message)
    },
    async runInIsolateContext(contextId: string, code: string) {
      const contextInfo = getIsolateContextInfo(contextId)
      vm.runInContext(code, contextInfo.context, {
        timeout: 10_000,
      })
    },
    async runFileInIsolateContext(contextId: string, filePath: string) {
      getIsolateContextInfo(contextId)
      const pathMap = {
        [EXTENSION.storageDirPrefix]: joinPath(extension.dataDirectory, EXTENSION.storageDirName),
        [EXTENSION.extensionDirPrefix]: extension.directory,
      } as const
      filePath = path.normalize(filePath)
      let baseDir = ''
      for (const prefix of DIR_PREFIXES) {
        if (filePath.startsWith(prefix + path.sep)) {
          baseDir = pathMap[prefix]
          filePath = joinPath(baseDir, filePath.slice(prefix.length + 1))
          break
        }
      }
      if (!baseDir) {
        baseDir = pathMap[EXTENSION.storageDirPrefix]
        filePath = joinPath(baseDir, filePath)
      }
      const fullPath = normalizePath(filePath)
      if (!fullPath.startsWith(baseDir + path.sep)) throw new Error('Invalid path')
      const code = await fs.readFile(fullPath, 'utf-8')
      vm.runInContext(code, getIsolateContextInfo(contextId).context, {
        timeout: 10_000,
      })
    },
    async destroyIsolateContext(contextId: string) {
      const contextInfo = isolateContexts.get(contextId)
      if (!contextInfo) {
        throw new Error(`Isolate context with id ${contextId} not found for extension ${extension.id}`)
      }
      isolateContexts.delete(contextId)
      clearContextTimeouts(contextId)
      disposeVmContext(contextInfo.context as unknown as VmContext)
    },
  } as const
}

export const createIsolateFuncs = (extension: AnyListen.Extension.Extension) => {
  if (!extension.grant.includes('isolate_context')) {
    return {} as unknown as ReturnType<typeof handleCreateIsolateFuncs>
  }
  return handleCreateIsolateFuncs(extension)
}
