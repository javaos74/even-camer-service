package com.charles.g2camerabridge

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast

/**
 * 브릿지 제어 화면: 권한 요청, 서비스 시작/정지, 캡처 프레임 미리보기(줌 슬라이더), 토큰 표시.
 * (의존성을 줄이려고 XML/Compose 없이 코드로 화면을 만든다)
 */
class MainActivity : Activity() {

    private lateinit var statusView: TextView
    private lateinit var tokenView: TextView
    private lateinit var preview: ImageView
    private lateinit var startBtn: Button
    private lateinit var stopBtn: Button
    private lateinit var zoomBar: SeekBar
    private lateinit var zoomLabel: TextView
    private val handler = Handler(Looper.getMainLooper())
    private val ticker = object : Runnable {
        override fun run() {
            refresh()
            handler.postDelayed(this, BridgeService.FRAME_INTERVAL_MS) // 프레임 수집 주기(약 5fps)에 맞춤
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(buildUi())
    }

    override fun onResume() {
        super.onResume()
        handler.post(ticker)
    }

    override fun onPause() {
        handler.removeCallbacks(ticker)
        super.onPause()
    }

    private fun buildUi(): ScrollView {
        val pad = dp(16)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad)
        }
        root.addView(text("G2 Camera Bridge", 22f, bold = true))
        root.addView(text("후면 카메라 프레임을 127.0.0.1:${Prefs.PORT} 로 Camera AI 앱(Even)에 제공합니다.", 13f, Color.GRAY))

        statusView = text("", 15f).also { root.addView(it, lp(top = 16)) }

