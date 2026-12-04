package com.anylisten.ports.media

/**
 * 播放状态的 Kotlin 侧快照。**单一真相源仍在 JS**（`playerState`），这里只是
 * MediaSession / 通知栏的只读投影（spec §5.1），因此不做持久化、不做二次加工。
 */
data class MediaMetadataSnapshot(
  val mediaId: String = "",
  val title: String = "",
  val artist: String = "",
  val album: String = "",
  val artworkUrl: String? = null,
)

data class MediaLyricsSnapshot(
  val mediaId: String = "",
  val whole: String? = null,
  val line: String? = null,
  val status: Int = STATUS_NONE,
) {
  companion object {
    const val STATUS_AVAILABLE = 0
    const val STATUS_NONE = 2
  }
}

data class PlaybackSnapshot(
  val isPlaying: Boolean = false,
  val playbackState: String = "none",
  val positionMs: Long = 0,
  val durationMs: Long = 0,
  val playbackRate: Float = 1f,
  /** 通知栏被点击的按钮集合由 JS 注册的 handler 决定（§9.1 setActionHandler 语义） */
  val actions: Set<MediaAction> = DEFAULT_ACTIONS,
  /** 上下文一行为通知栏歌词（`player.isShowMediaSessionLyric`） */
  val lyricLine: String? = null,
  val lyricsWhole: String? = null,
  val lyricsStatus: Int = MediaLyricsSnapshot.STATUS_NONE,
  val playMode: Int = PLAY_MODE_LIST_LOOP,
) {
  companion object {
    const val PLAY_MODE_RANDOM = 0
    const val PLAY_MODE_SINGLE_LOOP = 1
    const val PLAY_MODE_LIST_LOOP = 2

    val DEFAULT_ACTIONS: Set<MediaAction> = setOf(
      MediaAction.PLAY,
      MediaAction.PAUSE,
      MediaAction.PREVIOUS_TRACK,
      MediaAction.NEXT_TRACK,
      MediaAction.SEEK_TO,
      MediaAction.STOP,
    )
  }
}

enum class MediaAction(val jsName: String) {
  PLAY("play"),
  PAUSE("pause"),
  STOP("stop"),
  SEEK_BACKWARD("seekbackward"),
  SEEK_FORWARD("seekforward"),
  SEEK_TO("seekto"),
  PREVIOUS_TRACK("previoustrack"),
  NEXT_TRACK("nexttrack"),
  PLAY_MODE("playmode");

  companion object {
    fun fromJs(name: String): MediaAction? = entries.firstOrNull { it.jsName == name.lowercase() }
  }
}

/**
 * 媒体会话端口（§4.6 §9.1）。Kotlin 持有**系统** MediaSession（Media3），
 * JS 侧通过 `navigator.mediaSession` 替身把 8 个 action handler / metadata /
 * positionState 转发过来 —— `view-main` 源码零改动。
 */
interface MediaSessionPort {
  fun setMetadata(metadata: MediaMetadataSnapshot?)
  fun setPlaybackState(state: String) // 'none' | 'paused' | 'playing'
  fun setPosition(durationMs: Long, positionMs: Long, playbackRate: Float)
  fun setActions(actions: Set<MediaAction>)
  fun updateLyricLine(line: String?)
  fun updateLyrics(whole: String?, line: String?, status: Int, mediaId: String? = null)
  fun setPlayMode(playMode: Int)
  /** 系统/耳机键/通知栏 → JS 的控制回调 */
  fun onControl(listener: (MediaAction, Double?) -> Unit)
  /** 页面销毁后旧的 JS 回调不再可用，需要在新页面订阅前清理。 */
  fun clearControlListeners()
  /** 查询当前快照（通知栏与浮层读取用） */
  fun snapshot(): PlaybackSnapshot
  /** 由 :app 的 PlaybackService 在会话建立后回填（避免 :core-ports 依赖 media3） */
  fun attachSink(sink: MediaSessionSink?)

  /** 系统侧（耳机键 / 通知按钮 / 锁屏 / 蓝牙）触发的控制 → 分发给 JS 注册的回调 */
  fun dispatchControl(action: MediaAction, value: Double? = null)
}

/** Media3 侧的适配点，实现在 :app（PlaybackService 内） */
interface MediaSessionSink {
  fun onMetadataChanged(metadata: MediaMetadataSnapshot?)
  fun onPlaybackStateChanged(state: String)
  fun onPositionChanged(durationMs: Long, positionMs: Long, playbackRate: Float)
  fun onActionsChanged(actions: Set<MediaAction>)
  fun onLyricLineChanged(line: String?)
  fun onLyricsChanged(lyrics: MediaLyricsSnapshot) {}
  fun onPlayModeChanged(playMode: Int) {}
}

/**
 * 默认实现：纯状态机 + 侦听器分发，不含任何 Android UI 依赖，
 * 因此可以在没有通知权限/没有前台服务的场景下独立工作（例如 Phase 5 的桥接单测）。
 */
