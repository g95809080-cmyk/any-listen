# 上游 0.11.0-beta.1 合并评估

> 评估日期：2026-12-05
> 基线：`c8f40eab`（desktop `0.10.1-beta.2` / web-server `0.12.1-beta.2`）
> 目标：`cbc6abc7`（desktop `0.11.0-beta.1` / web-server `0.13.0-beta.1`）
> 范围：`c8f40eab..desktop-v0.11.0-beta.1`，共 168 个提交、226 个文件。

## 结论

可以升级，但不建议只把 `source/` 切到新标签后直接改 README 的基线提交。上游这一版同时包含两类东西：

1. 大量可以直接跟随的播放器、歌词、曲库、在线资源和稳定性修复；
2. 扩展引擎从 `1.4.0` 升到 `1.5.0`，扩展沙箱通信协议整体换了一版。

第 1 类基本可以随 `source/` 升级直接拿到；第 2 类是本次升级的真正阻塞点。现有 `porting/js/shims/vm.ts` 只支持旧协议的顶层 host 函数，不支持新版需要的「嵌套函数对象」和「沙箱回调句柄」。不补这一层，扩展启动、定时器和扩展消息回调都会在运行时失败，而 `typecheck` 和现有 smoke 都不一定能发现。

本次试跑结果：

- 临时切到 `cbc6abc7` 并安装依赖后，`pnpm typecheck` 只有 6 条错误，全部集中在 `porting/js/nodejs/music-metadata.ts`，属于 `music-metadata@13` 的字段迁移。
- `pnpm build:all` 成功，现有 `pnpm smoke` 也通过。
- 但现有 smoke 没有覆盖新版 `extension-preload` 的 `onmessage` / `postmessage` / `vmFeature.timer` 协议，所以不能把 smoke 通过当成扩展兼容性通过。

建议分两批做：先升级源码和普通 UI/播放器修复，再单独迁移扩展沙箱协议。不要把这两件事混在一次不可定位的改动里。

## 可以直接跟随上游的部分

这些改动不需要新增移植层文件，升级 `source/` 后会自动生效；只需要回归验证。

### 播放器与音频

- `f90d7e1e` 音高 Worklet 加载失败后不再让播放器卡死。
- `468f7de1` 加入播放队列失败时正确结束「稍后播放」状态。
- `197393a3` 刷新 URL 为空时跳过预加载检查。
- `42860bb1` 切歌时重置收藏状态。
- `4d1e4b37` 播放预选下一首前重新校验。
- `4dbdc47d` 远程 stop 动作真正停止播放。
- `13b6714f` 限制封面 URL 重试次数。
- `e6dcf741` 并发调用共享播放时长 Store 初始化。
- `6442f808` 在过滤后的播放列表中定位当前曲目。
- `7533df2a` 删除历史条目后同步更新历史列表状态。
- `375a66ac` 停止换源恢复监听器泄漏。
- `d52fbb7b` 修正音乐预加载时间获取。
- `1fb7da80` 增强媒体设备权限处理和错误提示。

`32bd8a58`（Windows SMTC 时间线同步）是桌面专属，Android 不需要。

### 歌词

- `d96a6d75` 修正部分歌词时间标签解析。
- `26df8260` 逐字歌词 seek 时应用偏移。
- `40fe43c0` 没有下一行时清空歌词行槽位。
- `71a6a47e` 按播放速率换算逐字动画 seek 位置。
- `c8cc3270` 暂停时 seek 停止逐字动画。
- `da4c470f` 歌词选项变化时保持当前行。
- `634bc4b2` 通知暂停后按剩余时间恢复。
- `4d591930` 修复 `useI18n` 的 locale 订阅泄漏。

`ed61da97`、`f1c8c754` 是桌面歌词窗口专属，跳过。

### 曲库、歌单与数据库

- `411599c1` 本地列表路径可用性检查修复。
- `b7de4dc7` 歌曲数量更新节流，避免列表数量漂移。
- `70b33105` 删除当前选中歌单时的 UI 卡死修复。
- `1c4595a6` 构建排序列表时跳过缺失 ID。
- `5fce2c93` 排序 watcher 正确注册到 `sortWatcherMap`。
- `8b556cc9` 调整歌单顺序时保持被移动块的位置。
- `20579562` 删除歌单时处理已移除的父级桶。
- `aca85767` 拒绝在同一歌单内「移动」歌曲，避免去重逻辑误删。
- `5aa429ca` 下载项插入顶部时修正位置偏移。
- `9b8b3894` 数据库迁移失败时回滚备份路径。
- `3a9a2bc9` 破坏性变更前总是拍快照。
- `91fa1643` 修正应用初始化流程。
- `6e62e220` 导出备份时等待配置文件写入。

