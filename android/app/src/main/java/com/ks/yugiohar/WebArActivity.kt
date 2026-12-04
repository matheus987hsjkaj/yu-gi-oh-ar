package com.ks.yugiohar

import android.annotation.SuppressLint
import android.os.Bundle
import android.view.WindowManager
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity

/** A página AR atual dentro do app (câmera liberada pelo app; sensores sem o bloqueio do navegador). */
class WebArActivity : AppCompatActivity() {
    private lateinit var web: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WebView.setWebContentsDebuggingEnabled(true)
        web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.mediaPlaybackRequiresUserGesture = false
        web.webViewClient = WebViewClient()
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread { request.grant(request.resources) }
            }
        }
        setContentView(web)
        web.loadUrl(URL)
    }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }

    companion object { const val URL = "https://matheus987hsjkaj.github.io/yu-gi-oh-ar/web-ar-teste/" }
}
