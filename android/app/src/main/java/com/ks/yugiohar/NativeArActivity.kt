package com.ks.yugiohar

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageFormat
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.Image
import android.media.ImageReader
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.util.Range
import android.util.Size
import android.view.Gravity
import android.view.MotionEvent
import android.view.Surface
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONArray
import org.json.JSONObject
import org.opencv.android.OpenCVLoader
import org.opencv.android.Utils
import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.MatOfByte
import org.opencv.core.MatOfPoint2f
import org.opencv.core.Point
import org.opencv.imgcodecs.Imgcodecs
import org.opencv.imgproc.Imgproc
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max
import kotlin.math.min

/**
 * Protótipo nativo (sem monstros): câmera Camera2 -> rastreio OpenCV -> o MESMO quadro é desenhado com a grade.
 * Serve para medir, no aparelho, se um app nativo fica mais fluido e firme que o site.
 * Uso: "Congelar" -> tocar os 4 cantos das duas fileiras do seu campo (cima-esq, cima-dir, baixo-dir, baixo-esq) ->
 * "Gravar 20 s" salva as medidas em Downloads.
 */
class NativeArActivity : AppCompatActivity(), SurfaceHolder.Callback {
    private lateinit var surface: SurfaceView
    private lateinit var freezeBtn: Button
    private lateinit var recBtn: Button
    private var thread: HandlerThread? = null
    private var handler: Handler? = null
    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var reader: ImageReader? = null
    @Volatile private var surfaceReady = false
    private var camInfo = "abrindo câmera"
    private var realtimeClock = false
    private var fov = 68.0

