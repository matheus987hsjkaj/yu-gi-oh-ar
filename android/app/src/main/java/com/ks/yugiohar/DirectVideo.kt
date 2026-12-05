package com.ks.yugiohar

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.os.SystemClock
import android.util.Log
import android.view.View
import kotlin.math.max

/**
 * Vídeo desenhado pelo próprio app, atrás da página transparente (v0.8). Antes cada quadro virava JPEG 1280×960, a página
 * decodificava e desenhava (67–136 ms no Poco): era o teto da fluidez. Agora a página recebe só a pose (64 bytes), desenha
 * grade e monstros e responde "s<id>"; só então o app mostra ESSE quadro, para imagem e 3D andarem juntos.
 *
 * [acquire]/[push]/[canSend] rodam na thread da câmera; [show]/[expire] e o desenho, na thread da tela.
 */
class DirectVideo(ctx: Context) {
    private class Pending(val id: Int, val slot: Int, val t: Long)

    private val lock = Any()
    private val slots = arrayOfNulls<Bitmap>(SLOTS)
    private val pending = ArrayDeque<Pending>()
    private var shown = -1
    private var previous = -1                       // o quadro anterior ainda pode estar sendo lido pela GPU
    @Volatile var on = false; private set
    @Volatile var shownPerSec = 0.0; private set
    @Volatile var lateShows = 0; private set
    @Volatile private var wantJpeg = false
    private var rateT = 0L
    private var rateN = 0

    val view: FrameView = FrameView(ctx).apply { visibility = View.GONE }

    /** Liga/desliga (thread da tela). Desligado, nada é guardado e a página volta a receber JPEG em todo quadro. */
    fun set(value: Boolean) {
        synchronized(lock) { pending.clear(); shown = -1; previous = -1; wantJpeg = value }
        on = value
        view.bitmap = null
        view.visibility = if (value) View.VISIBLE else View.GONE
        view.invalidate()
    }

    /** A página quer imagem no próximo quadro (para a visão: casas, cartas, cadastro). */
    fun requestJpeg() { wantJpeg = true }
    fun takeJpegRequest(): Boolean { val w = wantJpeg; wantJpeg = false; return w }

    fun canSend(): Boolean = synchronized(lock) { pending.size < IN_FLIGHT }

    /** Bitmap livre para escrever o quadro novo; null se todos estão em uso. */
    fun acquire(width: Int, height: Int): Pair<Int, Bitmap>? = synchronized(lock) {
        val i = (0 until SLOTS).firstOrNull { s -> s != shown && s != previous && pending.none { it.slot == s } } ?: return null
        var b = slots[i]
        if (b == null || b.width != width || b.height != height) { b = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888); slots[i] = b }
        i to b
    }

    fun push(id: Int, slot: Int) { synchronized(lock) { pending.addLast(Pending(id, slot, SystemClock.elapsedRealtime())) } }

    /** A página desenhou o 3D do quadro [id] (thread da tela). Os mais velhos que ele são descartados. */
    fun show(id: Int) {
        synchronized(lock) {
            if (pending.none { it.id == id }) return
            var p = pending.removeFirst()
            while (p.id != id) p = pending.removeFirst()
            present(p.slot)
        }
    }

    /** Página ocupada ou resposta perdida: o vídeo não congela (thread da tela). */
    fun expire() {
        synchronized(lock) {
            val first = pending.firstOrNull() ?: return
            if (SystemClock.elapsedRealtime() - first.t < LATE_MS) return
            var p = pending.removeFirst()
            while (pending.isNotEmpty()) p = pending.removeFirst()
            lateShows++
            present(p.slot)
        }
    }

    private fun present(slot: Int) {
        previous = shown; shown = slot
        view.bitmap = slots[slot]
        view.invalidate()
        rateN++
        val now = SystemClock.elapsedRealtime()
        if (now - rateT >= 2000) {
            if (rateT != 0L) { shownPerSec = rateN * 1000.0 / (now - rateT); Log.i("YGOCam", "direto %.1f quadros/s na tela · atrasados %d".format(shownPerSec, lateShows)) }
            rateT = now; rateN = 0
        }
    }

    /** Preenche a tela como o object-fit: cover da página (mesmo recorte do 3D). */
    class FrameView(ctx: Context) : View(ctx) {
        var bitmap: Bitmap? = null
        private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
        private val dst = RectF()
        override fun onDraw(canvas: Canvas) {
            canvas.drawColor(Color.BLACK)
            val b = bitmap ?: return
            val s = max(width / b.width.toFloat(), height / b.height.toFloat())
            val w = b.width * s; val h = b.height * s
            dst.set((width - w) / 2, (height - h) / 2, (width + w) / 2, (height + h) / 2)
            canvas.drawBitmap(b, null, dst, paint)
        }
    }

    companion object {
        private const val SLOTS = 5
        private const val IN_FLIGHT = 2
        private const val LATE_MS = 150L
    }
}
