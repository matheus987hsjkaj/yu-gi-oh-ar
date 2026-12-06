package com.ks.yugiohar

import org.json.JSONObject
import org.opencv.calib3d.Calib3d
import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.MatOfDMatch
import org.opencv.core.MatOfKeyPoint
import org.opencv.core.MatOfPoint2f
import org.opencv.core.Point
import org.opencv.core.Size
import org.opencv.features2d.BFMatcher
import org.opencv.features2d.ORB
import org.opencv.imgproc.Imgproc
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot

/**
 * Reconhecimento da carta pela arte: recorta a arte na posição fixa dentro da carta, compara com cartas-indice.json (ORB) e
 * dá nota pelos pontos que concordam num mesmo giro, escala e deslocamento. O giro achado diz ATK/DEF.
 * [identify] pode rodar em várias
 * threads ao mesmo tempo (cada uma com seu ORB; o índice só é lido).
 */
class CardId(indexJson: String, decode: (String) -> ByteArray) {
    class Card(val passcode: Int, val name: String)
    class Result(val card: Card, val score: Int, val second: Int, val turn: Int) {
        val defense get() = turn % 2 == 1
        val accepted get() = score >= MIN_SCORE && score >= 2 * second
    }

    val cards = ArrayList<Card>()
    private val owner: IntArray
    private val pts: FloatArray
    private val des: Mat
    private class Tools { val orb: ORB = ORB.create(800); val matcher: BFMatcher = BFMatcher.create(Core.NORM_HAMMING, false) }
    private val tools = object : ThreadLocal<Tools>() { override fun initialValue() = Tools() }

    init {
        val list = JSONObject(indexJson).getJSONArray("cards")
        var total = 0
        for (i in 0 until list.length()) total += list.getJSONObject(i).getInt("n")
        owner = IntArray(total); pts = FloatArray(total * 2); des = Mat(total, 32, CvType.CV_8U)
        var at = 0
        for (i in 0 until list.length()) {
            val c = list.getJSONObject(i); val n = c.getInt("n")
            cards.add(Card(c.getInt("passcode"), c.getString("name")))
            val bytes = decode(c.getString("des")); val p = c.getJSONArray("pts")
            require(bytes.size == n * 32 && p.length() == n * 2) { "índice de cartas estragado: ${c.getString("name")}" }
            des.put(at, 0, bytes)
            for (k in 0 until n) { owner[at + k] = i; pts[2 * (at + k)] = p.getDouble(2 * k).toFloat(); pts[2 * (at + k) + 1] = p.getDouble(2 * k + 1).toFloat() }
            at += n
        }
    }

    /** [gray] = quadro; [hField] = campo(mm) -> pixels desse quadro. */
    fun identify(gray: Mat, hField: DoubleArray, zone: Field.Zone): Result? {
        val best = IntArray(cards.size); val turnOf = IntArray(cards.size)
        for (cut in 0..1) {                                    // recorte em pé e deitado; o giro da carta sai do ajuste
            for ((ci, fit) in scoreArt(gray, hField, zone, cut)) if (fit.first > best[ci]) { best[ci] = fit.first; turnOf[ci] = fit.second }
        }
        val first = best.indices.maxByOrNull { best[it] } ?: return null
        if (best[first] == 0) return null
        var second = 0
        for (i in best.indices) if (cards[i].passcode != cards[first].passcode && best[i] > second) second = best[i]
        return Result(cards[first], best[first], second, turnOf[first])
    }