### 在线资源、搜索与列表状态

- `0a34fb25` 曲库视图丢弃过期列表响应。
- `3c3359c9` 只有当前搜索请求才清除 loading。
- `cd6b353c` 榜单日期过期保护与重试。
- `79610e31` 本地扩展切换时重置在线详情状态。
- `343b3f90` 榜单列表过期请求保护。
- `d279b228` 忽略过期的扩展详情响应。
- `817e3694` 数据源返回 0 条时停止分页。
- `0d8f8a5e` 在线歌单加载遮罩显示修复。
- `1aa32882` 搜索输入与导航修复。
- `c15c68ee` 简化搜索处理。
- `07164418` 只在命令输入时触发提示搜索。
- `a65ed962` 在线歌曲列表数量修复。
- `d194ca17` 添加不喜欢歌曲时转义规则。
- `07580b0e` 首次 tooltip 显示真实文本。

### 扩展商店与扩展管理（不涉及 VM 协议的部分）

- `5bb23364` 扩展接口增加官方维护徽章。
- `d28945a9` 更新扩展后保留官方状态。
- `a0a2b88d` 并发加载同一扩展时去重。
- `14c292b1` `initExtensionModule` 幂等。
- `727c05b5` 配置 Store 损坏时回退到配置文件路径。
- `aa120ca8` 扩展随机数改用宿主 CSPRNG。
- `d2dbed20` 把 abort key 透传到宿主请求。
- `dca11386` 列表同步成功后总是更新时间戳。
- `e3bf26ad` 忽略未知扩展 ID 的事件。
- `1d8ebadc` 扩展对话框队列拒绝重复 key。
- `591ff53a` 只有具备 player grant 时才返回 player API。

### 主题、日志、存储与同步

- `73b13092` 扩展日志/IPC action 增强。
- `1b815517` 初始化代理服务日志目标。
- `402bb0cb` 保存和读取用户主题前校验结构。
- `50731248` `AsyncFS` 串行写入，避免并发写丢数据。
- `9ae0cedf` `SafeFS` 捕获批量写入错误。
- `72586858` 配置文件内容为字面 `null` 时视为无效配置。
- `5074fb17` 路径校验前解析符号链接。
- `05ea59c6` 阻止从 public 目录路径逃逸。
- `cc96bd69` 本地音乐接口应用允许路径边界。
- `47115180` 支持后缀 Range 请求。
- `9e427990` 缓存命中时把 Range 末尾截断到文件大小。
- `79d9e60f` Range 头解析改用捕获组。
- `52b7e2e8` 清理失败缓存写入的临时文件。

Web 服务端的登录 token、静态文件中间件、Koa Range 处理在 Android 上由 Kotlin `LocalHttpServer` 承担，不能直接算作已修复；需要按 Kotlin 侧现状单独核对。

## 必须改移植覆写的地方

`vite.config.mjs` 的 50 个覆写键中有 19 个命中上游改动。逐个核对后，真正需要动代码的是下面这些；其余属于「命中了但本地实现已经不依赖上游对应行为」。

### 需要合并

