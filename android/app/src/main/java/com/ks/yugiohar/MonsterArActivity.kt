package com.ks.yugiohar

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.Image
import android.media.ImageReader
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.HandlerThread
import android.os.Process
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import android.util.Log
import android.util.Size
import android.view.Choreographer
import android.view.Gravity
import android.view.MotionEvent
import android.view.Surface
import android.view.TextureView
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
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
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * AR 100% no aparelho, sem a página do site: câmera (Camera2) -> rastreio (Tracker) -> quadro, grade e monstros 3D desenhados
 * no mesmo passo da tela. Cartas reconhecidas pela arte (CardId), uma casa por vez, em outra thread.
 * Uso: "Congelar" -> tocar os 4 cantos de fora das molduras das suas duas fileiras.
 */
class MonsterArActivity : AppCompatActivity() {
    private class Shot(val bmp: Bitmap, val h: DoubleArray?, val frozen: Boolean)

    // thread da tela
    private lateinit var screen: ScreenView
    private lateinit var d3: Monsters3D
    private lateinit var texture: TextureView
    private lateinit var status: TextView
    private lateinit var freezeBtn: Button
    private lateinit var recBtn: Button
    private var shot: Shot? = null
    private var taps: List<DoubleArray> = emptyList()      // em px da imagem de rastreio (640)
    private var message = ""
    private var running = false
    private var screenFrames = 0
    private var statAt = 0L
    private var screenFps = 0.0
    private lateinit var store: ModelStore

    // entre threads
    private val slots = arrayOfNulls<Bitmap>(4)
    @Volatile private var latest: Shot? = null
    @Volatile private var onScreen: Bitmap? = null
    @Volatile private var fov = 68.0
    @Volatile private var camInfo = "abrindo câmera"
    @Volatile private var camFps = 0.0
    @Volatile private var trackMs = 0.0
    @Volatile private var idMs = 0.0
    @Volatile private var lost = 0
    @Volatile private var points = 0

    // thread da câmera
    private var thread: HandlerThread? = null
    private var handler: Handler? = null
    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var reader: ImageReader? = null
    private val frames by lazy { Frames() }
    private val rgba get() = frames.rgba                    // imagem da tela
    private val small get() = frames.small                  // cinza 640 do rastreio
    private var frozenSmall: Mat? = null
    private var frozenColor: Mat? = null
    private val camTaps = ArrayList<DoubleArray>()
    private var tracker: Tracker? = null
    private var fieldToRef: DoubleArray? = null
    private var wantFreeze = false
    private var frameNo = 0L
    private var wasOk = false
    private val orbExec = Executors.newSingleThreadExecutor()
    private val orbBusy = AtomicBoolean(false)
    private val orbDone = ConcurrentLinkedQueue<() -> Unit>()
    private var rateAt = 0L
    private var rateN = 0

    // thread do reconhecimento
    private val idExec = Executors.newSingleThreadExecutor { r -> Thread({ Process.setThreadPriority(Process.THREAD_PRIORITY_DEFAULT); r.run() }, "cartas") }
    private val idBusy = AtomicBoolean(false)
    private var zones: Zones? = null
    @Volatile private var generation = 0                   // muda a cada cadastro: leituras antigas são ignoradas

    // gravação
    @Volatile private var recUntil = 0L
    private val recFrames = JSONArray()
    private val recEvents = JSONArray()
    private val recCrops = JSONArray()                     // casas na resolução usada para ler as cartas
    private var cropLast = 0L
    private var recLast = 0L
    private var autoTest = false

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
        store = ModelStore(this)

