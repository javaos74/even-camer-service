package com.charles.g2camerabridge

import android.content.Context
import java.security.SecureRandom

/** 브릿지 토큰 등 설정. 토큰은 처음 실행할 때 무작위로 만든다 */
object Prefs {
    const val PORT = 8765
    private const val FILE = "bridge"
    private const val KEY_TOKEN = "token"
    private const val KEY_ZOOM = "zoom"
    private const val ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // 헷갈리는 글자(0/O, 1/I) 제외

    fun token(context: Context): String {
        val sp = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        sp.getString(KEY_TOKEN, null)?.let { return it }
        return newToken(context)
    }

    /** 카메라 줌 (0=최소 ~ 1=최대, CameraX linear zoom) */
    fun zoom(context: Context): Float =
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getFloat(KEY_ZOOM, 0f)

    fun setZoom(context: Context, linear: Float) {
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putFloat(KEY_ZOOM, linear).apply()
    }

    fun newToken(context: Context): String {
        val rnd = SecureRandom()
        val t = (1..12).map { ALPHABET[rnd.nextInt(ALPHABET.length)] }.joinToString("")
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putString(KEY_TOKEN, t).apply()
        return t
    }
}
