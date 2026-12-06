package com.ks.yugiohar

import android.Manifest
import android.app.ActivityManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.os.Build
import android.os.Bundle
import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.util.Size
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.camera2.interop.Camera2CameraInfo
import androidx.camera.camera2.interop.ExperimentalCamera2Interop
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.Executors
import kotlin.math.atan

/**
 * Etapa 1 do app: diagnóstico de câmera e sensores no aparelho real.
 * - Lista todas as câmeras (Camera2), inclusive ids que não aparecem na lista oficial, com distância focal e campo de visão.
 * - Abre cada câmera traseira pelo CameraX e mede quadros/s e resolução da análise (o que a visão vai receber).
 * - Mostra o zoom mínimo: abaixo de 1,0 = a ultrawide (0,6x) está acessível pela câmera lógica.
 * - Mede a frequência do giroscópio nativo (sem a permissão do navegador).
 * - "Abrir AR (site)" abre a página atual numa WebView do app.
 */
@androidx.annotation.OptIn(ExperimentalCamera2Interop::class)
class MainActivity : AppCompatActivity(), SensorEventListener {
    private lateinit var previewView: PreviewView
    private lateinit var info: TextView
    private lateinit var buttons: LinearLayout
    private var provider: ProcessCameraProvider? = null
    private var camera: Camera? = null
    private val analysisExec = Executors.newSingleThreadExecutor()
    private val ui = Handler(Looper.getMainLooper())

    @Volatile private var frames = 0L
    @Volatile private var analysisRes = "-"
    private var lastFrames = 0L
    private var fps = 0.0
    private var current = "-"
    private var camList = ""
    private var lastCrash = ""
    private var gyroN = 0L
    private var rotN = 0L
    private var lastGyroN = 0L
    private var lastRotN = 0L
    private var gyroHz = 0.0
    private var rotHz = 0.0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val root = FrameLayout(this)
        previewView = PreviewView(this)
        root.addView(previewView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        info = TextView(this).apply {
            setTextColor(Color.WHITE); textSize = 11f; setBackgroundColor(0x99000000.toInt()); setPadding(16, 12, 16, 12)
        }
        val scroll = ScrollView(this).apply { addView(info) }
        root.addView(scroll, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.START or Gravity.TOP).apply { bottomMargin = 160 })