    // tudo abaixo só é usado na thread da câmera
    private val gray by lazy { Mat() }          // Mat só depois de o OpenCV carregar
    private var frozen: Mat? = null             // quadro cinza congelado esperando os 4 toques
    private var frozenColor: Mat? = null
    private val taps = ArrayList<Point>()
    private var tracker: Tracker? = null
    private var gridLines: List<Pair<Point, Point>> = emptyList()
    private var refJpg = ""
    private var quad: List<Point> = emptyList()
    private var wantFreeze = false
    private var autoTest = false
    private var frameNo = 0L
    private var rgbaBmp: Bitmap? = null
    private val dst = RectF()
    private val orbExec = Executors.newSingleThreadExecutor()
    private val orbBusy = AtomicBoolean(false)
    private var lostCount = 0
    private var wasOk = false
    private var lastCorr = 0.0
    private var orbRuns = 0
    private var rec: JSONArray? = null
    private var recStart = 0L
    private var lastDrawn = 0L
    private var lastTs = 0L
    private var camFrames = 0
    private var procSum = 0.0
    private var latSum = 0.0
    private var drawCount = 0
    private var statT = 0L
    private var statText = ""

    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(60, 230, 130); strokeWidth = 4f; style = Paint.Style.STROKE }
    private val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.YELLOW }
    private val label = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 34f; setShadowLayer(6f, 0f, 0f, Color.BLACK) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
        if (!OpenCVLoader.initLocal()) { Toast.makeText(this, "OpenCV não carregou", Toast.LENGTH_LONG).show(); finish(); return }
        autoTest = intent.getBooleanExtra("autotest", false)

        surface = SurfaceView(this)
        surface.holder.addCallback(this)
        surface.setOnTouchListener { _, e ->
            if (e.action == MotionEvent.ACTION_DOWN) { val x = e.x; val y = e.y; handler?.post { onTap(x, y) } }
            true
        }
        val root = FrameLayout(this)
        root.addView(surface, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        freezeBtn = Button(this).apply { text = "Congelar"; isAllCaps = false; setOnClickListener { handler?.post { wantFreeze = true } } }
        recBtn = Button(this).apply { text = "Gravar 20 s"; isAllCaps = false; setOnClickListener { handler?.post { startRec() } } }
        bar.addView(freezeBtn); bar.addView(recBtn)
        root.addView(bar, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL))
        setContentView(root)
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED)
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.CAMERA), 1)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) { if (surfaceReady) startCamera() }
        else Toast.makeText(this, "Sem permissão da câmera.", Toast.LENGTH_LONG).show()
    }

    override fun surfaceCreated(holder: SurfaceHolder) {}
    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) { surfaceReady = true; if (thread == null) startCamera() }
    override fun surfaceDestroyed(holder: SurfaceHolder) { surfaceReady = false; stopCamera() }
    override fun onDestroy() { stopCamera(); orbExec.shutdown(); super.onDestroy() }

    @SuppressLint("MissingPermission")
    private fun startCamera() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return
        val t = HandlerThread("nativo").also { it.start() }; thread = t
        val h = Handler(t.looper); handler = h
        val cm = getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val ids = listOf(Lens.get(this), "0").distinct()
        fun open(i: Int) {
            if (i >= ids.size) { camInfo = "nenhuma câmera abriu ($camInfo)"; Log.e(TAG, camInfo); return }
            try {
                cm.openCamera(ids[i], object : CameraDevice.StateCallback() {
                    override fun onOpened(d: CameraDevice) { device = d; configure(cm, d, ids[i], h) }
                    override fun onDisconnected(d: CameraDevice) { d.close() }
                    override fun onError(d: CameraDevice, error: Int) { d.close(); camInfo = "id ${ids[i]} erro $error"; open(i + 1) }
                }, h)
            } catch (e: Exception) { camInfo = "id ${ids[i]}: ${e.message}"; open(i + 1) }
        }
        h.post { open(0) }
    }

    private fun configure(cm: CameraManager, d: CameraDevice, id: String, h: Handler) {
        try {
            val ch = cm.getCameraCharacteristics(id)
            val map = ch.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)!!
            val sizes = map.getOutputSizes(ImageFormat.YUV_420_888)
            val size = sizes.filter { it.width * 3 == it.height * 4 }.minByOrNull { kotlin.math.abs(it.width - 800) }
                ?: sizes.minByOrNull { kotlin.math.abs(it.width - 800) } ?: Size(640, 480)
            realtimeClock = ch.get(CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE) == CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE_REALTIME
            val r = ImageReader.newInstance(size.width, size.height, ImageFormat.YUV_420_888, 3); reader = r
            r.setOnImageAvailableListener({ rd ->
                // só o quadro mais novo: os atrasados são descartados, sem fila
                val img = try { rd.acquireLatestImage() } catch (_: Exception) { null } ?: return@setOnImageAvailableListener
                try { onFrame(img) } catch (e: Exception) { Log.e(TAG, "quadro", e) } finally { img.close() }
            }, h)
            val req = d.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                addTarget(r.surface)
                set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
                val ranges = ch.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES)
                val best: Range<Int>? = ranges?.filter { it.upper == 30 }?.maxByOrNull { it.lower }
                if (best != null) set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, best)
            }
            fov = NativeCamera(this) {}.fovOf(id)
            @Suppress("DEPRECATION")
            d.createCaptureSession(listOf(r.surface), object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) {
                    session = s
                    try { s.setRepeatingRequest(req.build(), null, h); camInfo = "id $id ${size.width}x${size.height} FOV ${"%.0f".format(fov)}°" }
                    catch (e: Exception) { camInfo = "repetição: ${e.message}" }
                    Log.i(TAG, camInfo)
                }
                override fun onConfigureFailed(s: CameraCaptureSession) { camInfo = "sessão recusada"; Log.e(TAG, camInfo) }
            }, h)
        } catch (e: Exception) { camInfo = "configurar: ${e.message}"; Log.e(TAG, camInfo, e) }
    }

    private fun stopCamera() {
        val h = handler ?: return
        handler = null
        h.post {
            try { session?.close() } catch (_: Exception) {}
            try { device?.close() } catch (_: Exception) {}
            try { reader?.close() } catch (_: Exception) {}
            session = null; device = null; reader = null
        }
        thread?.quitSafely()
        try { thread?.join(1500) } catch (_: InterruptedException) {}
        thread = null
    }

    private fun yuvToMats(img: Image, rgba: Mat) {
        val w = img.width; val h = img.height
        val nv21 = ByteArray(w * h * 3 / 2)
        val y = img.planes[0]; val u = img.planes[1]; val v = img.planes[2]
        val yb = y.buffer; var o = 0
        for (row in 0 until h) { yb.position(row * y.rowStride); yb.get(nv21, o, w); o += w }
        val ub = u.buffer; val vb = v.buffer
        val uRow = ByteArray(ub.capacity()); ub.get(uRow)
        val vRow = ByteArray(vb.capacity()); vb.get(vRow)
        for (row in 0 until h / 2) for (col in 0 until w / 2) {
            val p = row * u.rowStride + col * u.pixelStride
            nv21[o++] = vRow[p]; nv21[o++] = uRow[p]
        }
        val yuv = Mat(h * 3 / 2, w, CvType.CV_8UC1); yuv.put(0, 0, nv21)
        Imgproc.cvtColor(yuv, rgba, Imgproc.COLOR_YUV2RGBA_NV21)
        gray.create(h, w, CvType.CV_8UC1); gray.put(0, 0, nv21.copyOf(w * h))
        yuv.release()
        // paisagem invertida: gira 180°
        @Suppress("DEPRECATION")
        if (windowManager.defaultDisplay.rotation == Surface.ROTATION_270) { Core.rotate(rgba, rgba, Core.ROTATE_180); Core.rotate(gray, gray, Core.ROTATE_180) }
    }

    private val rgba by lazy { Mat() }

    private fun onFrame(img: Image) {
        val t0 = SystemClock.elapsedRealtimeNanos()
        val ts = img.timestamp
        camFrames++; frameNo++
        yuvToMats(img, rgba)
        if (autoTest && frameNo == 45L) wantFreeze = true
        if (wantFreeze) {
            wantFreeze = false
            frozen?.release(); frozenColor?.release()
            frozen = gray.clone(); frozenColor = rgba.clone(); taps.clear(); tracker = null; gridLines = emptyList()
            if (autoTest) {
                val w = gray.cols().toDouble(); val h = gray.rows().toDouble()
                for (p in listOf(Point(w * .2, h * .35), Point(w * .8, h * .35), Point(w * .85, h * .75), Point(w * .15, h * .75))) addTap(p)
            }
        }
        val fz = frozenColor
        if (fz != null) { draw(fz, null); return }                       // esperando os 4 toques
        val tk = tracker
        var ok = false
        if (tk != null) {
            ok = tk.step(gray)
            if (wasOk && !ok) lostCount++
            wasOk = ok
            // ORB contra a referência fora desta thread; a cada 15 quadros, ou sempre que perdido
            if ((frameNo % 15L == 0L || !ok) && orbBusy.compareAndSet(false, true)) {
                val copy = gray.clone(); val then = tk.h?.clone(); val h = handler
                orbExec.execute {
                    val abs = try { tk.absolute(copy, then) } catch (e: Exception) { Log.e(TAG, "orb", e); null }
                    val posted = h?.post {
                        if (abs != null && tracker === tk) { lastCorr = tk.correct(abs, then, copy, gray); orbRuns++ }
                        abs?.h?.release(); then?.release(); copy.release(); orbBusy.set(false)
                    } ?: false
                    if (!posted) { copy.release(); orbBusy.set(false) }
                }
            }
        }
        val hm = tk?.h
        val proc = (SystemClock.elapsedRealtimeNanos() - t0) / 1e6
        draw(rgba, hm)
        val end = SystemClock.elapsedRealtimeNanos()
        val total = (end - t0) / 1e6
        val lat = (end - ts) / 1e6
        if (realtimeClock && (lat < 0 || lat > 2000)) realtimeClock = false
        val latency = if (realtimeClock) lat else -1.0
        procSum += total; latSum += latency; drawCount++
        record(ts, end, proc, total, latency, ok, tk, hm)
        if (end - statT > 1_000_000_000L) {
            val secs = (end - statT) / 1e9
            if (statT != 0L) {
                statText = "$camInfo · ${"%.1f".format(drawCount / secs)} quadros/s · ${"%.0f".format(procSum / max(1, drawCount))} ms" +
                    (if (realtimeClock) " · câmera→desenho ${"%.0f".format(latSum / max(1, drawCount))} ms" else " · relógio da câmera não comparável") +
                    (if (tk == null) "\ntoque em Congelar" else "\npontos ${tk.inliers} · perdas $lostCount · ORB $orbRuns (${"%.1f".format(lastCorr)} px)")
                Log.i(TAG, statText.replace("\n", " · "))
            }
            statT = end; drawCount = 0; procSum = 0.0; latSum = 0.0
        }
        lastDrawn = end; lastTs = ts
    }

    private fun onTap(x: Float, y: Float) {
        val f = frozen ?: return
        if (dst.width() <= 0) return
        addTap(Point(((x - dst.left) / dst.width() * f.cols()).toDouble(), ((y - dst.top) / dst.height() * f.rows()).toDouble()))
        frozenColor?.let { draw(it, null) }
    }

    private fun addTap(p: Point) {
        val f = frozen ?: return
        taps.add(p)
        if (taps.size < 4) return
        quad = taps.toList()
        val unit = MatOfPoint2f(Point(0.0, 0.0), Point(5.0, 0.0), Point(5.0, 2.0), Point(0.0, 2.0))
        val q = MatOfPoint2f(*quad.toTypedArray())
        val g = Imgproc.getPerspectiveTransform(unit, q)
        val ends = ArrayList<Point>()
        for (i in 0..5) { ends.add(Point(i.toDouble(), 0.0)); ends.add(Point(i.toDouble(), 2.0)) }
        for (j in 0..2) { ends.add(Point(0.0, j.toDouble())); ends.add(Point(5.0, j.toDouble())) }
        val a = MatOfPoint2f(*ends.toTypedArray()); val b = MatOfPoint2f()
        Core.perspectiveTransform(a, b, g)
        val pts = b.toArray()
        gridLines = (pts.indices step 2).map { Pair(pts[it], pts[it + 1]) }
        refJpg = jpeg(f)
        val tk = Tracker(f)
        // a referência é o próprio quadro congelado: o ORB acha a pose no primeiro quadro novo
        tracker = tk; wasOk = false; lostCount = 0; orbRuns = 0
        Log.i(TAG, "referência: ${tk.refFeatures} pontos ORB")
        frozen?.release(); frozen = null; frozenColor?.release(); frozenColor = null
        unit.release(); q.release(); g.release(); a.release(); b.release()
    }

    private fun draw(frame: Mat, hm: Mat?) {
        if (!surfaceReady) return
        var bmp = rgbaBmp
        if (bmp == null || bmp.width != frame.cols() || bmp.height != frame.rows()) { bmp = Bitmap.createBitmap(frame.cols(), frame.rows(), Bitmap.Config.ARGB_8888); rgbaBmp = bmp }
        Utils.matToBitmap(frame, bmp)
        val holder = surface.holder
        val c: Canvas = (if (Build.VERSION.SDK_INT >= 26) holder.lockHardwareCanvas() else holder.lockCanvas()) ?: return
        try {
            val s = min(c.width / bmp!!.width.toFloat(), c.height / bmp.height.toFloat())
            val w = bmp.width * s; val h = bmp.height * s
            dst.set((c.width - w) / 2, (c.height - h) / 2, (c.width + w) / 2, (c.height + h) / 2)
            c.drawColor(Color.BLACK)
            c.drawBitmap(bmp, null as Rect?, dst, null)
            fun sx(p: Point) = dst.left + (p.x * s).toFloat()
            fun sy(p: Point) = dst.top + (p.y * s).toFloat()
            if (hm != null && gridLines.isNotEmpty()) {
                val src = MatOfPoint2f(*gridLines.flatMap { listOf(it.first, it.second) }.toTypedArray()); val out = MatOfPoint2f()
                Core.perspectiveTransform(src, out, hm)
                val p = out.toArray()
                for (i in p.indices step 2) c.drawLine(sx(p[i]), sy(p[i]), sx(p[i + 1]), sy(p[i + 1]), line)
                src.release(); out.release()
            }
            if (frozen != null) {
                for (p in taps) c.drawCircle(sx(p), sy(p), 14f, dot)
                val names = listOf("cima-esquerda", "cima-direita", "baixo-direita", "baixo-esquerda")
                c.drawText("Toque o canto ${names[taps.size.coerceAtMost(3)]} das suas duas fileiras (${taps.size}/4)", 30f, 150f, label)
            }
            statText.split("\n").forEachIndexed { i, t -> c.drawText(t, 30f, 55f + i * 40f, label) }
            if (tracker != null && hm == null) c.drawText("Rastreio perdido: aponte para o campo", 30f, 150f, label)
        } finally { holder.unlockCanvasAndPost(c) }
    }

    private fun jpeg(m: Mat): String {
        val buf = MatOfByte(); Imgcodecs.imencode(".jpg", m, buf)
        val s = Base64.encodeToString(buf.toArray(), Base64.NO_WRAP); buf.release(); return s
    }

    private fun matJson(m: Mat?): Any {
        if (m == null) return JSONObject.NULL
        val a = JSONArray(); for (r in 0..2) for (c in 0..2) a.put(m.get(r, c)[0]); return a
    }

    private fun startRec() {
        if (tracker == null) { runOnUiThread { Toast.makeText(this, "Primeiro Congelar e tocar os 4 cantos.", Toast.LENGTH_LONG).show() }; return }
        rec = JSONArray(); recStart = SystemClock.elapsedRealtimeNanos()
        runOnUiThread { recBtn.text = "Gravando…" }
    }

    private fun record(ts: Long, end: Long, proc: Double, total: Double, latency: Double, ok: Boolean, tk: Tracker?, hm: Mat?) {
        val r = rec ?: return
        val o = JSONObject()
        o.put("t", (end - recStart) / 1e6); o.put("itvCam", if (lastTs == 0L) 0.0 else (ts - lastTs) / 1e6)
        o.put("itvTela", if (lastDrawn == 0L) 0.0 else (end - lastDrawn) / 1e6)
        o.put("rastreioMs", proc); o.put("totalMs", total); o.put("cameraDesenhoMs", latency)
        o.put("ok", ok); o.put("pontos", tk?.inliers ?: 0); o.put("H", matJson(hm))
        if (r.length() % 15 == 0) o.put("jpg", jpeg(gray))          // quadros para conferir a precisão depois
        r.put(o)
        if (end - recStart < 20_000_000_000L) return
        rec = null
        val q = JSONArray(); for (p in quad) { q.put(p.x); q.put(p.y) }
        val all = JSONObject().put("app", "nativo-1").put("camera", camInfo).put("aparelho", "${Build.MANUFACTURER} ${Build.MODEL} Android ${Build.VERSION.RELEASE}")
            .put("relogioComparavel", realtimeClock).put("perdas", lostCount).put("orb", orbRuns).put("cantos", q).put("referencia", refJpg).put("quadros", r)
        save("nativo-${System.currentTimeMillis() / 1000}.json", all.toString())
    }

    private fun save(name: String, body: String) {
        val msg = try {
            if (Build.VERSION.SDK_INT >= 29) {
                val v = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name); put(MediaStore.Downloads.MIME_TYPE, "application/json")
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: throw IllegalStateException("sem uri")
                contentResolver.openOutputStream(uri)!!.use { it.write(body.toByteArray()) }
            } else File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), name).writeText(body)
            "Salvo em Downloads/$name"
        } catch (e: Exception) { "Erro ao salvar: ${e.message}" }
        Log.i(TAG, msg)
        runOnUiThread { recBtn.text = "Gravar 20 s"; Toast.makeText(this, msg, Toast.LENGTH_LONG).show() }
    }

    companion object { private const val TAG = "YGONative" }
}