    /** Por carta: (pontos que concordam num mesmo giro+escala+deslocamento, giro da carta em quartos de volta). */
    private fun scoreArt(gray: Mat, hField: DoubleArray, zone: Field.Zone, cut: Int): Map<Int, Pair<Int, Int>> {
        val src = Field.cardCorners(zone, cut, Field.ART).map { val p = Field.apply(hField, it[0], it[1]); Point(p[0], p[1]) }
        val a = MatOfPoint2f(*src.toTypedArray())
        val b = MatOfPoint2f(Point(0.0, 0.0), Point(ART_PX, 0.0), Point(ART_PX, ART_PX), Point(0.0, ART_PX))
        val m = Imgproc.getPerspectiveTransform(a, b); val art = Mat()
        Imgproc.warpPerspective(gray, art, m, Size(ART_PX, ART_PX), Imgproc.INTER_LINEAR)
        val kp = MatOfKeyPoint(); val d = Mat()
        val tool = tools.get()!!
        val noMask = Mat()
        tool.orb.detectAndCompute(art, noMask, kp, d)
        noMask.release()
        val groups = HashMap<Int, ArrayList<Pair<Point, Point>>>()
        if (d.rows() >= MIN_SCORE) {
            val matches = MatOfDMatch()
            tool.matcher.match(d, des, matches)
            val k = kp.toArray()
            for (x in matches.toArray()) {
                if (x.trainIdx < 0 || x.distance >= 64f) continue
                groups.getOrPut(owner[x.trainIdx]) { ArrayList() }.add(k[x.queryIdx].pt to Point(pts[2 * x.trainIdx].toDouble(), pts[2 * x.trainIdx + 1].toDouble()))
            }
            matches.release()
        }
        listOf(a, b, m, art, kp, d).forEach { it.release() }
        val out = HashMap<Int, Pair<Int, Int>>()
        for ((card, g) in groups) {
            if (g.size < MIN_SCORE) continue
            val from = MatOfPoint2f(*g.map { it.first }.toTypedArray()); val to = MatOfPoint2f(*g.map { it.second }.toTypedArray()); val inl = Mat()
            val t = Calib3d.estimateAffinePartial2D(from, to, inl, Calib3d.RANSAC, 8.0)
            if (!t.empty()) {
                val c = t.get(0, 0)[0]; val n = t.get(1, 0)[0]
                val scale = hypot(c, n); val angle = Math.toDegrees(atan2(n, c))
                val quarter = Math.round(angle / 90.0).toInt()
                // só vale se a arte aparece no tamanho esperado e num giro de quarto de volta
                if (scale in 0.75..1.35 && abs(angle - 90.0 * quarter) < 25.0) out[card] = Core.countNonZero(inl) to Math.floorMod(cut - quarter, 4)
            }
            listOf(from, to, inl, t).forEach { it.release() }
        }
        return out
    }

    /** Retrato pequeno da casa (quadrado que cabe a carta em pé ou deitada), para saber se algo mudou. */
    fun patch(gray: Mat, hField: DoubleArray, zone: Field.Zone): Mat {
        val half = Field.CARD_L / 2
        val a = MatOfPoint2f(*arrayOf(-half to -half, half to -half, half to half, -half to half)
            .map { val p = Field.apply(hField, zone.x + it.first, zone.z + it.second); Point(p[0], p[1]) }.toTypedArray())
        val b = MatOfPoint2f(Point(0.0, 0.0), Point(PATCH, 0.0), Point(PATCH, PATCH), Point(0.0, PATCH))
        val m = Imgproc.getPerspectiveTransform(a, b); val out = Mat()
        Imgproc.warpPerspective(gray, out, m, Size(PATCH, PATCH), Imgproc.INTER_LINEAR)
        Imgproc.GaussianBlur(out, out, Size(3.0, 3.0), 0.0)
        listOf(a, b, m).forEach { it.release() }
        return out
    }

    /** Correlação normalizada de dois retratos (-1..1). */
    fun similarity(a: Mat, b: Mat): Double {
        val r = Mat(); Imgproc.matchTemplate(a, b, r, Imgproc.TM_CCOEFF_NORMED)
        val v = r.get(0, 0)[0]; r.release()
        return if (v.isFinite()) v else 0.0
    }

    companion object {
        const val ART_PX = 320.0
        const val PATCH = 64.0
        const val MIN_SCORE = 10
    }
}