        screen = ScreenView(this)
        texture = TextureView(this)
        d3 = Monsters3D(texture)
        d3.onShown = { zone, id, ms -> Log.i(TAG, "$id visível em $zone após $ms ms"); event("modelo", Field.MONSTER_ZONES.first { it.name == zone }, "$id $ms ms") }
        screen.setOnTouchListener { _, e -> if (e.action == MotionEvent.ACTION_DOWN) onTouchScreen(e.x, e.y); true }
        val root = FrameLayout(this)
        val fill = { FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT) }
        root.addView(screen, fill()); root.addView(texture, fill())
        texture.isClickable = false
        status = TextView(this).apply { setTextColor(Color.WHITE); textSize = 12f; setShadowLayer(5f, 0f, 0f, Color.BLACK); setPadding(24, 12, 24, 0) }
        root.addView(status, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP))
        val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        fun button(label: String, action: () -> Unit) = Button(this).apply { text = label; isAllCaps = false; setOnClickListener { action() }; bar.addView(this) }
        freezeBtn = button("Congelar") { handler?.post { if (frozenColor != null) unfreeze() else wantFreeze = true } }
        button("Atacar") { d3.playAll("Attack") }
        recBtn = button("Gravar 20 s") { startRecording() }
        button("Atualizar modelos") { refreshModels() }
        button("Trocar modelo (.glb)") { picker.launch(arrayOf("*/*")) }
        button("Versão do site") { startActivity(Intent(this, WebArActivity::class.java)) }
        val scroll = HorizontalScrollView(this).apply { addView(bar) }
        root.addView(scroll, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL))
        setContentView(root)
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED)
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.CAMERA), 1)
        loadCards()
        refreshModels()
    }

    private fun loadCards() {
        idExec.execute {
            try {
                val json = store.cardIndex() ?: error("sem cartas-indice.json no aparelho")
                val id = CardId(json) { Base64.decode(it, Base64.DEFAULT) }
                zones?.reset()
                zones?.close(); zones = Zones(id, listener)
                Log.i(TAG, "cartas: ${id.cards.size} artes; modelos: ${store.models().size}")
            } catch (e: Exception) { Log.e(TAG, "índice de cartas", e); say("Índice de cartas: ${e.message}") }
        }
    }

    private fun refreshModels() {
        Thread {
            val before = store.cardIndex()
            val r = store.refresh { say(it) }
            say(r); Log.i(TAG, r)
            if (store.cardIndex() != before) { generation++; loadCards(); runOnUiThread { d3.flush() } }
        }.start()
    }

    private val picker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri == null) return@registerForActivityResult
        Thread {
            try {
                val name = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null } ?: "modelo.glb"
                val data = contentResolver.openInputStream(uri)!!.use { it.readBytes() }
                say(store.import(name, data))
                generation++; idExec.execute { zones?.reset() }; runOnUiThread { d3.flush() }
            } catch (e: Exception) { say("Não importei: ${e.message}") }
        }.start()
    }

    private fun say(text: String) = runOnUiThread { message = text }

    private val listener = object : Zones.Listener {
        override fun entered(zone: Field.Zone, card: CardId.Card, defense: Boolean) {
            event("entrou", zone, "${card.name} ${if (defense) "DEF" else "ATK"}")
            val m = store.forCard(card.passcode)
            if (m == null) { say("${card.name}: sem modelo 3D"); return }
            val mine = generation
            remember(m.id)
            val bytes = try { store.bytes(m) } catch (e: Exception) { say("${m.name}: ${e.message}"); return }
            runOnUiThread { if (mine == generation) { d3.summon(zone, m, bytes, defense); message = "${card.name} ${if (defense) "(defesa)" else "(ataque)"}" } }
        }
        override fun likely(card: CardId.Card) { store.forCard(card.passcode)?.let { prepare(it) } }
        override fun turned(zone: Field.Zone, defense: Boolean) { event("virou", zone, if (defense) "DEF" else "ATK"); runOnUiThread { d3.setDefense(zone.name, defense) } }
        override fun left(zone: Field.Zone) { event("saiu", zone, ""); runOnUiThread { d3.remove(zone.name) } }
        override fun read(zone: Field.Zone, result: CardId.Result?) { event("leitura", zone, result?.let { "${it.card.name} ${it.score}/${it.second} volta ${it.turn}" } ?: "nada") }
    }

    private val prefs by lazy { getSharedPreferences("ygo", Context.MODE_PRIVATE) }
    private fun recent() = prefs.getString("recentes", "")!!.split(',').filter { it.isNotEmpty() }
    private fun remember(id: String) { prefs.edit().putString("recentes", (listOf(id) + recent()).distinct().take(Monsters3D.WARM).joinToString(",")).apply() }

    /** Carrega o modelo escondido para aparecer na hora quando a carta for confirmada. Fora da thread da tela. */
    private fun prepare(m: ModelStore.Model) {
        val mine = generation
        val bytes = try { store.bytes(m) } catch (e: Exception) { Log.w(TAG, "preparar ${m.id}", e); return }
        runOnUiThread { if (mine == generation) d3.prepare(m, bytes) }
    }

    /** Os monstros usados por último, prontos antes de as cartas serem lidas. */
    private fun warmUp() {
        idExec.execute { val list = store.models(); recent().mapNotNull { id -> list.firstOrNull { it.id == id } }.forEach { prepare(it) } }
    }

    private fun event(kind: String, zone: Field.Zone, text: String) {
        if (kind != "leitura") Log.i(TAG, "$kind ${zone.name} $text")
        if (SystemClock.elapsedRealtime() < recUntil) synchronized(recFrames) { recEvents.put(JSONObject().put("t", SystemClock.elapsedRealtime()).put("ev", kind).put("k", zone.name).put("v", text)) }
    }

    // ------------------------------------------------------------ tela
    private val ticker = object : Choreographer.FrameCallback {
        override fun doFrame(t: Long) {
            if (!running) return
            Choreographer.getInstance().postFrameCallback(this)
            val s = latest
            if (s != null && s !== shot) {
                shot = s; onScreen = s.bmp; screen.invalidate()
                val h = s.h
                if (h != null) {
                    val c = lens(s.bmp.width, s.bmp.height)
                    // pose pela imagem de 640; a lente da tela é a mesma imagem ampliada e recortada
                    Field.pose(h, c[0], c[1], c[2])?.let { pose ->
                        val feet = HashMap<String, DoubleArray>()
                        for (z in Field.MONSTER_ZONES) { val px = Field.apply(h, z.x, z.z); Field.ground(pose, c[0], c[1], c[2], px[0], px[1])?.let { feet[z.name] = it } }
                        d3.setPose(pose, feet)
                    }
                    d3.setLens(c[3], c[4], c[5])
                }
                texture.alpha = if (h != null) 1f else 0.25f
            }
            d3.frame(t)
            screenFrames++
            val now = SystemClock.elapsedRealtime()
            if (now - statAt >= 1000) {
                screenFps = screenFrames * 1000.0 / (now - statAt); screenFrames = 0; statAt = now
                status.text = statusText()
            }
        }
    }

    /** [f, cx, cy] na imagem de 640 e [f, cx, cy] na tela. */
    private fun lens(bw: Int, bh: Int): DoubleArray {
        val w = 640.0; val h = 640.0 * bh / bw
        val f = w / 2 / Math.tan(Math.toRadians(fov / 2))
        val k = Field.cover(w, h, screen.width.toDouble(), screen.height.toDouble())
        return doubleArrayOf(f, w / 2, h / 2, f * k[0], w / 2 * k[0] + k[1], h / 2 * k[0] + k[2])
    }

    private fun statusText(): String {
        val step = when {
            shot?.frozen == true -> "Toque o canto ${NAMES[taps.size.coerceAtMost(3)]} das molduras das suas duas fileiras (${taps.size}/4)"
            shot?.h != null -> "Campo fixado · coloque as cartas · $message"
            tracked -> "Campo perdido: aponte para o tapete"
            else -> "Aponte para o campo e toque em Congelar · $message"
        }
        return "$step\ntela %.0f/s · câmera %.0f/s · rastreio %.0f ms · pontos %d · perdas %d · carta %.0f ms · monstros %d".format(screenFps, camFps, trackMs, points, lost, idMs, d3.readyCount)
    }
    @Volatile private var tracked = false

    private fun onTouchScreen(x: Float, y: Float) {
        val s = shot ?: return
        val k = Field.cover(640.0, 640.0 * s.bmp.height / s.bmp.width, screen.width.toDouble(), screen.height.toDouble())
        val p = doubleArrayOf((x - k[1]) / k[0], (y - k[2]) / k[0])
        if (s.frozen) handler?.post { addTap(p) } else d3.playAll("Attack")
    }

    /** Câmera + grade + toques, no mesmo recorte "cover" que o 3D usa. */
    private inner class ScreenView(ctx: Context) : android.view.View(ctx) {
        private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
        private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(60, 230, 130); strokeWidth = 3f; style = Paint.Style.STROKE }
        private val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.YELLOW }
        private val rect = RectF()
        private val path = Path()
        override fun onDraw(canvas: Canvas) {
            canvas.drawColor(Color.BLACK)
            val s = shot ?: return
            val k = Field.cover(640.0, 640.0 * s.bmp.height / s.bmp.width, width.toDouble(), height.toDouble())
            rect.set(k[1].toFloat(), k[2].toFloat(), (k[1] + 640 * k[0]).toFloat(), (k[2] + 640.0 * s.bmp.height / s.bmp.width * k[0]).toFloat())
            canvas.drawBitmap(s.bmp, null, rect, paint)
            fun sx(p: DoubleArray) = (p[0] * k[0] + k[1]).toFloat()
            fun sy(p: DoubleArray) = (p[1] * k[0] + k[2]).toFloat()
            if (s.frozen) { taps.forEach { canvas.drawCircle(sx(it), sy(it), 12f, dot) }; return }
            val h = s.h ?: return
            for (zone in Field.MONSTER_ZONES) {
                val q = Field.cardCorners(zone, 0).map { Field.apply(h, it[0], it[1]) }
                path.reset(); path.moveTo(sx(q[0]), sy(q[0])); for (i in 1..3) path.lineTo(sx(q[i]), sy(q[i])); path.close()
                canvas.drawPath(path, line)
            }
        }
    }

    // ------------------------------------------------------------ câmera
    private fun addTap(p: DoubleArray) {
        if (frozenSmall == null) return
        camTaps.add(p)
        publishTaps()
        if (camTaps.size < 4) return
        if (!Field.validTaps(camTaps)) { camTaps.clear(); publishTaps(); say("Cantos fora de ordem: cima-esquerda, cima-direita, baixo-direita, baixo-esquerda"); return }
        val a = MatOfPoint2f(*Field.CORNERS.map { Point(it[0], it[1]) }.toTypedArray())
        val b = MatOfPoint2f(*camTaps.map { Point(it[0], it[1]) }.toTypedArray())
        val m = Imgproc.getPerspectiveTransform(a, b)
        fieldToRef = DoubleArray(9) { m.get(it / 3, it % 3)[0] }
        listOf(a, b, m).forEach { it.release() }
        val tk = Tracker(frozenSmall!!)
        tracker = tk; tracked = true; wasOk = false; lost = 0; frameNo = 0
        generation++
        idExec.execute { zones?.reset() }
        runOnUiThread { d3.clear(); freezeBtn.text = "Refazer"; message = ""; warmUp() }
        frozenSmall?.release(); frozenSmall = null; frozenColor?.release(); frozenColor = null
        camTaps.clear(); publishTaps()
        Log.i(TAG, "campo fixado: ${tk.refFeatures} pontos ORB")
    }

    private fun publishTaps() { val copy = camTaps.map { it.copyOf() }; runOnUiThread { taps = copy; screen.invalidate() } }

    private fun slot(w: Int, h: Int): Bitmap {
        val busy = onScreen; val waiting = latest?.bmp
        val i = slots.indices.first { slots[it] == null || (slots[it] !== busy && slots[it] !== waiting) }
        var b = slots[i]
        if (b == null || b.width != w || b.height != h) { b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888); slots[i] = b }
        return b
    }

    private fun toMats(img: Image) {
        val y = img.planes[0]; val u = img.planes[1]; val v = img.planes[2]
        @Suppress("DEPRECATION")
        val flip = windowManager.defaultDisplay.rotation == Surface.ROTATION_270
        frames.load(img.width, img.height, y.buffer, y.rowStride, u.buffer, v.buffer, u.rowStride, u.pixelStride, flip)
    }

    private fun onFrame(img: Image) {
        val t0 = System.nanoTime()
        frameNo++
        // correções do ORB antes de trocar a imagem: [small] ainda é o último quadro rastreado
        while (true) (orbDone.poll() ?: break).invoke()
        toMats(img)
        if (autoTest && frameNo == 60L && tracker == null && frozenSmall == null) wantFreeze = true
        if (wantFreeze) {
            wantFreeze = false
            tracker = null; tracked = false; camTaps.clear()
            frozenSmall?.release(); frozenSmall = small.clone()
            frozenColor?.release(); frozenColor = rgba.clone()
            publishTaps()
            runOnUiThread { d3.clear(); freezeBtn.text = "Descongelar" }
            if (autoTest) {
                val w = small.cols().toDouble(); val h = small.rows().toDouble()
                for (p in listOf(w * .15 to h * .40, w * .85 to h * .40, w * .92 to h * .80, w * .08 to h * .80)) addTap(doubleArrayOf(p.first, p.second))
                runOnUiThread { autoSummon() }
            }
        }
        val frozen = frozenColor
        val h: DoubleArray?
        if (frozen != null) {
            val b = slot(frozen.cols(), frozen.rows()); Utils.matToBitmap(frozen, b); latest = Shot(b, null, true); h = null
        } else {
            val tk = tracker
            var hField: DoubleArray? = null
            if (tk != null) {
                val ok = tk.step(small)
                if (wasOk && !ok) lost++
                wasOk = ok
                if ((frameNo % 15L == 0L || !ok) && orbBusy.compareAndSet(false, true)) {
                    val copy = small.clone(); val then = tk.h?.clone()
                    orbExec.execute {
                        val abs = try { tk.absolute(copy, then) } catch (e: Exception) { Log.e(TAG, "orb", e); null }
                        orbDone.add {
                            if (abs != null && tracker === tk) tk.correct(abs, then, copy, small)
                            abs?.h?.release(); then?.release(); copy.release(); orbBusy.set(false)
                        }
                    }
                }
                val m = tk.h; val ref = fieldToRef
                if (m != null && ref != null) hField = Field.mul(DoubleArray(9) { m.get(it / 3, it % 3)[0] }, ref)
                points = tk.inliers
            }
            val b = slot(rgba.cols(), rgba.rows()); Utils.matToBitmap(rgba, b)
            latest = Shot(b, hField, false); h = hField
        }
        if (h != null) { recognize(h); record(h) } else record(null)
        val ms = (System.nanoTime() - t0) / 1e6; trackMs = if (trackMs == 0.0) ms else 0.9 * trackMs + 0.1 * ms
        rateN++
        val now = SystemClock.elapsedRealtime()
        if (now - rateAt >= 2000) { camFps = rateN * 1000.0 / (now - rateAt); rateAt = now; rateN = 0; Log.i(TAG, "$camInfo · câmera %.1f/s · quadro %.0f ms · tela %.1f/s · 3D %d quadros, %d monstros · carta %.0f ms · perdas %d".format(camFps, trackMs, screenFps, d3.rendered, d3.readyCount, idMs, lost)) }
    }

    private fun unfreeze() {
        frozenSmall?.release(); frozenSmall = null; frozenColor?.release(); frozenColor = null; camTaps.clear(); publishTaps()
        runOnUiThread { freezeBtn.text = "Congelar" }
    }

    private fun recognize(hField: DoubleArray) {
        if (!idBusy.compareAndSet(false, true)) return
        val gray = frames.fullCopy()
        val k = gray.cols() / 640.0
        val hFull = Field.mul(doubleArrayOf(k, 0.0, 0.0, 0.0, k, 0.0, 0.0, 0.0, 1.0), hField)
        idExec.execute {
            try {
                val t0 = System.nanoTime()
                zones?.step(gray, hFull, SystemClock.elapsedRealtime())
                val ms = (System.nanoTime() - t0) / 1e6; if (ms > 20) idMs = if (idMs == 0.0) ms else 0.8 * idMs + 0.2 * ms
            } catch (e: Exception) { Log.e(TAG, "carta", e) } finally {
                gray.release()
                handler?.postDelayed({ idBusy.set(false) }, 40) ?: idBusy.set(false)
            }
        }
    }

    /** Teste do emulador: sem cartas, invoca um monstro direto para conferir o desenho 3D. */
    private fun autoSummon() {
        freezeBtn.text = "Refazer"
        Thread {
            try {
                val list = store.models()
                for ((zone, id) in listOf(Field.MONSTER_ZONES[1] to "abyss_shark", Field.MONSTER_ZONES[3] to "bahamut_shark")) {
                    val m = list.first { it.id == id }; val b = store.bytes(m)
                    runOnUiThread { d3.summon(zone, m, b, zone.name == "M4") }
                }
            } catch (e: Exception) { Log.e(TAG, "autotest", e) }
        }.start()
    }

    // ------------------------------------------------------------ gravação
    private fun startRecording() {
        synchronized(recFrames) { while (recFrames.length() > 0) recFrames.remove(0); while (recEvents.length() > 0) recEvents.remove(0); while (recCrops.length() > 0) recCrops.remove(0) }
        recUntil = SystemClock.elapsedRealtime() + 20_000
        recBtn.text = "Gravando…"
        recBtn.postDelayed({
            val text = synchronized(recFrames) {
                JSONObject().put("app", BuildConfigInfo.VERSION).put("aparelho", "${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE}")
                    .put("camera", camInfo).put("fov", fov).put("status", status.text.toString()).put("ref", fieldToRef?.let { JSONArray(it.toList()) })
                    .put("quadros", recFrames).put("eventos", recEvents).put("recortes", recCrops).toString()
            }
            recBtn.text = "Gravar 20 s"
            save("nativo-ar-${System.currentTimeMillis() / 1000}.json", text)
        }, 20_300)
    }

    private fun record(h: DoubleArray?) {
        val now = SystemClock.elapsedRealtime()
        if (now >= recUntil || now - recLast < 200 || small.empty()) return
        recLast = now
        val jpg = MatOfByte(); Imgcodecs.imencode(".jpg", small, jpg)
        val o = JSONObject().put("t", now).put("jpg", Base64.encodeToString(jpg.toArray(), Base64.NO_WRAP)).put("h", h?.let { JSONArray(it.toList()) }).put("pontos", points).put("ms", trackMs).put("tela", screenFps)
        jpg.release()
        synchronized(recFrames) { recFrames.put(o) }
        if (h != null && now - cropLast >= 3000) { cropLast = now; recordCrop(h, now) }
    }

    private fun recordCrop(h: DoubleArray, now: Long) {
        val big = frames.fullCopy()
        val k = big.cols() / 640.0
        val hFull = Field.mul(doubleArrayOf(k, 0.0, 0.0, 0.0, k, 0.0, 0.0, 0.0, 1.0), h)
        val pts = Field.MONSTER_ZONES.flatMap { z -> Field.cardCorners(z, 0).map { Field.apply(hFull, it[0], it[1]) } }
        val x0 = pts.minOf { it[0] }.toInt().coerceIn(0, big.cols() - 2); val x1 = pts.maxOf { it[0] }.toInt().coerceIn(x0 + 1, big.cols())
        val y0 = pts.minOf { it[1] }.toInt().coerceIn(0, big.rows() - 2); val y1 = pts.maxOf { it[1] }.toInt().coerceIn(y0 + 1, big.rows())
        val part = big.submat(y0, y1, x0, x1); val jpg = MatOfByte(); Imgcodecs.imencode(".jpg", part, jpg)
        val o = JSONObject().put("t", now).put("x", x0).put("y", y0).put("h", JSONArray(hFull.toList())).put("jpg", Base64.encodeToString(jpg.toArray(), Base64.NO_WRAP))
        listOf(part, big, jpg).forEach { it.release() }
        synchronized(recFrames) { recCrops.put(o) }
    }

    private fun save(name: String, text: String) {
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                val v = ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, name); put(MediaStore.Downloads.MIME_TYPE, "application/json"); put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS) }
                val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: error("sem uri")
                contentResolver.openOutputStream(uri)!!.use { it.write(text.toByteArray()) }
            } else File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), name).writeText(text)
            Toast.makeText(this, "Salvo em Downloads/$name", Toast.LENGTH_LONG).show()
        } catch (e: Exception) { Toast.makeText(this, "Erro ao salvar: ${e.message}", Toast.LENGTH_LONG).show() }
    }

    // ------------------------------------------------------------ ciclo de vida
    override fun onResume() {
        super.onResume()
        if (!::screen.isInitialized) return
        running = true; statAt = SystemClock.elapsedRealtime(); Choreographer.getInstance().postFrameCallback(ticker)
        startCamera()
    }

    override fun onPause() { running = false; stopCamera(); super.onPause() }
    override fun onDestroy() { stopCamera(); orbExec.shutdown(); idExec.execute { zones?.close() }; idExec.shutdown(); if (::d3.isInitialized) d3.destroy(); super.onDestroy() }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) startCamera()
        else Toast.makeText(this, "Sem permissão da câmera.", Toast.LENGTH_LONG).show()
    }

    @SuppressLint("MissingPermission")
    private fun startCamera() {
        if (thread != null || ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return
        val t = HandlerThread("ar", Process.THREAD_PRIORITY_DISPLAY).also { it.start() }; thread = t
        val h = Handler(t.looper); handler = h
        val cm = getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val ids = listOf(Lens.get(this), "0").distinct()
        fun open(i: Int) {
            if (i >= ids.size) { say("Nenhuma câmera abriu ($camInfo)"); return }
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
            val sizes = ch.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)!!.getOutputSizes(android.graphics.ImageFormat.YUV_420_888)
            // a maior imagem 4:3 até 2600 que a câmera entrega a 30 quadros/s: cartas legíveis mesmo com a lente aberta
            val map = ch.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)!!
            val size = sizes.filter { kotlin.math.abs(it.width * 3 - it.height * 4) < 8 && it.width in 1280..2600 && map.getOutputMinFrameDuration(android.graphics.ImageFormat.YUV_420_888, it) <= 34_000_000L }
                .maxByOrNull { it.width } ?: sizes.minByOrNull { kotlin.math.abs(it.width - 1280) } ?: Size(1280, 960)
            val r = ImageReader.newInstance(size.width, size.height, android.graphics.ImageFormat.YUV_420_888, 3); reader = r
            r.setOnImageAvailableListener({ rd ->
                val img = try { rd.acquireLatestImage() } catch (_: Exception) { null } ?: return@setOnImageAvailableListener
                try { onFrame(img) } catch (e: Exception) { Log.e(TAG, "quadro", e) } finally { frames.release(); img.close() }
            }, h)
            var zoom = 1f
            val req = d.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                addTarget(r.surface)
                set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
                val ranges = ch.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES)
                // 30 fixos: no escuro a câmera caía para 15 e o campo andava aos saltos
                ranges?.filter { it.upper == 30 }?.maxByOrNull { it.lower }?.let { set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, it) }
                if (Build.VERSION.SDK_INT >= 28 && ch.get(CameraCharacteristics.DISTORTION_CORRECTION_AVAILABLE_MODES)?.contains(CaptureRequest.DISTORTION_CORRECTION_MODE_FAST) == true)
                    set(CaptureRequest.DISTORTION_CORRECTION_MODE, CaptureRequest.DISTORTION_CORRECTION_MODE_FAST)
                if (Build.VERSION.SDK_INT >= 30) ch.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE)?.let { if (it.lower < 1f) { zoom = it.lower; set(CaptureRequest.CONTROL_ZOOM_RATIO, zoom) } }
            }
            fov = NativeCamera(this) {}.fovOf(id, zoom)
            @Suppress("DEPRECATION")
            d.createCaptureSession(listOf(r.surface), object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) {
                    session = s
                    try { s.setRepeatingRequest(req.build(), null, h); camInfo = "id $id ${size.width}x${size.height} FOV ${"%.0f".format(fov)}°" }
                    catch (e: Exception) { camInfo = "repetição: ${e.message}" }
                    Log.i(TAG, camInfo)
                }
                override fun onConfigureFailed(s: CameraCaptureSession) { camInfo = "sessão recusada"; say(camInfo) }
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
        idBusy.set(false); orbBusy.set(false)
    }

    private companion object {
        const val TAG = "YGOAr"
        val NAMES = arrayOf("de cima à ESQUERDA", "de cima à DIREITA", "de baixo à DIREITA", "de baixo à ESQUERDA")
    }
}
