/**
 * Android 侧 `mediaSessionInfo` 覆写。
 *
 * 与上游 `view-main/src/modules/player/init/mediaSessionInfo.ts` 的差异：
 * 1. 移除 `Silence02s.mp3` 空白音频：Android 已有原生 `PlaybackService` 持有系统 `MediaSessionCompat`，
 *    无需靠空白音频保活，且空白短音频会在每次切歌时触发 `AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK`
 *    焦点抖动与异步 `handlePause()` 竞态。
 * 2. 透传稳定 `mediaId`，避免 CarWith 用 `album+artist+duration` 拼 ID 导致时长微调时重置歌词。
 * 3. `player.isShowMediaSessionLyric` 不再改写 `metadata.title/artist`，保持车机/蓝牙曲目信息干净
 *    （通知栏歌词由 `lyric/init.ts` 走 `ports.notification.updateLyric` 单独投递）。
 * 4. 封面 URL 直接下发给 Kotlin `PlaybackService`（不再先做一轮 `checkPicUrl` 延迟），并持续按
 *    1 秒节流同步 `onTimeupdate` 与 seek/暂停进度。
 * 5. 双向同步 `player.togglePlayMethod` 与 CarWith `PLAY_MODE`。
 */

import { buildUrl } from '@any-listen/web'
import { getMediaSessionShim } from '@porting/host/mediasession-shim'
import { ports } from '@porting/ports'
import { onRelease } from '@ui/modules/app/shared'
import { appState } from '@ui/modules/app/store/state'
import { executeLocalCommand } from '@ui/modules/command/actions'
import { onPlayerCreated } from '@ui/modules/player/shared'
import { pause, play, seekTo, skipNext, skipPrev, stop } from '@ui/modules/player/store/actions'
import { playerEvent } from '@ui/modules/player/store/event'
import { playerState } from '@ui/modules/player/store/state'
import { updateSetting } from '@ui/modules/setting/store/action'
import { settingEvent } from '@ui/modules/setting/store/event'
import { settingState } from '@ui/modules/setting/store/state'
import { getCurrentTime, getDuration, getPlaybackRate, onTimeupdate } from '@ui/plugins/player'
import { createUnsubscriptionSet } from '@ui/shared'

type TogglePlayMethod = AnyListen.AppSetting['player.togglePlayMethod']

const PLAY_MODE_RANDOM = 0
const PLAY_MODE_SINGLE_LOOP = 1
const PLAY_MODE_LIST_LOOP = 2

const TIMEUPDATE_INTERVAL_MS = 1000
const POSITION_JUMP_THRESHOLD_SEC = 1.5

const toCarWithPlayMode = (method: TogglePlayMethod | undefined): number => {
  switch (method) {
    case 'random':
      return PLAY_MODE_RANDOM
    case 'singleLoop':
      return PLAY_MODE_SINGLE_LOOP
    default:
      return PLAY_MODE_LIST_LOOP
  }
}

const nextPlayMethodFromCarWith = (currentMode?: number): TogglePlayMethod => {
  const mode =
    typeof currentMode === 'number' && currentMode >= 0 && currentMode <= 2
      ? currentMode
      : toCarWithPlayMode(settingState.setting['player.togglePlayMethod'])
  if (mode === PLAY_MODE_LIST_LOOP) return 'random'
  if (mode === PLAY_MODE_RANDOM) return 'singleLoop'
  return 'listLoop'
}

const unregistered = createUnsubscriptionSet()