| 上游文件 | 本地覆写 | 上游变化 | 处理 |
|---|---|---|---|
| `view-main/src/views/Library/index.svelte` | `ui/overrides/views/Library/index.svelte` | 增加慢响应保护；上次歌单 ID 失效时回退到「我喜欢」 | 把 `if (id !== currentId) return` 和 `prevId` 校验补进移动版两级曲库逻辑 |
| `view-main/src/views/Extenstion/ListItemOnline.svelte` | `ui/overrides/views/Extenstion/ListItemOnline.svelte` | 增加官方维护徽章 `guarantee.svg` 与标题行布局 | 合并徽章 DOM 和 `.title` 样式，保留现有移动端卡片高度/宽度覆盖 |
| `view-main/src/components/material/fileExplorerModal/Save.svelte` | `ui/overrides/components/material/fileExplorerModal/Save.svelte` | 支持 `key` 关联 `closeMessageBoxEvent` | 补 `key`、`onMount` 监听和关闭回调；确认 Android 文件浏览器是否会收到该事件 |
| `view-main/src/shared/ipc/app/remote.ts` | `ui/overrides/shared/ipc/app/remote.ts` | `showOpenBox` / `showSaveBox` 把 `key` 传给文件选择/保存弹窗 | 当前覆写丢弃了 `_key`；把 key 传进 `openExtensionFileDialog` / `saveExtensionFileDialog`，并让弹窗关闭事件能按 key 结束 |
| `shared/app/modules/worker/extensionService/shared/configStore.ts` | `host/app/modules/worker/extensionService/shared/configStore.ts` | Store 初始化失败的兜底路径改成 `configuration.json` 文件而不是目录 | 一行修正，避免配置损坏时把目录当文件 Store |
| `shared/app/modules/worker/extensionService/vm/hostContext/index.ts` | `host/app/modules/worker/extensionService/vm/hostContext/index.ts` | 新协议：`onmessage` / `postmessage` / `vmFeature.timer` | 覆写本身可以继续 `export *`，但 `shims/vm.ts` 必须支持新 context 形状 |
| `shared/app/modules/worker/extensionService/vm/hostContext/apis/isolateContext.ts` | `.../apis/isolateContext.ts` | 定时器按 context 隔离；timeout/interval 类型修正；`runInContext` 增加 10s 超时 | 把上游修复逐条移植到 QuickJS 版本；保留现有 5 个上下文上限和销毁清理 |
| `shared/nodejs/music-metadata.ts` | `nodejs/music-metadata.ts` | `music-metadata@13`：`comment` → `comments`，`track.no` → `trackNumber`，`disk.no` → `diskNumber`；导入 `music-metadata/node` | 机械迁移；试跑已确认正好 6 条 typecheck 错误 |
| `shared/nodejs/music.ts` | `nodejs/music.ts` | 导入 `music-metadata/node`；`.strm` 扩展名大小写不敏感 | 同步改导入和 `.strm` 判断；避免 `FileMetadata` 类型来自两份不同模块 |

### 需要确认但大概率不用改

| 上游文件 | 本地覆写 | 判断 |
|---|---|---|
| `shared/nodejs/index.ts` | `nodejs/index.ts` | 本地只覆盖 6 个函数，其余 `export *`；上游新增 `extname` URL 处理、`checkPathWithError`、等待配置写入会自然继承 |
| `shared/nodejs/Store.ts` | `nodejs/Store.ts` | 本地已经有 `store === null` 检查，上游修复已等价存在 |
| `shared/nodejs/SafeFS.ts` | `nodejs/SafeFS.ts` | 本地是串行 `flushFile` 实现，上游的 batch 错误捕获不直接适用；回归配置写入即可 |
| `shared/nodejs/logs.ts` | `nodejs/logs.ts` | 本地走 `LogPort`，上游 `execFile` 改动不适用 |
| `shared/nodejs/watcher.ts` | `nodejs/watcher.ts` | 本地走 `FileSystemPort.watch`，上游 chokidar 类型改动不适用 |
| `shared/nodejs/download/Downloader.ts` | `nodejs/download.ts` | 本地下载走 Kotlin `HttpPort.downloadTo`；上游 Range 清空/残留小文件修复应转成 Kotlin 下载回归项 |
| `view-main/src/modules/player/init/mediaSessionInfo.ts` | `ui/overrides/modules/player/init/mediaSessionInfo.ts` | 上游只加 Windows SMTC 逻辑；Android 覆写本来就故意分叉，不需要合并 |
| `view-main/src/plugins/player/index.ts` | `ui/overrides/plugins/player/index.ts` | 本地是 `export * from '@porting-uplink/plugins/player'` 再做淡入淡出；上游 Worklet 错误捕获会随 `export *` 自动继承 |
| `web-server/src/app/renderer/winMain/rendererEvent/music.ts` | `host/app/renderer/winMain/rendererEvent/music.ts` | 上游增加 `checkAllowPath`；Android 当前设计是整机外部存储可读，不能直接套桌面白名单，需单独决策是否收紧 |
| `web-server/src/app/modules/fileSystem/index.ts` | `host/app/modules/fileSystem/index.ts` | 上游改成异步 `fileSha256` 和新的 `createPicPublicPath` 签名；Android 用 `toPlayableUrl`，不直接跟随 |
| `web-server/src/app/modules/music/local.ts` | `host/app/modules/music/local.ts` | 上游增加 `canServeLocalFile`；Android 需要先定义「允许播放的目录」再考虑合并 |
| `web-server/src/app/shared/store.ts` | `host/app/shared/store.ts` | 本地已经 `stores.set(name, ...)`，上游修复已存在 |
| `shared/app/modules/proxyServer/index.ts` | `host/app/modules/proxyServer/index.ts` | 本地 `export *` 上游并只包一层 `createProxy` 登记 Kotlin 目标；上游 Range/临时文件清理大部分自动继承，需核对 `proxyServerState` 字段未变 |

