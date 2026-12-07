import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'

import { extensionEvent } from '@/app/modules/extension'
import { socketEvent } from '@/modules/ipc/event'
import { getSockets, type ServerSocketWinMain } from '@porting/host/modules/ipc/websocket'

type Request = {
  extensionId: string
  show: (socket: ServerSocketWinMain) => Promise<unknown>
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
}

const pending = new Map<string, Request>()
let active: { key: string; socket: ServerSocketWinMain } | undefined
let listening = false

function finish(key: string, request: Request) {
  if (pending.get(key) !== request) return false
  pending.delete(key)
  if (active?.key === key) {
    const { socket } = active
    active = undefined
    void socket.remote.closeMessageBox(key).catch(console.error)
  }
  return true
}

function cancel(key: string, error: Error) {
  const request = pending.get(key)
  if (request && finish(key, request)) request.reject(error)
}

function showNext() {
  if (active) return
  const next = pending.entries().next()
  const socket = getSockets().reverse().find((client) => client.winType === 'main' && client.isInited)
  if (next.done || !socket) return

  const [key, request] = next.value
  active = { key, socket }
  void Promise.resolve().then(() => {
    if (pending.get(key) === request) return request.show(socket)
  }).then((value) => {
    if (finish(key, request)) request.resolve(value)
  }, (error: unknown) => {
    if (finish(key, request)) request.reject(error)
  }).finally(showNext)
}

function listen() {
  if (listening) return
  listening = true
  // Android's UI connects over MessagePort and signals readiness through this event.
  socketEvent.on('new_socket_inited', showNext)
  extensionEvent.on('extensionEvent', (event) => {
    if (event.action !== 'stoping') return
    for (const [key, request] of pending) {
      if (request.extensionId === event.data) cancel(key, new Error('Extension is stopping'))
    }
    showNext()
  })
}

export const boxTools = {
  async showBox<T>(key: string, extensionId: string, _sync: boolean, show: (socket: ServerSocketWinMain) => Promise<T>): Promise<T> {
    listen()
    if (pending.has(key)) throw new Error(`Duplicated message box key: ${key}`)
    return new Promise<T>((resolve, reject) => {
      pending.set(key, { extensionId, show, resolve: (value) => resolve(value as T), reject })
      showNext()
    })
  },
  closeBox(key: string) {
    cancel(key, new Error(CANCELED_ERROR_MSG))
    showNext()
  },
}
