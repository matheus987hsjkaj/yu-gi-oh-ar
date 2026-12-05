package com.ks.yugiohar

import org.opencv.calib3d.Calib3d
import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.MatOfByte
import org.opencv.core.MatOfDMatch
import org.opencv.core.MatOfFloat
import org.opencv.core.MatOfKeyPoint
import org.opencv.core.MatOfPoint
import org.opencv.core.MatOfPoint2f
import org.opencv.core.Point
import org.opencv.core.Size
import org.opencv.core.TermCriteria
import org.opencv.features2d.BFMatcher
import org.opencv.features2d.ORB
import org.opencv.imgproc.Imgproc
import org.opencv.video.Video

/**
 * Rastreio plano: quadro de referência congelado -> quadro atual (homografia H).
 * Fluxo óptico de quadro a quadro (cada ponto guarda a posição na referência), reposição de pontos pela H atual e,
 * em paralelo (quem chama decide a thread), ORB contra a referência para tirar a deriva e recuperar quando perde.
 */
class Tracker(refGray: Mat) {
    private val ref: Mat = refGray.clone()
    private val orb = ORB.create(1200)
    private val refKp = MatOfKeyPoint()
    private val refDesc = Mat()
    private var prev: Mat? = null
    private var refPts = ArrayList<Point>()
    private var curPts = ArrayList<Point>()
    /** referência -> quadro atual; null = perdido */
    var h: Mat? = null; private set
    var inliers = 0; private set

    init { orb.detectAndCompute(ref, Mat(), refKp, refDesc) }

    val refFeatures get() = refKp.rows()

    /** Um quadro. Devolve true se a pose foi medida neste quadro. */
    fun step(gray: Mat): Boolean {
        val p = prev
        var ok = false
        if (p != null && h != null && curPts.size >= MIN_POINTS) ok = flow(p, gray)
        if (!ok) { h = null; inliers = 0; refPts.clear(); curPts.clear() }
        if (ok && curPts.size < REFILL_BELOW) refill(gray)
        p?.release()
        prev = gray.clone()
        return ok
    }

    private fun flow(p: Mat, g: Mat): Boolean {
        val a = MatOfPoint2f(*curPts.toTypedArray())
        val b = MatOfPoint2f(); val back = MatOfPoint2f()
        val st = MatOfByte(); val st2 = MatOfByte(); val err = MatOfFloat()
        val win = Size(21.0, 21.0)
        val crit = TermCriteria(TermCriteria.COUNT + TermCriteria.EPS, 20, 0.03)
        Video.calcOpticalFlowPyrLK(p, g, a, b, st, err, win, 3, crit)
        Video.calcOpticalFlowPyrLK(g, p, b, back, st2, err, win, 3, crit)
        val s1 = st.toArray(); val s2 = st2.toArray(); val bb = b.toArray(); val bk = back.toArray()
        val r = ArrayList<Point>(); val c = ArrayList<Point>()
        for (i in curPts.indices) {
            if (s1[i].toInt() != 1 || s2[i].toInt() != 1) continue
            val dx = bk[i].x - curPts[i].x; val dy = bk[i].y - curPts[i].y
            if (dx * dx + dy * dy > 1.0) continue
            r.add(refPts[i]); c.add(bb[i])
        }
        listOf(a, b, back, st, st2, err).forEach { it.release() }
        return fit(r, c, MIN_POINTS)
    }

    /** RANSAC referência -> atual; guarda só os pontos que concordam. */
    private fun fit(r: List<Point>, c: List<Point>, min: Int): Boolean {
        if (r.size < min) return false
        val src = MatOfPoint2f(*r.toTypedArray()); val dst = MatOfPoint2f(*c.toTypedArray()); val mask = Mat()
        val hm = Calib3d.findHomography(src, dst, Calib3d.RANSAC, 2.5, mask)
        src.release(); dst.release()
        if (hm.empty()) { mask.release(); return false }
        val nr = ArrayList<Point>(); val nc = ArrayList<Point>()
        for (i in r.indices) if (mask.get(i, 0)[0] != 0.0) { nr.add(r[i]); nc.add(c[i]) }
        mask.release()
        if (nr.size < min || nr.size < r.size * 0.5) { hm.release(); return false }
        h?.release(); h = hm; inliers = nr.size; refPts = nr; curPts = nc
        return true
    }

