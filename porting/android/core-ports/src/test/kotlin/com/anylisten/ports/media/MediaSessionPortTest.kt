package com.anylisten.ports.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MediaSessionPortTest {
  @Test
  fun `clearing page callbacks prevents dispatch to a destroyed page`() {
    val port = MediaSessionPortImpl()
    val events = mutableListOf<String>()
    port.onControl { _, _ -> events.add("old") }
    port.clearControlListeners()
    port.onControl { _, _ -> events.add("new") }

    port.dispatchControl(MediaAction.PLAY)

    assertEquals(listOf("new"), events)
  }

  @Test
  fun `playback position advances and freezes on pause`() {
    var now = 1_000L
    val port = MediaSessionPortImpl { now }
    port.setPosition(durationMs = 100_000, positionMs = 10_000, playbackRate = 1f)
    port.setPlaybackState("playing")
    now += 15_000

    assertEquals(25_000L, port.snapshot().positionMs)
    port.setPlaybackState("paused")
    now += 8_000
    assertEquals(25_000L, port.snapshot().positionMs)

    port.setPlaybackState("playing")
    now += 10_000
    assertEquals(35_000L, port.snapshot().positionMs)
    port.setPosition(durationMs = 100_000, positionMs = 98_000, playbackRate = 2f)
    now += 5_000
    assertEquals(100_000L, port.snapshot().positionMs)
  }

  @Test
  fun `lyrics clear on track change and ignore stale mediaId`() {
    val port = MediaSessionPortImpl()
    port.setMetadata(MediaMetadataSnapshot(mediaId = "track-1", title = "Song A"))
    port.updateLyrics(
      whole = "[00:01.000]Line 1",
      line = "Line 1",
      status = MediaLyricsSnapshot.STATUS_AVAILABLE,
      mediaId = "track-1",
    )
    assertEquals("[00:01.000]Line 1", port.snapshot().lyricsWhole)
    assertEquals(MediaLyricsSnapshot.STATUS_AVAILABLE, port.snapshot().lyricsStatus)

    port.setMetadata(MediaMetadataSnapshot(mediaId = "track-2", title = "Song B"))
    assertNull(port.snapshot().lyricsWhole)
    assertNull(port.snapshot().lyricLine)
    assertEquals(MediaLyricsSnapshot.STATUS_NONE, port.snapshot().lyricsStatus)

    port.updateLyrics(
      whole = "[00:02.000]Late Song A",
      line = "Late Song A",
      status = MediaLyricsSnapshot.STATUS_AVAILABLE,
      mediaId = "track-1",
    )
    assertNull(port.snapshot().lyricsWhole)

    port.setPlayMode(PlaybackSnapshot.PLAY_MODE_RANDOM)
    assertEquals(PlaybackSnapshot.PLAY_MODE_RANDOM, port.snapshot().playMode)
  }
}
