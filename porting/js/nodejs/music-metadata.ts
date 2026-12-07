/**
 * `@any-listen/nodejs/music-metadata` 的 Android 实现。
 *
 * 与上游唯一的差异：`parseFile(path)` → `readFile(path)` + `parseBuffer(bytes)`。
 * 原因：`music-metadata` 的 `parseFile` 走 `strtok3.fromFile`（node:fs），WebView 无此能力。
 * 使用浏览器版 `music-metadata`，并保留 WAV 的 ID3 歌手标签优先级。
 *
 * 内存提示：整文件读入。单个音频文件（FLAC 40MB 级）在 util-worker 内可接受；
 * 若后续遇到超大文件，可改用 `FileSystemPort.readFile(path, {start,end})` 做分段解析。
 */

import { MEDIA_FILE_TYPES, MEDIA_FILE_TYPES_LOCAL } from '@any-listen/common/constants'
import { singerFormat } from '@any-listen/common/tools'
import { formatPlayTime, isLikelyGarbage, sizeFormate } from '@any-listen/common/utils'
import type { IAudioMetadata } from 'music-metadata'

import { basename, checkFile, extname, extnameRaw, getFileStats, readFile } from '.'

const bitrateFormat = (formate: IAudioMetadata['format']) => {
  if (formate.lossless) {
    if (formate.bitsPerSample) return `${formate.bitsPerSample}bit`
  }
  if (formate.bitrate) return `${Math.trunc(formate.bitrate / 1000)}k`
  return ''
}

const LYRIC_TAGS = new Set(['LYRICS', 'UNSYNCEDLYRICS', 'USLT', 'ULT', '©LYR'])

export const getMetadataLyric = (metadata: IAudioMetadata | null) => {
  if (!metadata) return null
  for (const tags of Object.values(metadata.native)) {
    for (const { id, value } of tags) {
      if (!LYRIC_TAGS.has(id.toUpperCase())) continue
      const text: unknown = value && typeof value === 'object' && 'text' in value ? value.text : value
      if (typeof text === 'string' && text.length > 10) return text
    }
  }
  return null
}

const getArtist = (metadata: IAudioMetadata, ext: string) => {
  let artists = metadata.common.getArtists() ?? []
  if (ext.toLowerCase().replace(/^\./, '') === 'wav' && artists.length > 1) {
    const id3Artists = Object.entries(metadata.native)
      .filter(([format]) => format.startsWith('ID3v2'))
      .flatMap(([, tags]) => tags)
      .filter(({ id, value }) => (id === 'TPE1' || id === 'TP1') && typeof value === 'string' && value.trim())
      .map(({ value }) => value as string)
    if (id3Artists.length) artists = id3Artists
  }
  return artists.length ? singerFormat(artists.join(';')) : ''
}

export interface FileMetadata {
  unparsed: boolean
  name: string
  singer: string
  interval: string | null
  albumName: string
  sizeStr: string
  ext: string
  bitrateLabel: string
  year: number
  trackNo?: number | null
  discNo?: number | null
}

export const parseBufferMetadata = async (buffer: Uint8Array, mimeType: string, ext: string) => {
  const { parseBuffer, selectCover } = await import('music-metadata')
  const metadata = await parseBuffer(buffer, mimeType || { mimeType: 'application/octet-stream' }, {
    skipPostHeaders: true,
    duration: false,
  })
  let name = (metadata.common.title || '').trim()
  const isLikelyNameGarbage = isLikelyGarbage(name)
  if (isLikelyNameGarbage) name = ''
  const singer = isLikelyNameGarbage ? '' : getArtist(metadata, ext)
  const albumName = isLikelyNameGarbage ? '' : (metadata.common.album?.trim() ?? '')
  const interval =
    metadata.format.duration && metadata.format.duration > 2 ? formatPlayTime(metadata.format.duration) : null

  return {
    name,
    singer,
    interval,
    albumName,
    bitrateLabel: bitrateFormat(metadata.format),
    year: metadata.common.year ?? 0,
    trackNo: metadata.common.trackNumber,
    discNo: metadata.common.discNumber,
    pic: selectCover(metadata.common.picture) || null,
    lyric: getMetadataLyric(metadata),
  }
}

/** 把磁盘文件读入后交给 `parseBuffer` —— 这是与上游唯一的行为差异 */
export const parseFileBuffer = async (
  path: string,
  options: { skipCovers?: boolean } = {}
): Promise<{ metadata: IAudioMetadata; size: number } | null> => {
  if (!(await checkFile(path))) return null
  const { parseBuffer } = await import('music-metadata')
  const buffer = await readFile(path)
  try {
    const metadata = await parseBuffer(buffer, { path, size: buffer.length }, { skipCovers: options.skipCovers ?? false })
    return { metadata, size: buffer.length }
  } catch (err) {
    console.log(`Error parsing file metadata: ${path}`)
    console.error(err)
    return null
  }
}

export const parseFileMetadata = async (path: string): Promise<FileMetadata | null> => {
  const parsed = await parseFileBuffer(path, { skipCovers: true })
  if (!parsed) return null
  const { metadata, size } = parsed

  const ext = extname(path)
  let name = (metadata.common.title || '').trim()
  const isLikelyNameGarbage = isLikelyGarbage(name)
  if (isLikelyNameGarbage) name = ''
  name ||= basename(path, extnameRaw(path))
  const singer = isLikelyNameGarbage ? '' : getArtist(metadata, ext)
  const interval =
    metadata.format.duration && metadata.format.duration > 2 ? formatPlayTime(metadata.format.duration) : null
  const albumName = isLikelyNameGarbage ? '' : (metadata.common.album?.trim() ?? '')

  // 上游再次 stat 取 size；这里复用已读入的长度，省一次跨线程往返
  const sizeStr = sizeFormate(size || (await getFileStats(path))?.size || 0)

  return {
    unparsed: false,
    name,
    singer,
    interval,
    albumName,
    sizeStr,
    ext: ext.replace(/^\./, ''),
    bitrateLabel: bitrateFormat(metadata.format),
    year: metadata.common.year ?? 0,
    trackNo: metadata.common.trackNumber,
    discNo: metadata.common.discNumber,
  }
}

const musicExtensions = MEDIA_FILE_TYPES.map((ext) => `.${ext}`)
const localMusicExtensions = MEDIA_FILE_TYPES_LOCAL.map((ext) => `.${ext}`)

export const isMusicFile = (filePath: string, isLocal?: boolean): boolean => {
  return (isLocal ? localMusicExtensions : musicExtensions).includes(extname(filePath))
}
