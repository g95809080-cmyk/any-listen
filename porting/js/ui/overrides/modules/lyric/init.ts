import { ports } from '@porting/ports'
import { onRelease } from '@ui/modules/app/shared'
import { playerEvent } from '@ui/modules/player/store/event'
import { playerState } from '@ui/modules/player/store/state'
import { settingEvent } from '@ui/modules/setting/store/event'
import { settingState } from '@ui/modules/setting/store/state'
import { getCurrentTime as getPlayerCurrentTime } from '@ui/plugins/player'
import { createUnsubscriptionSet } from '@ui/shared'

import { filterLyricMetadata } from '@porting/ui/lyric/filterMetadata'
import { normalizeLrcForCarWith } from '@porting/ui/lyric/normalizeLrc'

import * as lyric from '@ui/modules/lyric/lyric'
import { initMacStatusBarLyric } from '@ui/modules/lyric/macStatusBarLyric'
import { setOffset } from '@ui/modules/lyric/store/action'
import { lyricEvent } from '@ui/modules/lyric/store/event'
import { lyricState } from '@ui/modules/lyric/store/state'
import { initTitleLyric } from '@ui/modules/lyric/titleLyric'

const LYRICS_STATUS_AVAILABLE = 0
const LYRICS_STATUS_NONE = 2

let currentMediaId = ''
let currentNormalizedWhole: string | null = null
let currentLineText: string | null = null

const getCurrentTime = () => {
  return getPlayerCurrentTime() * 1000
}

const syncNotificationLyric = (line: string | null) => {
  const enabled = Boolean(settingState.setting['player.isShowMediaSessionLyric'])
  ports.notification.updateLyric({
    lyricLine: enabled && playerState.playing ? line : null,
    lyricEnabled: enabled,
  })
}

const pushCarWithLyrics = (whole: string | null, line: string | null, mediaId: string) => {
  const hasLyrics = Boolean(whole || line)
  ports.mediaSession.updateLyrics({
    mediaId,
    whole,
    line,
    status: hasLyrics ? LYRICS_STATUS_AVAILABLE : LYRICS_STATUS_NONE,
  })
}

const clearCarWithLyrics = () => {
  currentMediaId = playerState.musicInfo.id ? String(playerState.musicInfo.id) : ''
  currentNormalizedWhole = null
  currentLineText = null
  pushCarWithLyrics(null, null, currentMediaId)
  syncNotificationLyric(null)
}

const publishWholeLyrics = (offsetMs: number) => {
  if (!playerState.musicInfo.id) {
    clearCarWithLyrics()
    return
  }
  const mediaId = String(playerState.musicInfo.id)
  const rawSource = playerState.musicInfo.lrc || playerState.musicInfo.awlrc || ''
  const normalized = rawSource
    ? normalizeLrcForCarWith(filterLyricMetadata(rawSource), offsetMs)
    : ''
  currentMediaId = mediaId
  currentNormalizedWhole = normalized || null
  pushCarWithLyrics(currentNormalizedWhole, currentLineText, mediaId)
}

const play = () => {
  lyric.play(getCurrentTime())
}
const pause = () => {
  lyric.pause()
  syncNotificationLyric(null)
}

const stop = () => {
  lyric.stop()
  clearCarWithLyrics()
}

const setLyricOffset = (offset: number) => {
  lyric.setOffset(offset)
  setOffset(offset)
  playerEvent.lyricOffsetUpdated(offset)
  publishWholeLyrics(offset)
  if (playerState.playerPlaying) setTimeout(play)
}

const setPlaybackRate = (rate: number) => {
  lyric.setPlaybackRate(rate)
  if (playerState.playerPlaying) setTimeout(play)
}

const setLyric = () => {
  if (!playerState.musicInfo.id) return
  if (playerState.musicInfo.lrc) {
    const extendedLyrics = []
    if (settingState.setting['player.isShowLyricRoma'] && playerState.musicInfo.rlrc) {
      extendedLyrics.push(playerState.musicInfo.rlrc)
    }
    if (settingState.setting['player.isShowLyricTranslation'] && playerState.musicInfo.tlrc) {
      extendedLyrics.push(playerState.musicInfo.tlrc)
    }
    if (settingState.setting['player.isSwapLyricTranslationAndRoma']) {
      extendedLyrics.reverse()
    }
    lyric.setLyric(
      filterLyricMetadata(
        settingState.setting['player.isPlayAwlrc'] && playerState.musicInfo.awlrc
          ? playerState.musicInfo.awlrc
          : playerState.musicInfo.lrc
      ),
      extendedLyrics
    )
  }

  publishWholeLyrics(lyricState.offset)
  if (playerState.playerPlaying) setTimeout(play)
}
const watchSettings = [
  'player.isShowLyricTranslation',
  'player.isShowLyricRoma',
  'player.isSwapLyricTranslationAndRoma',
  'player.isPlayAwlrc',
] satisfies Array<keyof AnyListen.AppSetting>

const unregistered = createUnsubscriptionSet()
export const initLyric = () => {
  onRelease(() => {
    stop()
    unregistered.clear()
  })
  settingEvent.on('inited', () => {
    unregistered.register((subscriptions) => {
      subscriptions.add(lyric.initLyric())
      if (import.meta.env.VITE_IS_MAC) subscriptions.add(initMacStatusBarLyric()) // 需在 initTitleLyric 之前初始化
      subscriptions.add(initTitleLyric())
      subscriptions.add(playerEvent.on('lyricUpdated', setLyric))
      subscriptions.add(playerEvent.on('setLyricOffset', setLyricOffset))
      subscriptions.add(playerEvent.on('setPlaybackRate', setPlaybackRate))
      subscriptions.add(
        settingEvent.on('updated', (keys) => {
          if (watchSettings.some((k) => keys.includes(k))) setLyric()
          if (keys.includes('player.isShowMediaSessionLyric')) {
            syncNotificationLyric(currentLineText)
          }
        })
      )
      subscriptions.add(
        lyricEvent.on('lineChanged', (text) => {
          const cleaned = text.trim() || null
          currentLineText = cleaned
          if (playerState.musicInfo.id) {
            const mediaId = String(playerState.musicInfo.id)
            if (mediaId !== currentMediaId) {
              currentMediaId = mediaId
              currentNormalizedWhole = null
            }
            if (currentNormalizedWhole) {
              // 整首 LRC 已推给原生会话时，逐行更新只传单行文本，避免每句重复序列化整首歌词。
              ports.mediaSession.updateLyricLine(cleaned)
            } else {
              pushCarWithLyrics(null, cleaned, mediaId)
            }
          }
          syncNotificationLyric(cleaned)
        })
      )
      subscriptions.add(playerEvent.on('musicChanged', stop))
      subscriptions.add(playerEvent.on('play', play))
      subscriptions.add(playerEvent.on('pause', pause))
      subscriptions.add(playerEvent.on('stop', stop))
      subscriptions.add(playerEvent.on('error', pause))
    })
  })
}
