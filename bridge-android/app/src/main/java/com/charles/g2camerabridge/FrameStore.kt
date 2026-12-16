package com.charles.g2camerabridge

import android.graphics.Bitmap
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.roundToInt

/** JPEG 인코딩 결과 */
class EncodedFrame(
    val jpeg: ByteArray,
    val width: Int,
    val height: Int,
    val quality: Int,
    val sourceWidth: Int,
    val sourceHeight: Int,
    val ageMs: Long,
)

/**
 * 카메라 최신 프레임 1장을 보관한다.
 * 비트맵은 교체만 하고 recycle하지 않는다 (HTTP 스레드가 읽는 중일 수 있으므로 GC에 맡김).
 */
object FrameStore {
    @Volatile private var latest: Bitmap? = null
    @Volatile var updatedAt: Long = 0L
        private set

    fun update(bitmap: Bitmap) {
        latest = bitmap
        updatedAt = System.currentTimeMillis()
    }

    fun clear() {
        latest = null
        updatedAt = 0L
    }

    fun snapshot(): Bitmap? = latest

    val ageMs: Long get() = if (updatedAt == 0L) -1 else System.currentTimeMillis() - updatedAt

    /**
     * 최신 프레임을 긴 변 maxEdge 이하로 줄여 JPEG로 만든다.
     * maxBytes를 넘으면 품질을 10씩 낮춰 다시 압축한다 (최소 45).
     */
    fun encode(maxEdge: Int, quality: Int, maxBytes: Int): EncodedFrame? {
        val src = latest ?: return null
        val age = ageMs
        val scale = minOf(1f, maxEdge.toFloat() / max(src.width, src.height))
        val w = max(1, (src.width * scale).roundToInt())
        val h = max(1, (src.height * scale).roundToInt())
        val scaled = if (scale < 1f) Bitmap.createScaledBitmap(src, w, h, true) else src

        var q = quality.coerceIn(30, 95)
        var bytes = compress(scaled, q)
        while (maxBytes > 0 && bytes.size > maxBytes && q > MIN_QUALITY) {
            q = max(MIN_QUALITY, q - 10)
            bytes = compress(scaled, q)
        }
        return EncodedFrame(bytes, w, h, q, src.width, src.height, age)
    }

    private fun compress(bitmap: Bitmap, quality: Int): ByteArray {
        val out = ByteArrayOutputStream(64 * 1024)
        bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)
        return out.toByteArray()
    }

    private const val MIN_QUALITY = 45
}
