package com.charles.g2camerabridge

import android.util.Log
import fi.iki.elonen.NanoHTTPD
import java.io.ByteArrayInputStream
import java.security.MessageDigest

/**
 * 127.0.0.1 전용 HTTP 서버. Even 앱 WebView가 fetch로 호출한다.
 *   GET /health                                  상태 (토큰 불필요)
 *   GET /frame?maxEdge=1024&q=75&maxBytes=180000 최신 프레임 JPEG (토큰 필요, maxEdge 최대 1280)
 * WebView는 CORS를 그대로 적용하므로 preflight(OPTIONS)와 Private Network Access 헤더를 처리한다.
 */
class BridgeHttpServer(
    port: Int,
    private val token: () -> String,
    private val cameraStatus: () -> String,
) : NanoHTTPD("127.0.0.1", port) {

    override fun serve(session: IHTTPSession): Response {
        val res = try {
            route(session)
        } catch (e: Exception) {
            Log.e(TAG, "request failed", e)
            json(Response.Status.INTERNAL_ERROR, """{"error":"${esc(e.message ?: "error")}"}""")
        }
        addCors(session, res)
        return res
    }

    private fun route(session: IHTTPSession): Response {
        if (session.method == Method.OPTIONS) {
            return newFixedLengthResponse(Response.Status.NO_CONTENT, MIME_PLAINTEXT, "")
        }
        if (session.method != Method.GET) {
            return json(Response.Status.METHOD_NOT_ALLOWED, """{"error":"method not allowed"}""")
        }
        return when (session.uri) {
            "/health" -> health()
            "/frame" -> frame(session)
            else -> json(Response.Status.NOT_FOUND, """{"error":"not found"}""")
        }
    }

    private fun health(): Response {
        val bmp = FrameStore.snapshot()
        return json(
            Response.Status.OK,
            """{"ok":true,"app":"g2-camera-bridge","version":"${BuildConfig.VERSION_NAME}",""" +
                """"camera":"${cameraStatus()}","width":${bmp?.width ?: 0},"height":${bmp?.height ?: 0},""" +
                """"frameAgeMs":${FrameStore.ageMs}}""",
        )
    }

    private fun frame(session: IHTTPSession): Response {
        val given = session.headers["x-bridge-token"] ?: session.parameters["token"]?.firstOrNull() ?: ""
        if (!sameToken(given, token())) {
            return json(Response.Status.UNAUTHORIZED, """{"error":"브릿지 토큰이 올바르지 않습니다"}""")
        }
        val p = session.parameters
        val maxEdge = p["maxEdge"]?.firstOrNull()?.toIntOrNull()?.coerceIn(64, 1280) ?: 1024
        val quality = p["q"]?.firstOrNull()?.toIntOrNull() ?: 75
        val maxBytes = p["maxBytes"]?.firstOrNull()?.toIntOrNull() ?: 0

        // 카메라를 막 켠 직후라면 첫 프레임을 잠깐 기다린다
        val deadline = System.currentTimeMillis() + FIRST_FRAME_WAIT_MS
        while (FrameStore.snapshot() == null && System.currentTimeMillis() < deadline) Thread.sleep(50)

        val age = FrameStore.ageMs
        if (FrameStore.snapshot() == null) {
            return json(Response.Status.SERVICE_UNAVAILABLE, """{"error":"카메라 프레임이 아직 없습니다 (${cameraStatus()})"}""")
        }
        if (age > STALE_MS) {
            return json(Response.Status.SERVICE_UNAVAILABLE, """{"error":"카메라 프레임이 ${age}ms 동안 갱신되지 않았습니다 (${cameraStatus()})"}""")
        }

        val f = FrameStore.encode(maxEdge, quality, maxBytes)
            ?: return json(Response.Status.SERVICE_UNAVAILABLE, """{"error":"프레임 인코딩 실패"}""")
        val res = newFixedLengthResponse(Response.Status.OK, "image/jpeg", ByteArrayInputStream(f.jpeg), f.jpeg.size.toLong())
        res.addHeader("Cache-Control", "no-store")
        res.addHeader("X-Frame-Width", f.width.toString())
        res.addHeader("X-Frame-Height", f.height.toString())
        res.addHeader("X-Frame-Quality", f.quality.toString())
        res.addHeader("X-Source-Width", f.sourceWidth.toString())
        res.addHeader("X-Source-Height", f.sourceHeight.toString())
        res.addHeader("X-Frame-Age-Ms", f.ageMs.toString())
        return res
    }

    private fun addCors(session: IHTTPSession, res: Response) {
        res.addHeader("Access-Control-Allow-Origin", session.headers["origin"] ?: "*")
        res.addHeader("Vary", "Origin")
        res.addHeader("Access-Control-Allow-Methods", "GET, OPTIONS")
        res.addHeader("Access-Control-Allow-Headers", "x-bridge-token, content-type")
        res.addHeader(
            "Access-Control-Expose-Headers",
            "X-Frame-Width, X-Frame-Height, X-Frame-Quality, X-Source-Width, X-Source-Height, X-Frame-Age-Ms",
        )
        res.addHeader("Access-Control-Max-Age", "86400")
        // Chromium Private Network Access: 다른 출처에서 127.0.0.1로의 요청 허용
        if (session.headers.containsKey("access-control-request-private-network")) {
            res.addHeader("Access-Control-Allow-Private-Network", "true")
        }
    }

    private fun json(status: Response.Status, body: String): Response =
        newFixedLengthResponse(status, "application/json; charset=utf-8", body)

    private fun esc(s: String) = s.replace("\\", "\\\\").replace("\"", "\\\"")

    private fun sameToken(a: String, b: String): Boolean =
        b.isNotEmpty() && MessageDigest.isEqual(a.toByteArray(), b.toByteArray())

    companion object {
        private const val TAG = "BridgeHttp"
        private const val FIRST_FRAME_WAIT_MS = 2500L
        private const val STALE_MS = 3000L
    }
}
