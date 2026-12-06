package com.ks.yugiohar

import android.util.Log
import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.SystemClock
import android.provider.MediaStore
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebMessagePortCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.opencv.android.OpenCVLoader
import java.io.File

/**
 * Tela principal do app: a página AR (mesmo código do site) numa WebView, em tela cheia.
 * O app libera a câmera e os sensores (no navegador o Brave bloqueava), abre o seletor de arquivos
 * ("Carregar meus modelos") e salva o diagnóstico em Downloads (window.YgoApp.saveText).
 * Botão "Câmeras" (canto superior direito): tela de diagnóstico de lentes/zoom/giroscópio.
 */
class WebArActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPermission: PermissionRequest? = null
    private var camera: NativeCamera? = null
    private var pose: NativePose? = null
    private var direct: DirectVideo? = null
    private var port: WebMessagePortCompat? = null
    private var loadedLens = ""
    private val binary by lazy { WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER) }
    @Volatile private var sending = false
    // ritmo da câmera: a página responde "k" quando terminou o quadro (página v1.42+); sem resposta nunca vista, vale o ritmo antigo
    @Volatile private var pageAcks = false
    @Volatile private var waiting = false
    @Volatile private var lastPost = 0L
    @Volatile private var camWanted = false

    private val pickFiles = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        fileCallback?.onReceiveValue(uris.toTypedArray())
        fileCallback = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
        WebView.setWebContentsDebuggingEnabled(true)

        web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.mediaPlaybackRequiresUserGesture = false
        web.settings.allowFileAccess = false
        web.addJavascriptInterface(Bridge(), "YgoApp")
        web.webViewClient = WebViewClient()
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    if (ContextCompat.checkSelfPermission(this@WebArActivity, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(request.resources)
                    } else {
                        pendingPermission = request
                        ActivityCompat.requestPermissions(this@WebArActivity, arrayOf(Manifest.permission.CAMERA), 2)
                    }
                }
            }

            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return try { pickFiles.launch("*/*"); true } catch (e: Exception) { fileCallback = null; false }
            }
        }

        val root = FrameLayout(this)
        // vídeo desenhado pelo app fica atrás da página (transparente só no modo direto)
        val video = DirectVideo(this).also { direct = it }
        root.addView(video.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        web.setBackgroundColor(Color.TRANSPARENT)
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        val cams = Button(this).apply {
            text = "Câmeras"; isAllCaps = false; alpha = 0.75f
            setOnClickListener { startActivity(Intent(this@WebArActivity, MainActivity::class.java)) }
        }
        root.addView(cams, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END))
        setContentView(root)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (web.canGoBack()) web.goBack() else finish() }
        })

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED)
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.CAMERA), 1)
        // sem o OpenCV a câmera segue normal e a página usa o próprio rastreio
        pose = if (OpenCVLoader.initLocal()) NativePose() else null
        camera = NativeCamera(this, { canSendFrame() }, pose, direct, { port != null && !sending }) { jpeg -> sendFrame(jpeg) }
        loadPage()
    }

    private fun loadPage() {
        loadedLens = Lens.get(this)
        direct?.set(false)                       // a página nova liga de novo se souber usar
        // ?app=… : página sempre nova (os scripts já têm ?v= próprio; modelos ficam no Cache Storage)
        web.loadUrl(URL + "?app=" + System.currentTimeMillis())
    }

    override fun onResume() {
        super.onResume()
        if (loadedLens.isNotEmpty() && Lens.get(this) != loadedLens) { camera?.stop(); camWanted = false; loadPage() }   // trocou a lente na tela Câmeras
        else if (camWanted) camera?.start(Lens.get(this))                       // voltou de outra tela: religa
    }

    override fun onPause() {
        super.onPause()
        camera?.stop()
    }

    /** Quadro JPEG da câmera nativa -> página (canal de mensagens; binário se a WebView aceita, senão base64). */
    private fun sendFrame(jpeg: ByteArray) {
        val p = port ?: return
        if (sending) return                      // a página ainda não pegou o anterior: descarta (sem fila)
        sending = true
        waiting = true; lastPost = SystemClock.elapsedRealtime()
        web.post {
            try {
                if (binary) p.postMessage(WebMessageCompat(jpeg))
                else p.postMessage(WebMessageCompat(android.util.Base64.encodeToString(jpeg, android.util.Base64.NO_WRAP)))
            } catch (_: Exception) {}
            sending = false
        }
    }

    /** Só converte e envia quando a página está livre: sem fila e sempre o quadro mais novo da câmera. */
    private fun canSendFrame(): Boolean {
        if (port == null || sending) return false
        val since = SystemClock.elapsedRealtime() - lastPost
        return if (pageAcks) !waiting || since > 500 else since >= 45       // 500 ms: resposta perdida
    }

    /** O que o rastreio nativo e o vídeo no app exigem do aparelho (vai no diagnóstico e no log). */
    private val channelInfo: String get() = "binário=$binary, porta=${WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_PORT_SET_MESSAGE_CALLBACK)}, " +
        "OpenCV=${pose != null}, WebView ${WebViewCompat.getCurrentWebViewPackage(this)?.versionName}"

    private fun openPort() {
        Log.i("YGOCam", "canal com a página: $channelInfo")
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.CREATE_WEB_MESSAGE_CHANNEL) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.POST_WEB_MESSAGE)) return
        val ch = WebViewCompat.createWebMessageChannel(web)
        port?.let { try { it.close() } catch (_: Exception) {} }
        port = ch[0]
        pageAcks = false; waiting = false
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_PORT_SET_MESSAGE_CALLBACK)) {
            ch[0].setWebMessageCallback(object : WebMessagePortCompat.WebMessageCallbackCompat() {
                override fun onMessage(p: WebMessagePortCompat, message: WebMessageCompat?) {
                    val m = message?.data ?: "k"
                    when {
                        m.startsWith("s") -> m.substring(1).toIntOrNull()?.let { direct?.show(it) }   // 3D do quadro desenhado
                        m == "f" -> direct?.requestJpeg()
                        else -> { pageAcks = true; waiting = false }
                    }
                }
            })
        }
        WebViewCompat.postWebMessage(web, WebMessageCompat("ygo-cam", arrayOf(ch[1])), Uri.parse("*"))
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        val ok = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
        pendingPermission?.let { if (ok) it.grant(it.resources) else it.deny() }
        pendingPermission = null
        if (!ok) Toast.makeText(this, "Sem permissão da câmera o AR não funciona.", Toast.LENGTH_LONG).show()
    }

    override fun onDestroy() {
        camera?.stop()
        pose?.release()
        web.destroy()
        super.onDestroy()
    }

    /** Chamado pela página (JavaScript). */
    inner class Bridge {
        @JavascriptInterface
        fun saveText(name: String, text: String): Boolean = try {
            val safe = name.replace(Regex("[^A-Za-z0-9._-]"), "_")
            if (Build.VERSION.SDK_INT >= 29) {
                val v = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safe)
                    put(MediaStore.Downloads.MIME_TYPE, "application/json")
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: throw IllegalStateException("sem uri")
                contentResolver.openOutputStream(uri)!!.use { it.write(text.toByteArray()) }
            } else {
                File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), safe).writeText(text)
            }
            runOnUiThread { Toast.makeText(this@WebArActivity, "Salvo em Downloads/$safe", Toast.LENGTH_LONG).show() }
            true
        } catch (e: Exception) {
            runOnUiThread { Toast.makeText(this@WebArActivity, "Erro ao salvar: ${e.message}", Toast.LENGTH_LONG).show() }
            false
        }

        @JavascriptInterface
        fun version(): String = BuildConfigInfo.VERSION

        /** A página pode usar a câmera do app (lente escolhida na tela Câmeras, inclusive a 0,6x). */
        @JavascriptInterface
        fun hasNativeCamera(): Boolean = ContextCompat.checkSelfPermission(this@WebArActivity, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED &&
            WebViewFeature.isFeatureSupported(WebViewFeature.CREATE_WEB_MESSAGE_CHANNEL)

        @JavascriptInterface
        fun requestPort() { runOnUiThread { openPort() } }

        @JavascriptInterface
        fun startCamera(): String = try { camWanted = true; camera?.start(Lens.get(this@WebArActivity)); "" } catch (e: Exception) { e.toString() }

        /** A página pode deixar o app desenhar o vídeo atrás dela (v0.8). */
        @JavascriptInterface
        fun hasDirectVideo(): Boolean = pose != null && binary &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_PORT_SET_MESSAGE_CALLBACK)

        @JavascriptInterface
        fun videoDirect(on: Boolean) { runOnUiThread { direct?.set(on) } }

        /** A página pode usar o rastreio nativo (pose junto de cada quadro). */
        @JavascriptInterface
        fun hasNativeTrack(): Boolean = pose != null && binary

        @JavascriptInterface
        fun trackHold(id: Int) { pose?.hold(id) }

        @JavascriptInterface
        fun trackStart(id: Int, epoch: Int) { pose?.start(id, epoch) }

        @JavascriptInterface
        fun trackStop() { pose?.stop() }

        @JavascriptInterface
        fun cameraFov(): Double = camera?.fovDeg ?: 68.0

        @JavascriptInterface
        fun cameraStatus(): String = "app ${BuildConfigInfo.VERSION} · " + (camera?.status ?: "sem câmera") + " · ${camera?.frames ?: 0} quadros" + (camera?.let { c -> " · JPEG ${"%.0f".format(c.jpegMs)} ms" + (if (c.ageMs >= 0) ", idade do quadro ${"%.0f".format(c.ageMs)} ms" else "") } ?: "") + (if (binary) "" else " (base64)") + (pose?.let { " · rastreio nativo %.0f ms, %d perdas".format(it.trackMs, it.lost) } ?: " · sem rastreio nativo") +
            (direct?.takeIf { it.on }?.let { " · vídeo no app %.1f/s, converter %.0f ms, atrasados %d".format(it.shownPerSec, camera?.drawMs ?: 0.0, it.lateShows) } ?: " · vídeo no app desligado ($channelInfo)")
    }

    companion object { const val URL = "https://matheus987hsjkaj.github.io/yu-gi-oh-ar/web-ar-teste/" }
}