        buttons = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val hs = HorizontalScrollView(this).apply { addView(buttons); setBackgroundColor(0x99000000.toInt()) }
        root.addView(hs, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))
        setContentView(root)
        // Android 15 desenha atrás das barras do sistema: afasta os botões delas
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val b = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars() or androidx.core.view.WindowInsetsCompat.Type.displayCutout())
            v.setPadding(b.left, b.top, b.right, b.bottom); insets
        }

        val crash = java.io.File(filesDir, "crash.txt")
        if (crash.exists()) { lastCrash = "ÚLTIMA FALHA:\n" + crash.readText().take(3000) + "\n\n"; crash.delete() }
        camList = try { "Lente do AR: ${Lens.get(this)}\n" + listCameras() } catch (e: Exception) { "Erro ao listar câmeras: $e\n" }
        info.text = lastCrash + camList

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) startCamera()
        else ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.CAMERA), 1)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) startCamera()
        else info.text = "Sem permissão da câmera.\n\n$camList"
    }

    override fun onResume() {
        super.onResume()
        val sm = getSystemService(SENSOR_SERVICE) as SensorManager
        for (type in intArrayOf(Sensor.TYPE_GYROSCOPE, Sensor.TYPE_GAME_ROTATION_VECTOR)) {
            val s = sm.getDefaultSensor(type) ?: continue
            try { sm.registerListener(this, s, SensorManager.SENSOR_DELAY_FASTEST) }
            catch (e: SecurityException) { sm.registerListener(this, s, SensorManager.SENSOR_DELAY_GAME) }
        }
        ui.post(tick)
    }

    override fun onPause() {
        super.onPause()
        (getSystemService(SENSOR_SERVICE) as SensorManager).unregisterListener(this)
        ui.removeCallbacks(tick)
    }

    override fun onDestroy() {
        super.onDestroy()
        analysisExec.shutdown()
    }

    override fun onSensorChanged(e: SensorEvent) {
        when (e.sensor.type) {
            Sensor.TYPE_GYROSCOPE -> gyroN++
            Sensor.TYPE_GAME_ROTATION_VECTOR -> rotN++
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    /** Todas as câmeras que o sistema deixa abrir (ids da lista oficial + ids 0..15 testados um a um + físicas). */
    private fun listCameras(): String {
        val cm = getSystemService(CAMERA_SERVICE) as CameraManager
        val listed = cm.cameraIdList.toSet()
        val sb = StringBuilder("CÂMERAS (Camera2)\n")
        fun line(id: String, tag: String): String? {
            val ch = try { cm.getCameraCharacteristics(id) } catch (e: Exception) { return null }
            val facing = when (ch.get(CameraCharacteristics.LENS_FACING)) {
                CameraCharacteristics.LENS_FACING_BACK -> "traseira"
                CameraCharacteristics.LENS_FACING_FRONT -> "frontal"
                else -> "externa"
            }
            val fl = ch.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)
            val size = ch.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE)
            val fov = if (fl != null && fl.isNotEmpty() && size != null)
                "%.0f°".format(Math.toDegrees(2 * atan((size.width / (2f * fl[0])).toDouble()))) else "?"
            val phys = if (Build.VERSION.SDK_INT >= 28) ch.physicalCameraIds.joinToString(",") else ""
            return "id $id $tag$facing  f=${fl?.joinToString { "%.2f".format(it) } ?: "?"} mm  FOV horiz. $fov" +
                (if (phys.isNotEmpty()) "  físicas [$phys]" else "")
        }
        val ids = (cm.cameraIdList.toList() + (0..15).map { it.toString() }).distinct()
        val phys = mutableSetOf<String>()
        for (id in ids) {
            val l = line(id, if (id in listed) "" else "(fora da lista) ") ?: continue
            sb.append(l).append('\n')
            if (Build.VERSION.SDK_INT >= 28) try { phys += cm.getCameraCharacteristics(id).physicalCameraIds } catch (_: Exception) {}
        }
        for (p in phys - ids.toSet()) line(p, "(física) ")?.let { sb.append(it).append('\n') }
        return sb.toString()
    }

    private fun startCamera() {
        val f = ProcessCameraProvider.getInstance(this)
        f.addListener({
            provider = f.get()
            buildButtons()
            bind(CameraSelector.DEFAULT_BACK_CAMERA, "traseira padrão")
        }, ContextCompat.getMainExecutor(this))
    }

    private fun selectorFor(id: String) = CameraSelector.Builder()
        .addCameraFilter { list -> list.filter { Camera2CameraInfo.from(it).cameraId == id } }
        .build()

    private fun bind(selector: CameraSelector, label: String) {
        val p = provider ?: return
        p.unbindAll()
        val preview = Preview.Builder().build().also { it.setSurfaceProvider(previewView.surfaceProvider) }
        val analysis = ImageAnalysis.Builder()
            .setResolutionSelector(
                ResolutionSelector.Builder()
                    .setResolutionStrategy(ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
                    .build()
            )
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .build()
        analysis.setAnalyzer(analysisExec) { img ->
            frames++
            analysisRes = "${img.width}x${img.height}"
            img.close()
        }
        try {
            camera = p.bindToLifecycle(this, selector, preview, analysis)
            current = label
        } catch (e: Exception) {
            current = "$label: ERRO ${e.javaClass.simpleName}: ${e.message}"
        }
    }

    private fun toast(t: String) = android.widget.Toast.makeText(this, t, android.widget.Toast.LENGTH_SHORT).show()

    private fun addButton(text: String, onClick: () -> Unit) {
        buttons.addView(Button(this).apply { this.text = text; isAllCaps = false; setOnClickListener { onClick() } })
    }

    private fun buildButtons() {
        buttons.removeAllViews()
        val p = provider ?: return
        for (ci in p.availableCameraInfos) {
            val c2 = Camera2CameraInfo.from(ci)
            val id = c2.cameraId
            if (c2.getCameraCharacteristic(CameraCharacteristics.LENS_FACING) != CameraCharacteristics.LENS_FACING_BACK) continue
            addButton("Câmera $id") { bind(selectorFor(id), "id $id"); toast("Câmera $id: $current") }
        }
        for ((id, fov) in Lens.backCameras(this)) {
            addButton("AR: lente $id (${"%.0f".format(fov)}°)") { Lens.set(this, id); toast("O AR vai usar a lente $id (${"%.0f".format(fov)}°). Toque em Voltar ao AR."); camList = "Lente do AR: $id\n" + listCameras() }
        }
        addButton("Zoom mínimo (0,6x?)") {
            val c = camera ?: return@addButton
            val min = c.cameraInfo.zoomState.value?.minZoomRatio ?: 1f
            c.cameraControl.setZoomRatio(min)
            toast(if (min < 1f) "Zoom %.2fx (ultrawide)".format(min) else "Esta câmera não desce abaixo de 1x: teste os outros botões Câmera")
        }
        addButton("Zoom 1x") { camera?.cameraControl?.setZoomRatio(1f); toast("Zoom 1x") }
        addButton("Copiar dados") {
            val cb = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
            cb.setPrimaryClip(ClipData.newPlainText("diagnostico", info.text))
            toast("Dados copiados: cole na conversa")
        }
        addButton("Voltar ao AR") { finish() }
    }

    private val tick = object : Runnable {
        override fun run() {
            val f = frames; fps = (f - lastFrames).toDouble(); lastFrames = f
            gyroHz = (gyroN - lastGyroN).toDouble(); lastGyroN = gyroN
            rotHz = (rotN - lastRotN).toDouble(); lastRotN = rotN
            val z = camera?.cameraInfo?.zoomState?.value
            val am = getSystemService(ACTIVITY_SERVICE) as ActivityManager
            val mi = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
            val rt = Runtime.getRuntime()
            info.text = buildString {
                append("Yu-Gi-Oh AR — diagnóstico ${BuildConfigInfo.VERSION}\n")
                append("${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE}\n\n")
                append("Câmera em uso: $current\n")
                append("Análise: $analysisRes · ${"%.0f".format(fps)} quadros/s\n")
                append("Zoom: atual ${z?.zoomRatio?.let { "%.2f".format(it) } ?: "?"} · mínimo ${z?.minZoomRatio?.let { "%.2f".format(it) } ?: "?"} · máximo ${z?.maxZoomRatio?.let { "%.1f".format(it) } ?: "?"}\n")
                append("Giroscópio: ${"%.0f".format(gyroHz)} Hz · rotação: ${"%.0f".format(rotHz)} Hz\n")
                append("Memória do app: Java ${(rt.totalMemory() - rt.freeMemory()) / 1048576} MB · nativa ${Debug.getNativeHeapAllocatedSize() / 1048576} MB · livre no aparelho ${mi.availMem / 1048576} MB\n\n")
                append(camList)
                append(lastCrash)
            }
            ui.postDelayed(this, 1000)
        }
    }
}

object BuildConfigInfo { const val VERSION = "1.0.1" }
