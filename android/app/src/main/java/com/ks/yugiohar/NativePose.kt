package com.ks.yugiohar

import android.media.Image
import android.util.Log
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.Size
import org.opencv.imgproc.Imgproc
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Rastreio nativo (o do protótipo "AR nativo") ligado à câmera que alimenta a página: cada quadro enviado leva a pose
 * medida NELE MESMO (homografia referência -> quadro, em pixels do quadro reduzido a 800 de largura = quadro de visão da
 * página). A página cadastra o tapete, reconhece as cartas e desenha os monstros; aqui só se mede o movimento.
 *
 * hold/start/stop podem vir de qualquer thread; o resto roda só na thread da câmera.
 */
class NativePose {
    private class Held(val id: Int, val gray: Mat)
    private sealed class Cmd {
        class Hold(val id: Int) : Cmd()
        class Start(val id: Int, val epoch: Int) : Cmd()
        object Stop : Cmd()
    }

    private val cmds = ConcurrentLinkedQueue<Cmd>()
    private val ring = ArrayDeque<Held>()           // últimos quadros enviados à página
    private var held: Held? = null                  // quadro separado enquanto a página faz o cadastro
    private var tracker: Tracker? = null
    private var epoch = 0
    private var frameNo = 0L
    private var nextId = 0
    /** Id do último bloco gerado. */
    var lastId = 0; private set
    private var gray = Mat()
    private val orbExec = Executors.newSingleThreadExecutor()
    private val orbBusy = AtomicBoolean(false)
    private val orbDone = ConcurrentLinkedQueue<() -> Unit>()
    private var yBytes = ByteArray(0)
    @Volatile var trackMs = 0.0; private set
    @Volatile var lost = 0; private set
    private var wasOk = false

    /** A página capturou o quadro [id] para cadastrar: guarda a imagem até o start. */
    fun hold(id: Int) { cmds.add(Cmd.Hold(id)) }
    /** Cadastro aceito sobre o quadro [id]: rastreia a partir dele. [epoch] volta em cada pose. */
    fun start(id: Int, epoch: Int) { cmds.add(Cmd.Start(id, epoch)) }
    fun stop() { cmds.add(Cmd.Stop) }

    private fun commands() {
        while (true) {
            when (val c = cmds.poll() ?: return) {
                is Cmd.Hold -> ring.firstOrNull { it.id == c.id }?.let { held?.gray?.release(); held = Held(it.id, it.gray.clone()) }
                is Cmd.Start -> {
                    val ref = held?.takeIf { it.id == c.id }?.gray ?: ring.firstOrNull { it.id == c.id }?.gray
                    tracker = ref?.let { Tracker(it) }
                    epoch = c.epoch; lost = 0; wasOk = false; frameNo = 0
                    Log.i(TAG, if (ref == null) "referência ${c.id} não está mais guardada" else "referência ${c.id}: ${tracker!!.refFeatures} pontos ORB")
                }
                Cmd.Stop -> { tracker = null; held?.gray?.release(); held = null }
            }
        }
    }

    private fun toGray(img: Image) {
        val w = img.width; val h = img.height
        val p = img.planes[0]; val b = p.buffer.duplicate(); val stride = p.rowStride
        if (yBytes.size != w * h) yBytes = ByteArray(w * h)
        for (row in 0 until h) { b.position(row * stride); b.get(yBytes, row * w, w) }
        val full = Mat(h, w, CvType.CV_8UC1); full.put(0, 0, yBytes)
        Imgproc.resize(full, gray, Size(TRACK_WIDTH.toDouble(), Math.round(TRACK_WIDTH.toDouble() * h / w).toDouble()), 0.0, 0.0, Imgproc.INTER_LINEAR)
        full.release()
    }

    /** Mede a pose deste quadro. Chamar para TODO quadro da câmera (o fluxo óptico precisa de quadros seguidos). */
    fun onFrame(img: Image) {
        val t0 = System.nanoTime()
        commands()
        // correções do ORB entram antes de trocar a imagem: [gray] ainda é o último quadro rastreado
        while (true) (orbDone.poll() ?: break).invoke()
        toGray(img)
        val tk = tracker
        if (tk != null) {
            frameNo++
            val ok = tk.step(gray)
            if (wasOk && !ok) lost++
            wasOk = ok
            // ORB contra a referência fora desta thread; a cada 15 quadros, ou sempre que perdido
            if ((frameNo % 15L == 0L || !ok) && orbBusy.compareAndSet(false, true)) {
                val copy = gray.clone(); val then = tk.h?.clone()
                orbExec.execute {
                    val abs = try { tk.absolute(copy) } catch (e: Exception) { Log.e(TAG, "orb", e); null }
                    copy.release()
                    orbDone.add {
                        if (abs != null && tracker === tk) tk.correct(abs, then, gray)
                        abs?.h?.release(); then?.release(); orbBusy.set(false)
                    }
                }
            }
        }
        val ms = (System.nanoTime() - t0) / 1e6; trackMs = if (trackMs == 0.0) ms else 0.9 * trackMs + 0.1 * ms
    }

    /** Bloco anexado ao JPEG do quadro atual (que acabou de passar por onFrame) e guarda a imagem para um possível cadastro. */
    fun block(): ByteArray {
        val id = ++nextId
        lastId = id
        val slot = if (ring.size >= RING) ring.removeFirst().gray else Mat()
        gray.copyTo(slot); ring.addLast(Held(id, slot))
        val tk = tracker
        val hm = tk?.h
        val values = hm?.let { m -> toPage(DoubleArray(9) { m.get(it / 3, it % 3)[0] }) }
        // estado: 0 = sem referência, 1 = perdido, 2 = pose medida neste quadro
        val state = if (tk == null) 0 else if (values == null || tk.inliers < Tracker.MIN_POINTS) 1 else 2
        return encode(id, state, tk?.inliers ?: 0, epoch, values)
    }

    fun release() { orbExec.shutdown() }

    companion object {
        private const val TAG = "YGOPose"
        const val WIDTH = 800
        const val TRACK_WIDTH = 640
        /** H medida no quadro de rastreio (640) -> pixels do quadro de visão da página (800): S·H·S⁻¹. */
        fun toPage(h: DoubleArray): FloatArray {
            val s = WIDTH.toDouble() / TRACK_WIDTH
            return floatArrayOf(h[0].toFloat(), h[1].toFloat(), (h[2] * s).toFloat(), h[3].toFloat(), h[4].toFloat(), (h[5] * s).toFloat(),
                (h[6] / s).toFloat(), (h[7] / s).toFloat(), h[8].toFloat())
        }
        private const val RING = 30
        const val BLOCK = 56
        /** "YGP1", id, estado, pontos, época (int32) e H 3×3 por linhas (float32), little-endian. */
        fun encode(id: Int, state: Int, inliers: Int, epoch: Int, h: FloatArray?): ByteArray {
            val b = ByteBuffer.allocate(BLOCK).order(ByteOrder.LITTLE_ENDIAN)
            b.put("YGP1".toByteArray()).putInt(id).putInt(state).putInt(inliers).putInt(epoch)
            for (i in 0..8) b.putFloat(h?.get(i) ?: 0f)
            return b.array()
        }
    }
}
