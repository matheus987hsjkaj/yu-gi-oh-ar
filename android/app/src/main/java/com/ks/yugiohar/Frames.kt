package com.ks.yugiohar

import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.Size
import org.opencv.imgproc.Imgproc
import java.nio.ByteBuffer

/**
 * Quadro YUV da câmera sem cópias inúteis. [load] aponta para os planos da imagem (válidos só até ela ser fechada) e prepara a
 * imagem de tela (largura <= [SHOW]) e a de rastreio (640). A imagem grande, usada para ler as cartas, só é copiada em [fullCopy].
 */
class Frames {
    val rgba = Mat()                          // tela
    val small = Mat()                         // cinza 640 (rastreio)
    var fullWidth = 0; private set
    private val gray = Mat()                  // cinza do tamanho da tela
    private val chroma = Mat()                // VU do tamanho da tela / 2
    private var yView: Mat? = null
    private var uvView: Mat? = null
    private var nv = ByteArray(0)
    private var uvCopy: Mat? = null
    private var rotated = false

    /** [u], [v]: planos de cor com passo [uvStride] e [uvPixel] bytes por amostra. */
    fun load(w: Int, h: Int, y: ByteBuffer, yStride: Int, u: ByteBuffer, v: ByteBuffer, uvStride: Int, uvPixel: Int, rotate180: Boolean) {
        release()
        fullWidth = w; rotated = rotate180
        val yv = Mat(h, w, CvType.CV_8UC1, y, yStride.toLong()); yView = yv
        val uv = if (uvPixel == 2 && interleaved(u, v, w, h, uvStride)) Mat(h / 2, w / 2, CvType.CV_8UC2, v, uvStride.toLong()).also { uvView = it }
                 else copyChroma(w, h, u, v, uvStride, uvPixel)
        val sw = minOf(w, SHOW); val sh = Math.round(h.toDouble() * sw / w).toInt()
        if (sw == w) { yv.copyTo(gray); uv.copyTo(chroma) }
        else {
            Imgproc.resize(yv, gray, Size(sw.toDouble(), sh.toDouble()), 0.0, 0.0, Imgproc.INTER_AREA)
            Imgproc.resize(uv, chroma, Size(sw / 2.0, sh / 2.0), 0.0, 0.0, Imgproc.INTER_LINEAR)
        }
        if (rotate180) { Core.rotate(gray, gray, Core.ROTATE_180); Core.rotate(chroma, chroma, Core.ROTATE_180) }
        Imgproc.cvtColorTwoPlane(gray, chroma, rgba, Imgproc.COLOR_YUV2RGBA_NV21)
        Imgproc.resize(gray, small, Size(640.0, Math.round(640.0 * sh / sw).toDouble()), 0.0, 0.0, Imgproc.INTER_LINEAR)
    }

    /** Cópia própria do cinza no tamanho da câmera, já virada. Só entre [load] e [release]. */
    fun fullCopy(): Mat {
        val c = yView!!.clone()
        if (rotated) Core.rotate(c, c, Core.ROTATE_180)
        return c
    }

    /** Solta as referências à imagem da câmera (antes de fechá-la). */
    fun release() { yView?.release(); yView = null; uvView?.release(); uvView = null }

    /** true se V e U estão intercalados na mesma memória (VUVU…), como em quase todo Android. */
    private fun interleaved(u: ByteBuffer, v: ByteBuffer, w: Int, h: Int, stride: Int): Boolean {
        if (!v.isDirect || v.capacity() < stride * (h / 2 - 1) + w - 1) return false
        for (k in 0 until 64) {
            val i = (k * 997 % (h / 2)) * stride + (k * 577 % (w / 2 - 1)) * 2
            if (v.get(i + 1) != u.get(i)) return false
        }
        return true
    }

    private fun copyChroma(w: Int, h: Int, u: ByteBuffer, v: ByteBuffer, stride: Int, pixel: Int): Mat {
        if (nv.size != w * h / 2) nv = ByteArray(w * h / 2)
        var o = 0
        for (row in 0 until h / 2) for (col in 0 until w / 2) { val i = row * stride + col * pixel; nv[o++] = v.get(i); nv[o++] = u.get(i) }
        val m = uvCopy?.takeIf { it.cols() == w / 2 && it.rows() == h / 2 } ?: Mat(h / 2, w / 2, CvType.CV_8UC2).also { uvCopy?.release(); uvCopy = it }
        m.put(0, 0, nv)
        return m
    }

    companion object { const val SHOW = 1280 }
}
