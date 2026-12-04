package com.ks.yugiohar

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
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
        web.loadUrl(URL)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        val ok = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
        pendingPermission?.let { if (ok) it.grant(it.resources) else it.deny() }
        pendingPermission = null
        if (!ok) Toast.makeText(this, "Sem permissão da câmera o AR não funciona.", Toast.LENGTH_LONG).show()
    }

    override fun onDestroy() {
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
    }

    companion object { const val URL = "https://matheus987hsjkaj.github.io/yu-gi-oh-ar/web-ar-teste/" }
}
