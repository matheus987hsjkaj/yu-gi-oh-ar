package com.ks.yugiohar

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Geometria do campo, sem dependências (testável no PC). Coordenadas do campo em mm: X para a direita, Z na direção do jogador,
 * origem no canto de cima à esquerda do retângulo que o jogador toca (bordas de fora das molduras das duas fileiras).
 * Medidas do tapete do responsável (cadastros de 2026-12-05): passo 76,5 × 85,7; moldura impressa 55 × 79.
 */
object Field {
    const val PITCH_X = 76.5
    const val PITCH_Z = 85.7
    const val FRAME_X = 55.0
    const val FRAME_Z = 79.0
    const val WIDTH = 6 * PITCH_X + FRAME_X
    const val DEPTH = PITCH_Z + FRAME_Z
    const val CARD_W = 59.0
    const val CARD_L = 86.0
    /** Arte dentro da carta (frações) — o mesmo ART_BOX de mat.js. */
    val ART = doubleArrayOf(0.12, 0.18, 0.88, 0.73)

    class Zone(val name: String, val col: Int, val row: Int) {
        val x get() = FRAME_X / 2 + col * PITCH_X
        val z get() = FRAME_Z / 2 + row * PITCH_Z
    }

    /** Zonas que invocam monstro: as 5 Zonas de Monstro e as 2 Extra (fileira -1, colunas 2 e 4). */
    val MONSTER_ZONES = listOf(Zone("M1", 1, 0), Zone("M2", 2, 0), Zone("M3", 3, 0), Zone("M4", 4, 0), Zone("M5", 5, 0), Zone("EXTRA1", 2, -1), Zone("EXTRA2", 4, -1))

    val CORNERS = arrayOf(doubleArrayOf(0.0, 0.0), doubleArrayOf(WIDTH, 0.0), doubleArrayOf(WIDTH, DEPTH), doubleArrayOf(0.0, DEPTH))

