const leadingTimestampsExp = /^((?:\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\])+)(.*)$/
const singleTimestampExp = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
const offsetTagExp = /\[offset:\s*([+-]?\d+)\s*\]/i
const inlineWordTagExp = /<\d+(?:,\d+)*>|<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g

/** 限制传入 MediaMetadata 的整首歌词大小，避免挤占 Binder 事务上限 */
const MAX_LRC_BYTES = 64 * 1024

/** CarWith `sa.a.g` 要求 `[MM:SS.mmm]` 分钟和秒为两位、毫秒为 2-3 位，且时间戳 > 0 */
const MAX_TIMESTAMP_MS = 99 * 60 * 1000 + 59 * 1000 + 999

interface TimedLine {
  timeMs: number
  text: string
}

const formatTimestamp = (ms: number): string => {
  const clamped = Math.max(1, Math.min(MAX_TIMESTAMP_MS, Math.round(ms)))
  const minutes = Math.floor(clamped / 60_000)
  const seconds = Math.floor((clamped % 60_000) / 1000)
  const millis = clamped % 1000
  return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}]`
}

const parseFracToMs = (raw?: string): number => {
  if (!raw) return 0
  if (raw.length === 1) return Number(raw) * 100
  if (raw.length === 2) return Number(raw) * 10
  return Number(raw.slice(0, 3))
}

/**
 * 将任意常见 LRC / awlrc 文本规范化为小米 CarWith 解析器 `sa.a.g` 可稳定识别的格式：
 * - 仅保留带时间戳且正文非空的歌词行（过滤 `[ti:]`、JSON、纯文本元数据行）；
 * - 展开多时间戳行，并把所有时间戳统一为 `[MM:SS.mmm]`（且 >= 00:00.001）；
 * - 剥离逐字时间标签（`<0,200>`）并按时间升序排列。
 */
export const normalizeLrcForCarWith = (rawLrc: string | null | undefined, extraOffsetMs = 0): string => {
  if (!rawLrc) return ''

  const tagOffsetMatch = rawLrc.match(offsetTagExp)
  const tagOffsetMs = tagOffsetMatch ? Number(tagOffsetMatch[1]) || 0 : 0
  const totalOffsetMs = tagOffsetMs + (Number.isFinite(extraOffsetMs) ? extraOffsetMs : 0)

  const entries: TimedLine[] = []
  for (const rawLine of rawLrc.split(/\r\n|\n|\r/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue

    const match = trimmed.match(leadingTimestampsExp)
    if (!match) continue

    const timestampBlock = match[1]
    let text = match[2].replace(inlineWordTagExp, '').trim()
    if (!text || text === '//') continue
    // CarWith `sa.a.g` 会丢弃 `startsWith("[") && endsWith("]")` 的整行；
    // 我们的行以 `[MM:SS.mmm]` 开头，若正文末尾恰好是 `]` 会被误伤。
    if (text.endsWith(']')) {
      text = `${text} `
    }

    singleTimestampExp.lastIndex = 0
    let tsMatch: RegExpExecArray | null
    while ((tsMatch = singleTimestampExp.exec(timestampBlock)) !== null) {
      const minutes = Number(tsMatch[1])
      const seconds = Number(tsMatch[2])
      if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || seconds >= 60) continue
      const millis = parseFracToMs(tsMatch[3])
      const rawTimeMs = minutes * 60_000 + seconds * 1000 + millis
      if (rawTimeMs > MAX_TIMESTAMP_MS) continue
      const adjustedMs = Math.max(1, rawTimeMs - totalOffsetMs)
      entries.push({ timeMs: adjustedMs, text })
    }
  }

  if (entries.length === 0) return ''

  entries.sort((a, b) => a.timeMs - b.timeMs)

  const output: string[] = []
  let totalChars = 0
  let prevKey = ''
  for (const entry of entries) {
    const key = `${entry.timeMs}|${entry.text}`
    if (key === prevKey) continue
    prevKey = key

    const formatted = `${formatTimestamp(entry.timeMs)}${entry.text}`
    // 按 UTF-8 保守估算（中文 3 字节）
    const estBytes = formatted.length * 3 + 1
    if (totalChars + estBytes > MAX_LRC_BYTES) break
    output.push(formatted)
    totalChars += estBytes
  }

  return output.join('\n')
}
