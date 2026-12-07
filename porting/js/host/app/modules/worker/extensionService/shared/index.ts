/**
 * `extensionService/shared` 的 Android 薄包装。
 *
 * 上游 `updateExtensionSettings()` 是两次独立的 `await`：
 * `getConfig()` → 合并补丁 → `saveConfig()`。两个并发请求会读到同一份旧配置，
 * 各自覆盖完整对象，后写者把前一个字段丢掉。Android 的 Store 虽然是内存同步 +
 * 异步落盘，但这个读改写窗口仍存在，因此按扩展 ID 串行调用上游原函数。
 *
 * 队列只解决**同一扩展**的更新顺序；不同扩展各用一条队列，互不阻塞。失败后
 * 下一条仍会继续，不会把整个扩展的配置写入永久卡死。
 *
 * `@any-listen/app/.../shared/index` 是 Vite 的包级别名（直指上游 `source/packages`），
 * 不会命中本文件的相对导入覆写，因此这里拿到的是真正的上游实现。上游源码内部对
 * `./shared` / `../shared` 的引用会命中覆写并进入本包装；当前没有绝对路径形式的
 * `@any-listen/app/.../shared` 导入，避免了两套实例。
 */

export * from '@any-listen/app/modules/worker/extensionService/shared/index'
import { extensionEvent } from '@any-listen/app/modules/worker/extensionService/event'
import {
  loadExtension as loadExtensionRaw,
  stopRunExtension as stopRunExtensionRaw,
  updateExtensionSettings as updateExtensionSettingsRaw,
} from '@any-listen/app/modules/worker/extensionService/shared/index'
import { extensionState } from '@any-listen/app/modules/worker/extensionService/state'
import { contextState } from '@any-listen/app/modules/worker/extensionService/vm/hostContext/state'
import { ports } from '@porting/ports'

import { destroyContext } from '../vm/hostContext'

const loading = new Map<string, Promise<void>>()

export const loadExtension = async (extension: AnyListen.Extension.Extension): Promise<void> => {
  const { id, enabled } = extension
  const existing = loading.get(id)
  if (existing) return existing
  const task = loadExtensionRaw(extension).finally(async () => {
    if (contextState.vmContexts.get(id)?.extension !== extension) return
    if (!extension.loaded) {
      extensionEvent.stoping(id)
      await destroyContext(id)
    } else if (enabled && !extension.enabled) {
      await stopRunExtensionRaw(extension)
    }
  })
  loading.set(id, task)
  try {
    await task
  } finally {
    loading.delete(id)
  }
}

export const stopRunExtension = async (extension: AnyListen.Extension.Extension) => {
  await loading.get(extension.id)
  return stopRunExtensionRaw(extension)
}

let savedExtensionList: { path: string; content: string } | undefined
let extensionListWrite: Promise<void> = Promise.resolve()

export const saveExtensionsSetting = (extensions: AnyListen.Extension.Extension[]): Promise<void> => {
  const path = extensionState.configFilePath
  if (!path) return Promise.resolve()

  const write = extensionListWrite.then(async () => {
    // Read the live list after any previous failed operation has rolled back its changes.
    const content = JSON.stringify(extensions.map(({ id, name, enabled, installedTimestamp, updatedTimestamp, removed, official }) =>
      ({ id, name, enabled, installedTimestamp, updatedTimestamp, removed, official }) satisfies AnyListen.Extension.Setting
    ))
    if (savedExtensionList?.path === path && savedExtensionList.content === content) return

    await ports.fs.writeFileAtomic(path, new TextEncoder().encode(content))
    savedExtensionList = { path, content }
  })
  extensionListWrite = write.catch(() => {})
  return write
}

const updateQueues = new Map<string, Promise<void>>()

export const updateExtensionSettings = async (
  id: string,
  config: Record<string, unknown>,
): Promise<void> => {
  const previous = updateQueues.get(id)
  const run = (previous ? previous.catch(() => {}) : Promise.resolve()).then(() =>
    updateExtensionSettingsRaw(id, config)
  )
  updateQueues.set(id, run)
  try {
    await run
  } finally {
    if (updateQueues.get(id) === run) updateQueues.delete(id)
  }
}
