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
import android.os.Process
import android.util.Log
import android.util.Size
import org.opencv.android.Utils
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.imgproc.Imgproc
import java.io.ByteArrayOutputStream
import kotlin.math.abs
import kotlin.math.atan
import kotlin.math.tan

/**
 * Câmera do app pelo Camera2: abre QUALQUER id que o sistema deixe abrir, inclusive os que não aparecem na lista
 * (no Poco X6 Pro a grande-angular 0,6x é o id 2, 96°, invisível para o navegador/WebView e para o CameraX).
 * Entrega JPEG (~1280×960) para a página, no ritmo em que ela consegue consumir (até a taxa da câmera), sempre o quadro mais novo;
 * a página desenha num canvas e usa como se fosse a câmera.
 * Ordem de tentativa: o id escolhido e, se falhar, o "0".
 */
class NativeCamera(private val ctx: Context, private val canSend: () -> Boolean = { true }, private val pose: NativePose? = null,
                   private val direct: DirectVideo? = null, private val canPost: () -> Boolean = { false }, private val onJpeg: (ByteArray) -> Unit) {
    private val cm = ctx.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    private var thread: HandlerThread? = null
    private var handler: Handler? = null
    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var reader: ImageReader? = null
    @Volatile var status = "parada"; private set
    @Volatile var fovDeg = 68.0; private set
    @Volatile var openedId = ""; private set
    @Volatile var frames = 0L; private set
    /** Tempo médio (ms) de YUV→JPEG e idade média (ms) do quadro quando o app o recebe do sensor (só se o relógio do sensor é o do sistema; senão -1). Só medição: nada muda no que a página recebe. */
    @Volatile var jpegMs = 0.0; private set
    @Volatile var ageMs = -1.0; private set
    private var realtimeClock = false
    @Volatile var sentPerSec = 0.0; private set
    private var rateT = 0L
    private var rateN = 0

    /** Tempo médio (ms) para converter o quadro para a tela do app (modo vídeo direto). */
    @Volatile var drawMs = 0.0; private set
    private var yuv: Mat? = null
    private var rgba = Mat()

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
        thread = HandlerThread("camera", Process.THREAD_PRIORITY_DISPLAY).also { it.start() }   // o rastreio não pode ficar atrás da visão em JS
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
                    // rastreio nativo: todo quadro da câmera, mesmo os que não vão para a página (uma falha nele não para a câmera)
                    var posed = false
                    if (pose != null) try { pose.onFrame(img); posed = true } catch (e: Exception) { Log.e("YGOCam", "rastreio", e) }
                    if (direct != null && direct.on && posed) { try { directFrame(direct, img) } catch (e: Exception) { Log.e("YGOCam", "vídeo direto", e) }; return@setOnImageAvailableListener }
                    // v0.6: quem dita o ritmo é a página (canSend). Antes: "no máximo 1 a cada 50 ms" numa câmera de 33 ms = só 15/s.
                    if (canSend()) {
                        val now = System.nanoTime()
                        val jpeg = toJpeg(img)
                        val ms = (System.nanoTime() - now) / 1e6; jpegMs = if (jpegMs == 0.0) ms else 0.9 * jpegMs + 0.1 * ms
                        // idade do quadro no envio (sensor -> agora): vai no rodapé "YGT1" + float32; a página usa como horário de captura
                        var age = -1.0
                        if (realtimeClock) { age = (SystemClock.elapsedRealtimeNanos() - img.timestamp) / 1e6; ageMs = if (ageMs < 0) age else 0.9 * ageMs + 0.1 * age }
                        onJpeg(withAge(if (posed) jpeg + pose!!.block() else jpeg, age.toFloat()))
                        frames++; rateN++
                        if (now - rateT > 2_000_000_000L) {
                            if (rateT != 0L) { sentPerSec = rateN * 1e9 / (now - rateT); Log.i("YGOCam", "enviados %.1f/s · JPEG %.0f ms · idade %.0f ms".format(sentPerSec, jpegMs, ageMs)) }
                            rateT = now; rateN = 0
                        }
                    }
                } finally { img.close() }
            }, handler)
            realtimeClock = ch.get(CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE) == CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE_REALTIME
            var zoom = 1f
            val req = d.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                addTarget(r.surface)
                set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
                // teto 30 fps com o maior mínimo até 24: mantém quadros frequentes sem forçar exposição curta demais no escuro
                val ranges = ch.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES)
                val fpsRange = ranges?.filter { it.upper == 30 && it.lower <= 24 }?.maxByOrNull { it.lower }
                if (fpsRange != null) set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, fpsRange)
                if (Build.VERSION.SDK_INT >= 28) {
                    val modes = ch.get(CameraCharacteristics.DISTORTION_CORRECTION_AVAILABLE_MODES)
                    if (modes != null && CaptureRequest.DISTORTION_CORRECTION_MODE_FAST in modes)      // FAST: não reduz a taxa nem atrasa o quadro
                        set(CaptureRequest.DISTORTION_CORRECTION_MODE, CaptureRequest.DISTORTION_CORRECTION_MODE_FAST)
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

    /** Vídeo direto: o quadro vai para um bitmap do app e a página recebe a pose; o JPEG só vai junto quando ela pede. */
    private fun directFrame(video: DirectVideo, img: android.media.Image) {
        video.view.post { video.expire() }
        if (!video.canSend() || !canPost()) return
        val w = img.width; val h = img.height
        val (slot, bmp) = video.acquire(w, h) ?: return
        val t0 = System.nanoTime()
        fillNv21(img)
        val src = yuv?.takeIf { it.rows() == h * 3 / 2 && it.cols() == w } ?: Mat(h * 3 / 2, w, CvType.CV_8UC1).also { yuv?.release(); yuv = it }
        src.put(0, 0, nv21)
        Imgproc.cvtColor(src, rgba, Imgproc.COLOR_YUV2RGBA_NV21)
        Utils.matToBitmap(rgba, bmp)
        val ms = (System.nanoTime() - t0) / 1e6; drawMs = if (drawMs == 0.0) ms else 0.9 * drawMs + 0.1 * ms
        val block = pose!!.block()
        val payload = if (video.takeJpegRequest()) {
            val t1 = System.nanoTime()
            val j = encodeJpeg(w, h) + block
            val e = (System.nanoTime() - t1) / 1e6; jpegMs = if (jpegMs == 0.0) e else 0.9 * jpegMs + 0.1 * e
            j
        } else block
        var age = -1.0
        if (realtimeClock) { age = (SystemClock.elapsedRealtimeNanos() - img.timestamp) / 1e6; ageMs = if (ageMs < 0) age else 0.9 * ageMs + 0.1 * age }
        video.push(pose.lastId, slot)
        onJpeg(withAge(payload, age.toFloat()))
        frames++
    }

    private var nv21 = ByteArray(0)
    private var uRow = ByteArray(0)
    private var vRow = ByteArray(0)
    private val jpegOut = ByteArrayOutputStream(1 shl 19)

    private fun toJpeg(img: android.media.Image): ByteArray { fillNv21(img); return encodeJpeg(img.width, img.height) }

    private fun fillNv21(img: android.media.Image) {
        val w = img.width; val h = img.height
        if (nv21.size != w * h * 3 / 2) nv21 = ByteArray(w * h * 3 / 2)
        val y = img.planes[0]; val u = img.planes[1]; val v = img.planes[2]
        val yb = y.buffer; val yRow = y.rowStride
        var o = 0
        for (row in 0 until h) { yb.position(row * yRow); yb.get(nv21, o, w); o += w }
        // croma: copia cada linha de uma vez e intercala no array (ler byte a byte do ByteBuffer era lento)
        val ub = u.buffer; val vb = v.buffer; val cRow = u.rowStride; val cPix = u.pixelStride
        if (uRow.size < cRow) { uRow = ByteArray(cRow); vRow = ByteArray(cRow) }
        val last = (w / 2 - 1) * cPix + 1
        for (row in 0 until h / 2) {
            ub.position(row * cRow); ub.get(uRow, 0, minOf(last, ub.remaining()))
            vb.position(row * cRow); vb.get(vRow, 0, minOf(last, vb.remaining()))
            var p = 0
            for (col in 0 until w / 2) { nv21[o++] = vRow[p]; nv21[o++] = uRow[p]; p += cPix }
        }
    }

    private fun encodeJpeg(w: Int, h: Int): ByteArray {
        jpegOut.reset()
        YuvImage(nv21, ImageFormat.NV21, w, h, null).compressToJpeg(Rect(0, 0, w, h), 85, jpegOut)
        return jpegOut.toByteArray()
    }

    private fun withAge(jpeg: ByteArray, age: Float): ByteArray {
        val out = jpeg.copyOf(jpeg.size + 8)
        java.nio.ByteBuffer.wrap(out, jpeg.size, 8).order(java.nio.ByteOrder.LITTLE_ENDIAN).put("YGT1".toByteArray()).putFloat(age)
        return out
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