    fun apply(h: DoubleArray, x: Double, y: Double): DoubleArray {
        val w = h[6] * x + h[7] * y + h[8]
        return doubleArrayOf((h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w)
    }

    fun mul(a: DoubleArray, b: DoubleArray) = DoubleArray(9) { i -> val r = i / 3; val c = i % 3; a[3 * r] * b[c] + a[3 * r + 1] * b[3 + c] + a[3 * r + 2] * b[6 + c] }

    /** 4 toques (cima-esq, cima-dir, baixo-dir, baixo-esq) formam um quadrilátero convexo no sentido horário na tela? */
    fun validTaps(p: List<DoubleArray>): Boolean = p.size == 4 && (0..3).all { i ->
        val a = p[i]; val b = p[(i + 1) % 4]; val c = p[(i + 2) % 4]
        (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) > 200.0
    }

    /** Cantos da carta (ordem dela: cima-esq, cima-dir, baixo-dir, baixo-esq) numa casa, girada [turn] quartos de volta. */
    fun cardCorners(zone: Zone, turn: Int, box: DoubleArray = doubleArrayOf(0.0, 0.0, 1.0, 1.0)): Array<DoubleArray> {
        val a = turn * Math.PI / 2; val c = cos(a); val s = sin(a)
        return arrayOf(box[0] to box[1], box[2] to box[1], box[2] to box[3], box[0] to box[3]).map { (u, v) ->
            val x = (u - 0.5) * CARD_W; val y = (v - 0.5) * CARD_L
            doubleArrayOf(zone.x + c * x - s * y, zone.z + s * x + c * y)
        }.toTypedArray()
    }

    /** Pose da câmera: [r] = 9 valores por linhas, colunas = eixos do mundo (X, cima, Z) na câmera OpenCV; [t] em metros. */
    class Pose(val r: DoubleArray, val t: DoubleArray)

    /** Decompõe a homografia campo(mm) -> imagem com a distância focal [f] e o centro ([cx], [cy]) em pixels. */
    fun pose(h: DoubleArray, f: Double, cx: Double, cy: Double): Pose? {
        fun col(j: Int) = doubleArrayOf((h[j] - cx * h[6 + j]) / f, (h[3 + j] - cy * h[6 + j]) / f, h[6 + j])
        val a = col(0); val b = col(1); var t = col(2)
        val na = norm(a); val nb = norm(b)
        if (na < 1e-12 || nb < 1e-12) return null
        var k = 2.0 / (na + nb)
        if (t[2] * k < 0) k = -k
        val sign = if (k < 0) -1.0 else 1.0
        var x = scale(a, sign / na); var z = scale(b, sign / nb)
        t = scale(t, k * 0.001)
        // ortogonaliza sem preferir um eixo: bissetriz ± perpendicular
        val m = unit(add(x, z)); val d = unit(sub(x, z))
        x = unit(add(m, d)); z = unit(sub(m, d))
        val up = cross(z, x)
        if (!t.all { it.isFinite() } || t[2] <= 0) return null
        return Pose(doubleArrayOf(x[0], up[0], z[0], x[1], up[1], z[1], x[2], up[2], z[2]), t)
    }

    /** Ponto da mesa (x, z em metros) que a pose [p] mostra no pixel ([u], [v]): ancora o pé do monstro exatamente na casa vista. */
    fun ground(p: Pose, f: Double, cx: Double, cy: Double, u: Double, v: Double): DoubleArray? {
        val r = p.r; val t = p.t
        val d = doubleArrayOf((u - cx) / f, (v - cy) / f, 1.0)
        val den = r[1] * d[0] + r[4] * d[1] + r[7] * d[2]
        if (abs(den) < 1e-9) return null
        val s = (r[1] * t[0] + r[4] * t[1] + r[7] * t[2]) / den
        if (s <= 0) return null
        val w = doubleArrayOf(s * d[0] - t[0], s * d[1] - t[1], s * d[2] - t[2])
        return doubleArrayOf(r[0] * w[0] + r[3] * w[1] + r[6] * w[2], r[2] * w[0] + r[5] * w[1] + r[8] * w[2])
    }

    /** Matriz da câmera 3D no mundo (4×4 por colunas; câmera OpenGL: x direita, y cima, olha -z). */
    fun cameraModel(p: Pose): DoubleArray {
        val r = p.r
        val fr = doubleArrayOf(r[0], r[1], r[2], -r[3], -r[4], -r[5], -r[6], -r[7], -r[8])      // F·R, F = diag(1,-1,-1)
        val ft = doubleArrayOf(p.t[0], -p.t[1], -p.t[2])
        val m = DoubleArray(16)
        for (c in 0..2) for (row in 0..2) m[4 * c + row] = fr[3 * c + row]                        // transposta
        for (row in 0..2) m[12 + row] = -(fr[row] * ft[0] + fr[3 + row] * ft[1] + fr[6 + row] * ft[2])
        m[15] = 1.0
        return m
    }

    /** Projeção (4×4 por colunas) igual à lente: [f], [cx], [cy] em pixels de uma tela [w] × [h]. */
    fun projection(f: Double, cx: Double, cy: Double, w: Double, h: Double, near: Double, far: Double): DoubleArray {
        val m = DoubleArray(16)
        m[0] = 2 * f / w; m[5] = 2 * f / h
        m[8] = 1 - 2 * cx / w; m[9] = 2 * cy / h - 1
        m[10] = -(far + near) / (far - near); m[11] = -1.0
        m[14] = -2 * far * near / (far - near)
        return m
    }

    /** Preenche a tela como "cover": escala e deslocamento da imagem [iw] × [ih] numa tela [w] × [h]. */
    fun cover(iw: Double, ih: Double, w: Double, h: Double): DoubleArray {
        val s = maxOf(w / iw, h / ih)
        return doubleArrayOf(s, (w - iw * s) / 2, (h - ih * s) / 2)
    }

    fun inside(q: Array<DoubleArray>, w: Int, h: Int, margin: Double) = q.all { abs(it[0] - w / 2.0) <= w / 2.0 + margin && abs(it[1] - h / 2.0) <= h / 2.0 + margin }

    private fun norm(a: DoubleArray) = sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])
    private fun scale(a: DoubleArray, k: Double) = doubleArrayOf(a[0] * k, a[1] * k, a[2] * k)
    private fun unit(a: DoubleArray) = scale(a, 1.0 / norm(a))
    private fun add(a: DoubleArray, b: DoubleArray) = doubleArrayOf(a[0] + b[0], a[1] + b[1], a[2] + b[2])
    private fun sub(a: DoubleArray, b: DoubleArray) = doubleArrayOf(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    private fun cross(a: DoubleArray, b: DoubleArray) = doubleArrayOf(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
}