export const initMediaSessionInfo = () => {
  onRelease(unregistered.clear.bind(unregistered))

  let lastTimeupdateAt = 0
  let lastSentPositionSec = -1

  const syncPlayMode = () => {
    ports.mediaSession.setPlayMode(toCarWithPlayMode(settingState.setting['player.togglePlayMethod']))
  }

  const updateMediaSessionInfo = () => {
    if (playerState.musicInfo.id == null) {
      navigator.mediaSession.metadata = null
      return
    }

    const artwork: Array<{ src: string }> = []
    if (playerState.musicInfo.pic) {
      const url = buildUrl(
        playerState.musicInfo.pic,
        settingState.setting['network.proxyAllResources'],
        appState.proxyServerHost
      )
      if (url) artwork.push({ src: url })
    }

    const shim = getMediaSessionShim()
    const metadata = {
      mediaId: String(playerState.musicInfo.id),
      title: playerState.musicInfo.name,
      artist: playerState.musicInfo.singer,
      album: playerState.musicInfo.album,
      artwork,
    }
    if (shim) {
      shim.metadata = metadata
    } else {
      navigator.mediaSession.metadata = new window.MediaMetadata(metadata)
    }
  }

  const updatePositionState = (
    state: {
      duration?: number
      position?: number
      playbackRate?: number
    } = {}
  ) => {
    const rawDuration = state.duration ?? getDuration()
    const fallbackDuration = playerState.progress.maxPlayTime
    const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : fallbackDuration
    if (!Number.isFinite(duration) || duration <= 0) return

    const rawPosition = state.position ?? getCurrentTime()
    const position = Number.isFinite(rawPosition) ? Math.max(0, Math.min(rawPosition, duration)) : 0
    const rawRate = state.playbackRate ?? getPlaybackRate()
    const playbackRate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 1

    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate,
        position,
      })
      lastTimeupdateAt = Date.now()
      lastSentPositionSec = position
    } catch (err) {
      console.log(err)
    }
  }

  const setProgress = (time: number) => {
    seekTo(time)
  }

  const handlePause = () => {
    updatePositionState()
    navigator.mediaSession.playbackState = 'paused'
  }

  const handleTrackChanged = () => {
    lastTimeupdateAt = 0
    lastSentPositionSec = -1
    updateMediaSessionInfo()
    syncPlayMode()
    if (playerState.musicInfo.id == null) {
      navigator.mediaSession.playbackState = 'none'
      return
    }
    updatePositionState({
      position: playerState.progress.nowPlayTime,
      duration: playerState.progress.maxPlayTime,
    })
    navigator.mediaSession.playbackState = playerState.playerPlaying ? 'playing' : 'paused'
  }

  onPlayerCreated(() => {
    unregistered.register((subscriptions) => {
      const shim = getMediaSessionShim()

      navigator.mediaSession.setActionHandler('play', () => {
        if (playerState.playerPlaying || !playerState.playMusicInfo) return
        console.log('play')
        play()
      })
      navigator.mediaSession.setActionHandler('pause', () => {
        if ((!playerState.playerPlaying && !playerState.playing) || !playerState.playMusicInfo) return
        console.log('pause')
        pause()
      })
      navigator.mediaSession.setActionHandler('stop', () => {
        console.log('stop')
        stop()
      })
      navigator.mediaSession.setActionHandler('seekbackward', (details) => {
        console.log('seekbackward')
        const seekOffset = details.seekOffset ?? 5
        void executeLocalCommand('seekBackward', seekOffset)
      })
      navigator.mediaSession.setActionHandler('seekforward', (details) => {
        console.log('seekforward')
        const seekOffset = details.seekOffset ?? 5
        void executeLocalCommand('seekForward', seekOffset)
      })
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        console.log('seekto', details.seekTime)
        if (details.seekTime == null) return
        const duration = getDuration()
        let time = Number.isFinite(duration) && duration > 0 ? Math.min(details.seekTime, duration) : details.seekTime
        time = Math.max(time, 0)
        setProgress(time)
      })
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        console.log('previoustrack')
        void skipPrev()
      })
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        console.log('nexttrack')
        void skipNext()
      })
      if (shim) {
        shim.setActionHandler('playmode', (details) => {
          const nextMethod = nextPlayMethodFromCarWith(details?.playMode)
          console.log('playmode ->', nextMethod)
          void updateSetting({ 'player.togglePlayMethod': nextMethod })
        })
      }

      subscriptions.add(() => {
        navigator.mediaSession.setActionHandler('play', null)
        navigator.mediaSession.setActionHandler('pause', null)
        navigator.mediaSession.setActionHandler('stop', null)
        navigator.mediaSession.setActionHandler('seekbackward', null)
        navigator.mediaSession.setActionHandler('seekforward', null)
        navigator.mediaSession.setActionHandler('seekto', null)
        navigator.mediaSession.setActionHandler('previoustrack', null)
        navigator.mediaSession.setActionHandler('nexttrack', null)
        shim?.setActionHandler('playmode', null)
      })

      syncPlayMode()
      subscriptions.add(
        settingEvent.on('updated', (keys) => {
          if (keys.includes('player.togglePlayMethod')) {
            syncPlayMode()
          }
        })
      )

      subscriptions.add(
        playerEvent.on('playerLoadeddata', () => {
          updatePositionState()
        })
      )
      subscriptions.add(
        playerEvent.on('playerPlaying', () => {
          navigator.mediaSession.playbackState = 'playing'
          updatePositionState()
        })
      )
      subscriptions.add(
        playerEvent.on('play', () => {
          navigator.mediaSession.playbackState = 'playing'
          updatePositionState()
        })
      )
      subscriptions.add(playerEvent.on('pause', handlePause))
      subscriptions.add(
        playerEvent.on('stop', () => {
          lastTimeupdateAt = 0
          lastSentPositionSec = -1
          navigator.mediaSession.playbackState = 'none'
        })
      )
      subscriptions.add(playerEvent.on('error', handlePause))
      subscriptions.add(
        playerEvent.on('setProgress', (time, maxTime) => {
          updatePositionState({
            position: time,
            duration: maxTime,
          })
        })
      )
      subscriptions.add(
        playerEvent.on('playbackRateUpdated', (rate) => {
          updatePositionState({ playbackRate: rate })
        })
      )
      subscriptions.add(
        onTimeupdate(() => {
          if (!playerState.playerPlaying) return
          const now = Date.now()
          const position = getCurrentTime()
          if (!Number.isFinite(position)) return
          const jumped = lastSentPositionSec >= 0 && Math.abs(position - lastSentPositionSec) >= POSITION_JUMP_THRESHOLD_SEC
          if (!jumped && now - lastTimeupdateAt < TIMEUPDATE_INTERVAL_MS) return
          updatePositionState({ position })
        })
      )
      subscriptions.add(
        playerEvent.on('playerEmptied', () => {
          if (playerState.musicInfo.id == null) {
            navigator.mediaSession.metadata = null
            navigator.mediaSession.playbackState = 'none'
          } else {
            updateMediaSessionInfo()
          }
        })
      )
      subscriptions.add(playerEvent.on('musicChanged', handleTrackChanged))
      subscriptions.add(
        playerEvent.on('picUpdated', () => {
          updateMediaSessionInfo()
        })
      )
    })
  })
}
