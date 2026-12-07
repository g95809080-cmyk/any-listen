package com.anylisten.app

import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Process
import android.support.v4.media.MediaBrowserCompat
import android.support.v4.media.MediaDescriptionCompat
import android.support.v4.media.session.MediaSessionCompat
import androidx.media.MediaBrowserServiceCompat
import androidx.media.MediaSessionManager

/**
 * CarWith 的通用音源入口。
 *
 * 通过标准 MediaBrowser 协议提供根节点和当前曲目。
 * 播放状态、播控与歌词由 [PlaybackService] 提供。
 */
class CarWithMediaBrowserService : MediaBrowserServiceCompat() {
  private lateinit var session: MediaSessionCompat

  override fun onCreate() {
    super.onCreate()
    session = PlaybackSessionRegistry.acquire(this)
    setSessionToken(session.sessionToken)
    PlaybackSessionRegistry.onBrowserContentChanged = { notifyChildrenChanged(ROOT_ID) }
  }

  override fun onGetRoot(
    clientPackageName: String,
    clientUid: Int,
    rootHints: Bundle?,
  ): MediaBrowserServiceCompat.BrowserRoot? {
    if (!canBrowse(clientPackageName, clientUid)) return null
    val extras = Bundle().apply {
      putBoolean(MediaBrowserServiceCompat.BrowserRoot.EXTRA_OFFLINE, true)
      putBoolean(MediaBrowserServiceCompat.BrowserRoot.EXTRA_RECENT, true)
      putBoolean(MediaBrowserServiceCompat.BrowserRoot.EXTRA_SUGGESTED, true)
      putBoolean("UCAR", true)
    }
    return MediaBrowserServiceCompat.BrowserRoot(ROOT_ID, extras)
  }

  private fun canBrowse(clientPackageName: String, clientUid: Int): Boolean {
    if (clientUid == Process.myUid()) return true
    val client = MediaSessionManager.RemoteUserInfo(clientPackageName, -1, clientUid)
    if (MediaSessionManager.getSessionManager(this).isTrustedForMediaControl(client)) return true
    return clientPackageName == CAR_WITH_PACKAGE &&
      packageManager.getPackagesForUid(clientUid)?.contains(CAR_WITH_PACKAGE) == true &&
      packageManager.hasSigningCertificate(CAR_WITH_PACKAGE, CAR_WITH_CERT_SHA256, PackageManager.CERT_INPUT_SHA256)
  }

  override fun onLoadChildren(
    parentId: String,
    result: MediaBrowserServiceCompat.Result<MutableList<MediaBrowserCompat.MediaItem>>,
  ) {
    if (parentId != ROOT_ID) {
      result.sendResult(mutableListOf())
      return
    }
    val playback = AppGraph.playbackService
    val metadata = playback?.browserMetadata()
    if (playback == null || metadata == null) {
      result.sendResult(mutableListOf())
      return
    }
    val description = MediaDescriptionCompat.Builder()
      .setMediaId(metadata.sessionMediaId)
      .setTitle(metadata.title.ifBlank { "Any Listen" })
      .setSubtitle(metadata.artist)
      .setDescription(metadata.album)
      .apply {
        playback.browserArtwork()?.let(::setIconBitmap)
      }
      .build()
    result.sendResult(
      mutableListOf(
        MediaBrowserCompat.MediaItem(description, MediaBrowserCompat.MediaItem.FLAG_PLAYABLE),
      ),
    )
  }

  override fun onDestroy() {
    PlaybackSessionRegistry.onBrowserContentChanged = null
    PlaybackSessionRegistry.release(session)
    super.onDestroy()
  }

  companion object {
    private const val ROOT_ID = "anylisten_root"
    private const val CAR_WITH_PACKAGE = "com.miui.carlink"
    // Signing certificate published for Xiaomi CarWith 4.0.1 (and later Xiaomi-signed builds).
    private val CAR_WITH_CERT_SHA256 = "c9009d01ebf9f5d0302bc71b2fe9aa9a47a432bba17308a3111b75d7b2149025"
      .chunked(2).map { it.toInt(16).toByte() }.toByteArray()
  }
}