        val buttons = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        startBtn = Button(this).apply { text = "시작"; setOnClickListener { onStartClicked() } }
        stopBtn = Button(this).apply { text = "정지"; setOnClickListener { BridgeService.stop(this@MainActivity) } }
        buttons.addView(startBtn, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        buttons.addView(stopBtn, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        root.addView(buttons, lp(top = 8))

        root.addView(text("캡처 미리보기 (휴대폰을 대상에 겨누세요)", 13f, Color.GRAY), lp(top = 20))
        root.addView(buildPreview(), lp(top = 4))

        root.addView(text("브릿지 토큰 (Camera AI 앱 [설정]에 입력)", 13f, Color.GRAY), lp(top = 20))
        tokenView = text(Prefs.token(this), 26f, bold = true).apply {
            typeface = Typeface.MONOSPACE
            setTextIsSelectable(true)
        }
        root.addView(tokenView)
        val tokenButtons = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        tokenButtons.addView(Button(this).apply { text = "토큰 복사"; setOnClickListener { copyToken() } },
            LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        tokenButtons.addView(Button(this).apply {
            text = "새 토큰"
            setOnClickListener {
                tokenView.text = Prefs.newToken(this@MainActivity)
                toast("새 토큰을 만들었습니다. Camera AI 설정도 바꿔 주세요.")
            }
        }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        root.addView(tokenButtons)

        root.addView(text(
            "· 시작은 이 화면에서 해야 합니다 (Android 정책). 시작 후에는 다른 앱으로 가도 계속 동작합니다.\n" +
                "· 서비스가 꺼지지 않도록 배터리 최적화에서 이 앱을 '제한 없음'으로 두세요.\n" +
                "· 실행 중에는 다른 앱이 카메라를 쓸 수 없습니다. 다 쓰면 정지하세요.",
            12f, Color.GRAY,
        ), lp(top = 20))
        root.addView(Button(this).apply {
            text = "배터리 최적화 설정 열기"
            setOnClickListener { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
        }, lp(top = 4))

        return ScrollView(this).apply { addView(root) }
    }

    /** 미리보기 이미지 + 그 위(하단)에 겹친 줌 슬라이더 */
    private fun buildPreview(): FrameLayout {
        val frame = FrameLayout(this)
        preview = ImageView(this).apply {
            adjustViewBounds = true
            setBackgroundColor(Color.BLACK)
            minimumHeight = dp(160)
        }
        frame.addView(preview, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))

        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.argb(0x88, 0, 0, 0))
            setPadding(dp(12), dp(4), dp(12), dp(4))
        }
        bar.addView(text("−", 22f, Color.WHITE, bold = true).apply {
            setPadding(dp(6), 0, dp(6), 0)
            setOnClickListener { stepZoom(-10) }
        })
        zoomBar = SeekBar(this).apply {
            max = 100
            progress = (Prefs.zoom(this@MainActivity) * 100).toInt()
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar, p: Int, fromUser: Boolean) {
                    if (fromUser) BridgeService.setZoom(this@MainActivity, p / 100f)
                }
                override fun onStartTrackingTouch(sb: SeekBar) {}
                override fun onStopTrackingTouch(sb: SeekBar) {}
            })
        }
        bar.addView(zoomBar, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        bar.addView(text("+", 22f, Color.WHITE, bold = true).apply {
            setPadding(dp(6), 0, dp(6), 0)
            setOnClickListener { stepZoom(10) }
        })
        zoomLabel = text("1.0×", 14f, Color.WHITE, bold = true).apply {
            minWidth = dp(48)
            gravity = Gravity.END
        }
        bar.addView(zoomLabel)
        frame.addView(bar, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.BOTTOM))
        return frame
    }

    private fun stepZoom(delta: Int) {
        if (!zoomBar.isEnabled) return
        zoomBar.progress = (zoomBar.progress + delta).coerceIn(0, 100)
        BridgeService.setZoom(this, zoomBar.progress / 100f)
    }

    private fun onStartClicked() {
        val needed = buildList {
            add(Manifest.permission.CAMERA)
            if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
        }.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (needed.isEmpty()) BridgeService.start(this)
        else requestPermissions(needed.toTypedArray(), REQ_PERMS)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQ_PERMS) return
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            BridgeService.start(this)
        } else {
            toast("카메라 권한이 필요합니다")
        }
    }

    private fun refresh() {
        val s = BridgeService.status
        val bmp = FrameStore.snapshot()
        statusView.text = when (s) {
            BridgeService.Status.RUNNING ->
                "● 실행 중 · ${bmp?.width ?: 0}×${bmp?.height ?: 0} · 프레임 ${FrameStore.ageMs}ms 전"
            BridgeService.Status.STARTING -> "카메라 켜는 중…"
            BridgeService.Status.STOPPED -> "정지됨"
            BridgeService.Status.ERROR -> "오류: ${BridgeService.error}"
        }
        statusView.setTextColor(
            when (s) {
                BridgeService.Status.RUNNING -> Color.rgb(0x1b, 0x8a, 0x3a)
                BridgeService.Status.ERROR -> Color.rgb(0xc0, 0x39, 0x2b)
                else -> Color.DKGRAY
            },
        )
        startBtn.isEnabled = s == BridgeService.Status.STOPPED || s == BridgeService.Status.ERROR
        stopBtn.isEnabled = !startBtn.isEnabled
        zoomBar.isEnabled = s == BridgeService.Status.RUNNING
        zoomLabel.text = BridgeService.zoomRatio?.let { String.format("%.1f×", it) } ?: "—"
        if (bmp != null && s == BridgeService.Status.RUNNING) preview.setImageBitmap(bmp) else preview.setImageDrawable(null)
    }

    private fun copyToken() {
        val cm = getSystemService(ClipboardManager::class.java)
        cm.setPrimaryClip(ClipData.newPlainText("bridge token", tokenView.text))
        toast("토큰을 복사했습니다")
    }

    private fun text(s: String, size: Float, color: Int = Color.BLACK, bold: Boolean = false) = TextView(this).apply {
        text = s
        textSize = size
        setTextColor(color)
        if (bold) setTypeface(typeface, Typeface.BOLD)
        gravity = Gravity.START
    }

    private fun lp(top: Int = 0) = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(top) }
    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()

    companion object {
        private const val REQ_PERMS = 1
    }
}
