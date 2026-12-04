package com.ks.yugiohar

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.ImageFormat
import android.graphics.Rect
import android.graphics.YuvImage
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.os.Build
import android.os.Handler
import android.os.SystemClock
import android.os.HandlerThread
import android.util.Size
import java.io.ByteArrayOutputStream
import kotlin.math.abs
import kotlin.math.atan
import kotlin.math.tan

/**
 * Câmera do app pelo Camera2: abre QUALQUER id que o sistema deixe abrir, inclusive os que não aparecem na lista
 * (no Poco X6 Pro a grande-angular 0,6x é o id 2, 96°, invisível para o navegador/WebView e para o CameraX).
 * Entrega JPEG (~1280×960, até 20 por segundo) para a página, que desenha num canvas e usa como se fosse a câmera.
 * Ordem de tentativa: o id escolhido e, se falhar, o "0".
 */
class NativeCamera(private val ctx: Context, private val onJpeg: (ByteArray) -> Unit) {
    private val cm = ctx.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    private var thread: HandlerThread? = null
    private var handler: Handler? = null
    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var reader: ImageReader? = null
    private var lastSent = 0L
    @Volatile var status = "parada"; private set
    @Volatile var fovDeg = 68.0; private set
    @Volatile var openedId = ""; private set
    @Volatile var frames = 0L; private set
    /** Tempo médio (ms) de YUV→JPEG e idade média (ms) do quadro quando o app o recebe do sensor (só se o relógio do sensor é o do sistema; senão -1). Só medição: nada muda no que a página recebe. */
    @Volatile var jpegMs = 0.0; private set
    @Volatile var ageMs = -1.0; private set
    private var realtimeClock = false

