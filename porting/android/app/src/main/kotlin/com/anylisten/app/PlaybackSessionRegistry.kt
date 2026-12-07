package com.anylisten.app

import android.content.Context
import android.support.v4.media.session.MediaSessionCompat
import com.anylisten.ports.media.MediaMetadataSnapshot

/**
 * 让前台播放服务和 CarWith 的 MediaBrowser 服务共享同一个媒体会话。
 *
 * CarWith 的通用音源契约会先绑定 MediaBrowserService，再读取它的 session token。
 * 如果这里各自创建 MediaSession，会出现两个“正在播放”的来源，卡片和播控状态会分叉。
 */
internal object PlaybackSessionRegistry {
  private const val SESSION_TAG = "AnyListenSession"

  // Both services acquire and release on the main thread. A connected browser keeps its token
  // even when foreground playback stops and PlaybackService is recreated.
  private var session: MediaSessionCompat? = null
  private var owners = 0
  var onBrowserContentChanged: (() -> Unit)? = null

  fun acquire(context: Context): MediaSessionCompat {
    val activeSession = session ?: MediaSessionCompat(context.applicationContext, SESSION_TAG).apply {
      setFlags(
        MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS or
          MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS,
      )
    }.also { session = it }
    owners++
    return activeSession
  }

  fun release(target: MediaSessionCompat) {
    if (session !== target) return
    owners--
    if (owners != 0) return
    session = null
    target.release()
  }
}

internal val MediaMetadataSnapshot.sessionMediaId: String
  get() = mediaId.ifBlank { listOf(title, artist, album).joinToString("|") }