    private fun refill(g: Mat) {
        val hm = h ?: return
        val found = MatOfPoint()
        val mask = Mat.zeros(g.size(), CvType.CV_8U)
        mask.setTo(org.opencv.core.Scalar(255.0))
        for (q in curPts) Imgproc.circle(mask, q, 8, org.opencv.core.Scalar(0.0), -1)
        Imgproc.goodFeaturesToTrack(g, found, MAX_POINTS - curPts.size, 0.01, 8.0, mask, 5)
        val news = found.toArray()
        found.release(); mask.release()
        if (news.isEmpty()) return
        val inv = hm.inv()
        val src = MatOfPoint2f(*news); val dst = MatOfPoint2f()
        Core.perspectiveTransform(src, dst, inv)
        val back = dst.toArray()
        for (i in news.indices) {
            val q = back[i]
            if (q.x < 0 || q.y < 0 || q.x >= ref.cols() || q.y >= ref.rows()) continue
            curPts.add(news[i]); refPts.add(q)
        }
        inv.release(); src.release(); dst.release()
    }

    /** Resultado do ORB contra a referência para um quadro. Pode rodar em outra thread (só lê a referência). */
    class Absolute(val h: Mat, val inliers: Int)

    fun absolute(gray: Mat): Absolute? {
        if (refDesc.empty()) return null
        val kp = MatOfKeyPoint(); val d = Mat()
        orb.detectAndCompute(gray, Mat(), kp, d)
        if (d.rows() < 2) { kp.release(); d.release(); return null }
        val knn = ArrayList<MatOfDMatch>()
        BFMatcher.create(Core.NORM_HAMMING, false).knnMatch(refDesc, d, knn, 2)
        val a = refKp.toArray(); val b = kp.toArray()
        val r = ArrayList<Point>(); val c = ArrayList<Point>()
        for (m in knn) {
            val x = m.toArray()
            if (x.size == 2 && x[0].distance < 0.8f * x[1].distance) { r.add(a[x[0].queryIdx].pt); c.add(b[x[0].trainIdx].pt) }
            m.release()
        }
        kp.release(); d.release()
        if (r.size < ORB_MIN) return null
        val src = MatOfPoint2f(*r.toTypedArray()); val dst = MatOfPoint2f(*c.toTypedArray()); val mask = Mat()
        val hm = Calib3d.findHomography(src, dst, Calib3d.RANSAC, 3.0, mask)
        val n = if (hm.empty()) 0 else Core.countNonZero(mask)
        src.release(); dst.release(); mask.release()
        if (n < ORB_MIN) { hm.release(); return null }
        return Absolute(hm, n)
    }

    /**
     * Aplica um ORB calculado num quadro anterior: hThen = pose do fluxo naquele quadro (null se estava perdido),
     * current = quadro de agora. Devolve a correção em px no centro da referência (-1 = não aplicou).
     */
    fun correct(abs: Absolute, hThen: Mat?, current: Mat): Double {
        val now = h
        if (now != null && hThen == null) return -1.0
        if (now == null) {
            // perdido: parte da pose do ORB e confirma pelo fluxo no próximo quadro
            h?.release(); h = abs.h.clone(); inliers = abs.inliers
            refPts.clear(); curPts.clear(); refill(current)
            prev?.release(); prev = current.clone()
            return 0.0
        }
        // movimento desde o quadro do ORB (pela própria pose do fluxo) aplicado sobre a pose absoluta
        val inv = hThen.inv(); val motion = Mat(); val fixed = Mat()
        Core.gemm(now, inv, 1.0, Mat(), 0.0, motion)
        Core.gemm(motion, abs.h, 1.0, Mat(), 0.0, fixed)
        val c = MatOfPoint2f(Point(ref.cols() / 2.0, ref.rows() / 2.0)); val a = MatOfPoint2f(); val b = MatOfPoint2f()
        Core.perspectiveTransform(c, a, now); Core.perspectiveTransform(c, b, fixed)
        val dist = Math.hypot(a.toArray()[0].x - b.toArray()[0].x, a.toArray()[0].y - b.toArray()[0].y)
        inv.release(); motion.release(); c.release(); a.release(); b.release()
        if (dist < 1.5) { fixed.release(); return dist }
        h?.release(); h = fixed
        val back = fixed.inv()
        if (curPts.isNotEmpty()) {
            val src = MatOfPoint2f(*curPts.toTypedArray()); val dst = MatOfPoint2f()
            Core.perspectiveTransform(src, dst, back)
            refPts = ArrayList(dst.toList()); src.release(); dst.release()
        }
        back.release()
        return dist
    }

    companion object {
        const val MIN_POINTS = 25
        const val REFILL_BELOW = 140
        const val MAX_POINTS = 250
        const val ORB_MIN = 25
    }
}