    /** Campo de visão horizontal (graus) de um id, com o zoom aplicado. */
    fun fovOf(id: String, zoom: Float = 1f): Double {
        val ch = cm.getCameraCharacteristics(id)
        val fl = ch.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.firstOrNull() ?: return 68.0
        val w = ch.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE)?.width ?: return 68.0
        val half = atan((w / (2f * fl)).toDouble())
        return Math.toDegrees(2 * atan(tan(half) / zoom))
    }

    fun start(preferred: String) {
        stop()
        thread = HandlerThread("camera").also { it.start() }
        handler = Handler(thread!!.looper)
        val ids = listOf(preferred, "0").distinct()
        handler!!.post { tryOpen(ids, 0) }
    }

    @SuppressLint("MissingPermission")
    private fun tryOpen(ids: List<String>, i: Int) {
        if (i >= ids.size) { status = "erro: nenhuma câmera abriu ($status)"; return }
        val id = ids[i]
        try {
            cm.openCamera(id, object : CameraDevice.StateCallback() {
                override fun onOpened(d: CameraDevice) { device = d; openedId = id; configure(d, id) }
                override fun onDisconnected(d: CameraDevice) { d.close(); status = "desconectada (id $id)" }
                override fun onError(d: CameraDevice, error: Int) { d.close(); status = "id $id erro $error"; tryOpen(ids, i + 1) }
            }, handler)
        } catch (e: Exception) {
            status = "id $id: ${e.javaClass.simpleName} ${e.message}"
            tryOpen(ids, i + 1)
        }
    }

    private fun configure(d: CameraDevice, id: String) {
        try {
            val ch = cm.getCameraCharacteristics(id)
            val map = ch.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)!!
            val sizes = map.getOutputSizes(ImageFormat.YUV_420_888)
            // 4:3 mais perto de 1280 de largura (o sensor inteiro: mesmo campo de visão medido)
            val size = sizes.filter { abs(it.width * 3 - it.height * 4) < 8 }.minByOrNull { abs(it.width - 1280) }
                ?: sizes.minByOrNull { abs(it.width - 1280) } ?: Size(1280, 960)
            val r = ImageReader.newInstance(size.width, size.height, ImageFormat.YUV_420_888, 3)
            reader = r
            r.setOnImageAvailableListener({ rd ->
                val img = rd.acquireLatestImage() ?: return@setOnImageAvailableListener
                try {
                    val now = System.nanoTime()
                    if (now - lastSent >= 50_000_000L) {      // no máximo 20 quadros/s para a página
                        lastSent = now
                        if (realtimeClock) { val a = (SystemClock.elapsedRealtimeNanos() - img.timestamp) / 1e6; ageMs = if (ageMs < 0) a else 0.9 * ageMs + 0.1 * a }
                        val jpeg = toJpeg(img)
                        val ms = (System.nanoTime() - now) / 1e6; jpegMs = if (jpegMs == 0.0) ms else 0.9 * jpegMs + 0.1 * ms
                        onJpeg(jpeg)
                        frames++
                    }
                } finally { img.close() }
            }, handler)
            realtimeClock = ch.get(CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE) == CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE_REALTIME
            var zoom = 1f
            val req = d.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                addTarget(r.surface)
                set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
                if (Build.VERSION.SDK_INT >= 28) {
                    val modes = ch.get(CameraCharacteristics.DISTORTION_CORRECTION_AVAILABLE_MODES)
                    if (modes != null && CaptureRequest.DISTORTION_CORRECTION_MODE_HIGH_QUALITY in modes)
                        set(CaptureRequest.DISTORTION_CORRECTION_MODE, CaptureRequest.DISTORTION_CORRECTION_MODE_HIGH_QUALITY)
                }
                if (Build.VERSION.SDK_INT >= 30) {           // câmera lógica com zoom < 1 (0,6x): usa o mínimo
                    val zr = ch.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE)
                    if (zr != null && zr.lower < 1f) { zoom = zr.lower; set(CaptureRequest.CONTROL_ZOOM_RATIO, zoom) }
                }
            }
            fovDeg = fovOf(id, zoom)
            @Suppress("DEPRECATION")
            d.createCaptureSession(listOf(r.surface), object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) {
                    session = s
                    try {
                        s.setRepeatingRequest(req.build(), null, handler)
                        status = "id $id ${size.width}x${size.height} FOV ${"%.0f".format(fovDeg)}°" + (if (zoom < 1f) " zoom ${"%.2f".format(zoom)}" else "")
                    } catch (e: Exception) { status = "id $id repetição: ${e.message}" }
                }
                override fun onConfigureFailed(s: CameraCaptureSession) { status = "id $id: sessão recusada" }
            }, handler)
        } catch (e: Exception) { status = "id $id configurar: ${e.javaClass.simpleName} ${e.message}" }
    }

    private fun toJpeg(img: android.media.Image): ByteArray {
        val w = img.width; val h = img.height
        val nv21 = ByteArray(w * h * 3 / 2)
        val y = img.planes[0]; val u = img.planes[1]; val v = img.planes[2]
        val yb = y.buffer; val yRow = y.rowStride
        var o = 0
        for (row in 0 until h) { yb.position(row * yRow); yb.get(nv21, o, w); o += w }
        val ub = u.buffer; val vb = v.buffer; val cRow = u.rowStride; val cPix = u.pixelStride
        for (row in 0 until h / 2) for (col in 0 until w / 2) {
            val p = row * cRow + col * cPix
            nv21[o++] = vb.get(p); nv21[o++] = ub.get(p)
        }
        val out = ByteArrayOutputStream(w * h / 4)
        YuvImage(nv21, ImageFormat.NV21, w, h, null).compressToJpeg(Rect(0, 0, w, h), 85, out)
        return out.toByteArray()
    }

    fun stop() {
        try { session?.close() } catch (_: Exception) {}
        try { device?.close() } catch (_: Exception) {}
        try { reader?.close() } catch (_: Exception) {}
        session = null; device = null; reader = null
        thread?.quitSafely(); thread = null; handler = null
        status = "parada"
    }
}