## 扩展引擎 1.5.0：本次升级的硬阻塞

上游把扩展与宿主的通信从「固定函数名 + action」改成了「消息通道 + feature 对象」。

旧协议：

```ts
vmContext.__ext_preload__(key, action, data)
vmContext.__ext_host_call__(key, action, data)
vmContext.__ext_host_call__set_timeout(...)
```

新协议：

```ts
vmContext.onmessage(key, handler)
vmContext.postmessage(key, data)
vmContext.vmFeature.timer.set_timeout(...)
vmContext.vmFeature.timer.ontrigger_timeout(handler)
```

上游新的 `extension-preload/src/host/state.ts` 会在沙箱里执行：

```ts
const localOnMessage = globalThis.onmessage!
const localPostMessage = globalThis.postmessage!
localOnMessage(key, (_key, message) => { ... })
```

这里有两个现有 `shims/vm.ts` 不支持的能力：

1. **嵌套函数对象**：`vmFeature` 是对象，`vmFeature.timer` 又是对象，函数在第二层。当前 `createContext()` 只递归/转换一层，`vmFeature.timer` 会被 JSON 序列化，函数丢失。
2. **沙箱回调句柄**：宿主函数 `onmessage(key, handler)` 收到的 `handler` 是 QuickJS 函数。当前 `handleToJs()` 不会把函数转成可调用包装，宿主后续调用 `handler(...)` 会失败。

另外，`isolateContext` 的 QuickJS 版本需要补上上游这次的两个行为：

- 定时器按「扩展 ID + context ID + timer ID」隔离，避免不同扩展的同名 timer 相互覆盖。
- `runInIsolateContext` / `runFileInIsolateContext` 加 10 秒超时，避免恶意/错误脚本卡死扩展 worker。

需要动到的文件：

- `porting/js/shims/vm.ts`：嵌套对象转换、函数句柄、回调生命周期。
- `porting/js/host/app/modules/worker/extensionService/vm/hostContext/index.ts`：确认新 context 形状经过 QuickJS shim 后仍能工作。
- `porting/js/host/app/modules/worker/extensionService/vm/hostContext/apis/isolateContext.ts`：定时器隔离与执行超时。
- `porting/js/scripts/smoke-entry.ts`：新增「嵌套 vmFeature 回调」「宿主调用沙箱回调」「新 preload 启动握手」三类用例。

扩展 API 这一版还有一组语义变化，需要单独回归：

- `storage.readFile/writeFile` 和 `app.readOpenDialogFile/writeSaveDialogFile` 从 `Uint8Array` / `binary` 改为字符串 + `utf-8` / `base64`。
- `musicUtils.writeProxyCache` 改为接收字符串和编码。
- 现有 LX Music 自定义源如果直接传 `Uint8Array`，需要确认兼容层是否要接受旧参数；最稳妥的做法是在 Android 适配版 loader 里做一次参数归一化。

## 建议跳过或单独处理

以下内容不建议直接算进 Android 合并范围：

- `packages/desktop` 下的 Electron 主进程、窗口状态、自动更新、macOS 本地网络描述、AppImage 工具链。
- `packages/view-lyric` 的独立桌面歌词窗口；Android 歌词走应用内播放详情页和 MediaSession 通知。
- Windows SMTC、桌面歌词、任务栏进度、托盘、全局快捷键。
- Web 服务端登录 token 过期、代理 token 放 header、客户端 IP 解析、Koa 静态文件缓存；Android 使用 Kotlin `LocalHttpServer`，需要按 Kotlin 实现逐项核对，而不是照搬 JS。
- `view-lyric` 删除休眠组件、`view-main` 的桌面窗口相关样式；不影响移动壳。
- 自动更新检查间隔从 24h 改 6h；Android 当前不发布自更新。

## 建议执行顺序

1. 从当前分支切出升级分支；先记录 `source` 当前提交，确保可回退。
2. 把 `source` 切到 `desktop-v0.11.0-beta.1`，安装依赖。
3. 先做 `music-metadata@13` 迁移，让 `pnpm typecheck` 回到 0 错误。
4. 合并 4 个移动端 UI 覆写：曲库、扩展在线列表、文件保存弹窗、扩展文件对话框。
5. 升级扩展 VM：`shims/vm.ts` 支持嵌套函数对象和沙箱回调；`isolateContext` 补定时器隔离与超时。
6. 增加扩展协议 smoke：新 preload 握手、宿主回调、timer、扩展文件读写 base64。
7. 跑 `pnpm typecheck`、`pnpm build:all`、`pnpm smoke`。
8. 构建 Android Debug APK，真机回归：本地曲库导入、在线搜索/缓存、扩展安装/启用、LX 自定义源导入与播放、CarWith 媒体会话。
9. 真机通过后再改 README 的上游基线提交和版本徽章；不要提前改。

