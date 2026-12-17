package com.charles.g2camerabridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Matrix
import android.util.Log
import android.util.Size
import android.view.OrientationEventListener
import android.view.Surface
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.lifecycle.LifecycleService
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * 카메라 Foreground Service.
 * - CameraX ImageAnalysis로 후면 카메라 프레임을 받아 최신 1장을 FrameStore에 둔다
 * - 127.0.0.1:8765 HTTP 서버로 프레임을 제공한다
 * Android 14+ 규칙상 앱 화면이 보일 때(MainActivity의 시작 버튼) 시작해야 한다.
 */
class BridgeService : LifecycleService() {

    private var server: BridgeHttpServer? = null
    private var analysis: ImageAnalysis? = null
    private var cameraProvider: ProcessCameraProvider? = null
    private var camera: Camera? = null
    private lateinit var analyzerExecutor: ExecutorService
    private var orientationListener: OrientationEventListener? = null
    @Volatile private var lastFrameAt = 0L

    override fun onCreate() {
        super.onCreate()
        analyzerExecutor = Executors.newSingleThreadExecutor()
        instance = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (status == Status.RUNNING || status == Status.STARTING) return START_NOT_STICKY

        try {
            startForeground(NOTIFICATION_ID, buildNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA)
        } catch (e: Exception) {
            // 백그라운드에서 시작했거나 카메라 권한이 없으면 여기서 실패한다
            setStatus(Status.ERROR, "Foreground Service 시작 실패: ${e.message}")
            stopSelf()
            return START_NOT_STICKY
        }
        setStatus(Status.STARTING)
        startServer()
        startCamera()
        return START_NOT_STICKY
    }

    private fun startServer() {
        try {
            server = BridgeHttpServer(Prefs.PORT, { Prefs.token(this) }, { status.label }).also {
                it.start(5000, false) // 소켓 읽기 타임아웃 5초, 데몬 스레드 아님
            }
            Log.i(TAG, "HTTP server on 127.0.0.1:${Prefs.PORT}")
        } catch (e: Exception) {
            setStatus(Status.ERROR, "HTTP 서버 시작 실패 (포트 ${Prefs.PORT}): ${e.message}")
            stopSelf()
        }
    }

    private fun startCamera() {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            try {
                val provider = future.get()
                cameraProvider = provider
                val selector = ResolutionSelector.Builder()
                    .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
                    // LLM에는 긴 변 1024px이면 충분하므로(OpenAI 계열은 짧은 변 768로 처리) 1280×960을 요청
                    .setResolutionStrategy(
                        ResolutionStrategy(Size(1280, 960), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER),
                    )
                    .build()
                val ia = ImageAnalysis.Builder()
                    .setResolutionSelector(selector)
                    .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .setTargetRotation(Surface.ROTATION_0)
                    .build()
                ia.setAnalyzer(analyzerExecutor, ::onFrame)
                analysis = ia
                provider.unbindAll()
                camera = provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, ia).also {
                    it.cameraControl.setLinearZoom(Prefs.zoom(this))
                }
                startOrientationTracking(ia)
                setStatus(Status.RUNNING)
            } catch (e: Exception) {
                Log.e(TAG, "camera start failed", e)
                setStatus(Status.ERROR, "카메라 시작 실패: ${e.message}")
            }
        }, mainExecutor)
    }

    /** 휴대폰을 가로/세로로 들어도 사진이 바로 서도록 targetRotation을 갱신 */
    private fun startOrientationTracking(ia: ImageAnalysis) {
        orientationListener = object : OrientationEventListener(this) {
            override fun onOrientationChanged(orientation: Int) {
                if (orientation == ORIENTATION_UNKNOWN) return
                val rotation = when (orientation) {
                    in 45 until 135 -> Surface.ROTATION_270
                    in 135 until 225 -> Surface.ROTATION_180
                    in 225 until 315 -> Surface.ROTATION_90
                    else -> Surface.ROTATION_0
                }
                if (ia.targetRotation != rotation) ia.targetRotation = rotation
            }
        }.also { if (it.canDetectOrientation()) it.enable() }
    }

    /** 약 5fps로 프레임을 비트맵으로 바꿔 보관 (배터리 절약) */
    private fun onFrame(image: ImageProxy) {
        image.use { img ->
            val now = System.currentTimeMillis()
            if (now - lastFrameAt < FRAME_INTERVAL_MS) return
            lastFrameAt = now
            val bitmap = img.toBitmap()
            val rotation = img.imageInfo.rotationDegrees
            // 카메라가 요청보다 큰 해상도를 주면 보관할 때 긴 변 MAX_STORE_EDGE로 줄인다 (회전과 한 번에 처리)
            val scale = minOf(1f, MAX_STORE_EDGE.toFloat() / maxOf(bitmap.width, bitmap.height))
            val upright = if (rotation == 0 && scale >= 1f) bitmap else {
                val m = Matrix().apply {
                    if (scale < 1f) postScale(scale, scale)
                    postRotate(rotation.toFloat())
                }
                Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, m, true)
            }
            FrameStore.update(upright)
        }
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        camera = null
        orientationListener?.disable()
        server?.stop()
        server = null
        analysis?.clearAnalyzer()
        cameraProvider?.unbindAll()
        analyzerExecutor.shutdown()
        FrameStore.clear()
        if (status != Status.ERROR) setStatus(Status.STOPPED)
        super.onDestroy()
    }

    private fun buildNotification(): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "카메라 브릿지", NotificationManager.IMPORTANCE_LOW),
        )
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getService(
            this, 1, Intent(this, BridgeService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentTitle("G2 카메라 브릿지 실행 중")
            .setContentText("127.0.0.1:${Prefs.PORT} · 후면 카메라 사용 중")
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(Notification.Action.Builder(null, "정지", stop).build())
            .build()
    }

    enum class Status(val label: String) {
        STOPPED("stopped"), STARTING("starting"), RUNNING("running"), ERROR("error")
    }

    companion object {
        private const val TAG = "BridgeService"
        private const val CHANNEL_ID = "bridge"
        private const val NOTIFICATION_ID = 1
        const val FRAME_INTERVAL_MS = 200L
        /** 보관 프레임의 긴 변 최대 크기 */
        private const val MAX_STORE_EDGE = 1280
        const val ACTION_STOP = "com.charles.g2camerabridge.STOP"

        @Volatile var status: Status = Status.STOPPED
            private set
        @Volatile var error: String = ""
            private set

        private fun setStatus(s: Status, err: String = "") {
            status = s
            error = err
            if (err.isNotEmpty()) Log.w(TAG, err)
        }

        @Volatile private var instance: BridgeService? = null

        /** 현재 줌 배율 (예: 1.0, 2.5). 카메라가 꺼져 있으면 null */
        val zoomRatio: Float?
            get() = instance?.camera?.cameraInfo?.zoomState?.value?.zoomRatio

        /** 줌 설정. linear는 0(최소)~1(최대). 저장해 두었다가 다음 시작 때도 적용한다 */
        fun setZoom(context: Context, linear: Float) {
            val v = linear.coerceIn(0f, 1f)
            Prefs.setZoom(context, v)
            instance?.camera?.cameraControl?.setLinearZoom(v)
        }

        fun start(context: Context) {
            context.startForegroundService(Intent(context, BridgeService::class.java))
        }

        fun stop(context: Context) {
            context.startService(Intent(context, BridgeService::class.java).setAction(ACTION_STOP))
        }
    }
}
