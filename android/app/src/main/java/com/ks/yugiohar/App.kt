package com.ks.yugiohar

import android.app.Application
import java.io.File

/** Guarda a última falha (pilha completa) em crash.txt; a tela inicial mostra e deixa copiar. */
class App : Application() {
    override fun onCreate() {
        super.onCreate()
        val prev = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { t, e ->
            try { File(filesDir, "crash.txt").writeText("Thread ${t.name}\n" + android.util.Log.getStackTraceString(e)) } catch (_: Throwable) {}
            prev?.uncaughtException(t, e)
        }
    }
}