class MediaSessionPortImpl(
  private val monotonicMillis: () -> Long = { System.nanoTime() / 1_000_000 },
) : MediaSessionPort {
  private var metadata: MediaMetadataSnapshot? = null
  private var playbackState: String = "none"
  private var durationMs: Long = 0
  private var positionMs: Long = 0
  private var playbackRate: Float = 1f
  private var positionUpdatedAt = monotonicMillis()
  private var actions: Set<MediaAction> = PlaybackSnapshot.DEFAULT_ACTIONS
  private var lyricLine: String? = null
  private var lyrics: MediaLyricsSnapshot = MediaLyricsSnapshot()
  private var playMode: Int = PlaybackSnapshot.PLAY_MODE_LIST_LOOP
  private val listeners = java.util.concurrent.CopyOnWriteArrayList<(MediaAction, Double?) -> Unit>()
  @Volatile private var sink: MediaSessionSink? = null

  @Synchronized
  override fun setMetadata(metadata: MediaMetadataSnapshot?) {
    val previousId = this.metadata?.mediaId.orEmpty()
    val nextId = metadata?.mediaId.orEmpty()
    this.metadata = metadata
    if (metadata == null || (nextId.isNotBlank() && nextId != previousId && lyrics.mediaId != nextId)) {
      lyrics = MediaLyricsSnapshot(mediaId = nextId, whole = null, line = null, status = MediaLyricsSnapshot.STATUS_NONE)
      lyricLine = null
      sink?.onLyricsChanged(lyrics)
    }
    sink?.onMetadataChanged(metadata)
  }

  @Synchronized
  override fun setPlaybackState(state: String) {
    val normalized = when (state.lowercase()) {
      "playing" -> "playing"
      "paused" -> "paused"
      else -> "none"
    }
    val now = monotonicMillis()
    positionMs = currentPosition(now)
    positionUpdatedAt = now
    playbackState = normalized
    sink?.onPlaybackStateChanged(normalized)
  }

  @Synchronized
  override fun setPosition(durationMs: Long, positionMs: Long, playbackRate: Float) {
    this.durationMs = durationMs.coerceAtLeast(0)
    this.positionMs = positionMs.coerceAtLeast(0)
    this.playbackRate = if (playbackRate > 0) playbackRate else 1f
    positionUpdatedAt = monotonicMillis()
    sink?.onPositionChanged(this.durationMs, this.positionMs, this.playbackRate)
  }

  override fun setActions(actions: Set<MediaAction>) {
    // 上限保护：SEK_TO 必须与 duration 一起才有意义；JS 未注册就不给按钮（§9.1 语义）
    this.actions = actions
    sink?.onActionsChanged(actions)
  }

  @Synchronized
  override fun updateLyricLine(line: String?) {
    if (lyricLine == line) return
    lyricLine = line
    lyrics = lyrics.copy(
      line = line,
      status = if (!lyrics.whole.isNullOrBlank() || !line.isNullOrBlank()) {
        MediaLyricsSnapshot.STATUS_AVAILABLE
      } else {
        MediaLyricsSnapshot.STATUS_NONE
      },
    )
    sink?.onLyricLineChanged(line)
    sink?.onLyricsChanged(lyrics)
  }

  @Synchronized
  override fun updateLyrics(whole: String?, line: String?, status: Int, mediaId: String?) {
    val activeId = metadata?.mediaId.orEmpty()
    val targetId = mediaId?.trim().orEmpty()
    if (targetId.isNotBlank() && activeId.isNotBlank() && targetId != activeId) {
      return
    }
    val normalizedWhole = whole?.takeIf { it.isNotBlank() }
    val normalizedLine = line?.trim()?.takeIf { it.isNotEmpty() }
    val next = MediaLyricsSnapshot(
      mediaId = targetId.ifBlank { activeId },
      whole = normalizedWhole,
      line = normalizedLine,
      status = status,
    )
    if (lyrics == next) return
    lyrics = next
    lyricLine = normalizedLine
    sink?.onLyricsChanged(next)
  }

  @Synchronized
  override fun setPlayMode(playMode: Int) {
    val normalized = playMode.coerceIn(PlaybackSnapshot.PLAY_MODE_RANDOM, PlaybackSnapshot.PLAY_MODE_LIST_LOOP)
    if (this.playMode == normalized) return
    this.playMode = normalized
    sink?.onPlayModeChanged(normalized)
  }

  override fun onControl(listener: (MediaAction, Double?) -> Unit) {
    listeners.add(listener)
  }

  override fun clearControlListeners() = listeners.clear()

  override fun dispatchControl(action: MediaAction, value: Double?) {
    listeners.forEach { runCatching { it(action, value) } }
  }

  @Synchronized
  override fun snapshot(): PlaybackSnapshot = PlaybackSnapshot(
    isPlaying = playbackState == "playing",
    playbackState = playbackState,
    positionMs = currentPosition(monotonicMillis()),
    durationMs = durationMs,
    playbackRate = playbackRate,
    actions = actions,
    lyricLine = lyricLine,
    lyricsWhole = lyrics.whole,
    lyricsStatus = lyrics.status,
    playMode = playMode,
  )

  private fun currentPosition(now: Long): Long {
    val elapsed = if (playbackState == "playing") (now - positionUpdatedAt).coerceAtLeast(0) else 0
    val position = positionMs + (elapsed * playbackRate).toLong()
    return if (durationMs > 0) position.coerceAtMost(durationMs) else position
  }

  override fun attachSink(sink: MediaSessionSink?) {
    this.sink = sink
    if (sink == null) return
    sink.onLyricsChanged(lyrics)
    sink.onPlayModeChanged(playMode)
    sink.onMetadataChanged(metadata)
    sink.onPlaybackStateChanged(playbackState)
    sink.onPositionChanged(durationMs, positionMs, playbackRate)
    sink.onActionsChanged(actions)
    sink.onLyricLineChanged(lyricLine)
  }

  fun metadataSnapshot(): MediaMetadataSnapshot? = metadata

  fun lyricsSnapshot(): MediaLyricsSnapshot = lyrics

  fun playModeSnapshot(): Int = playMode
}