## 本次试跑记录

在 `source/` 临时切到 `cbc6abc7` 后执行：

```text
pnpm install --frozen-lockfile --ignore-scripts
cd ../porting/js
pnpm typecheck
pnpm build:all
pnpm smoke
```

结果：

- `typecheck`：6 条错误，全部在 `porting/js/nodejs/music-metadata.ts`。
- `build:all`：成功。
- `smoke`：通过；但现有 smoke 不覆盖新版扩展 preload 协议。

试跑结束后已把 `source/` 切回 `c8f40eab`，并重新安装基线依赖、重建 `dist`。当前工作区只保留原有的 Android 未提交改动。

## 执行状态（2026-12-05）

第一批已落地：

- `source/` 已切到 `cbc6abc7`（`desktop-v0.11.0-beta.1`）。
- `porting/js/nodejs/music-metadata.ts` 和 `music.ts` 已迁移到 `music-metadata@13` 字段/API。
- 扩展在线列表已合并官方维护徽章。
- 扩展文件打开/保存对话框已透传 `key`，保存弹窗已接入 `closeMessageBoxEvent`。
- 曲库页现有移动端实现已经包含上游同等的过期响应保护，不需要额外改动。
- 扩展 VM shim 已支持嵌套 `vmFeature` 函数对象和宿主调用沙箱回调。
- 隔离上下文已补单 `onmessage` 回调语义和 10 秒执行超时。
- 扩展配置 Store 的损坏兜底路径已修正为 `configuration.json`。
- LX loader 的 `storage.readFile/writeFile`、文件对话框均为 `utf-8` 字符串调用，新版 base64 语义不造成破坏。

验证结果：

- `pnpm typecheck`：0 错误。
- `pnpm build:all`：成功。
- `pnpm smoke`：通过，新增「扩展沙箱 vmFeature 嵌套回调」用例。
- `gradlew :app:assembleDebug -PrequireWeb=true -PskipWeb=true`：成功，产物 `porting/android/app/build/outputs/apk/debug/app-debug.apk`。
- API 36 模拟器安装并启动成功；曲库页面渲染正常，扩展列表加载了 `internal.webdav`、`gdstudio`、`online-metadata`、`lx-api-source-loader`，logcat 未出现扩展运行时错误。

尚未做：

- Xiaomi 2211133C / Android 16 真机回归（本地曲库导入、在线缓存、LX 源切换、CarWith）。
- README 的发布版本和上游基线提交仍指向 `c8f40eab` / `android.5`，等真机验收后再同步。

## 第二批（2026-12-06）

审核后仅剩两项 P3，已在本批关闭：

- 大写 `.STRM` 在跳过元数据解析时，上游 `extname()` 返回小写后缀，再用它调用 `basename()` 无法剥离 `.STRM`，曲名会带扩展名。Android 覆写改为用保留大小写的 `extnameRaw()` 重新取曲名，并新增 smoke 断言。
- Gradle 重复资源体检原先按“去掉 hash 的文件名”分组，内容不同的同名分块也会被误报。现改为按文件内容 SHA-256 分组，只统计真正同内容的重复产物；干净构建不再出现误报。

验证结果：

- `pnpm typecheck`：0 错误。
- `pnpm build:all`：成功，入口更新为 `main.4r1xEKo6.js`。
- `pnpm smoke`：通过，包含“大写 STRM 未解析时曲名去掉扩展名”用例。
- `check-webdist.mjs --assets`：`VERDICT: OK`，dist 与 assets 的 index、main、preload 指纹一致。
- Gradle `:app:assembleDebug -PrequireWeb=true -PskipWeb=true`：成功，无重复资源误报。
- 新 APK 已覆盖安装到 Xiaomi 2211133C，`firstInstallTime` 保持 `2026-11-16 04:29:11`，冷启动成功，无 FATAL/ANR。

仍未完成：

- CarWith 实车场景：音源发现、先连车机再播放、切歌刷新、断开后续播。
- GitHub Actions 远端运行结果。
- README 的发布版本与上游基线提交同步，等完整真机验收后再做。
