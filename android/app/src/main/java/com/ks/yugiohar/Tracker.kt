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
    private val orb = ORB.create(900)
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

    /**
     * Pose do quadro contra a referência. [hint] = pose do fluxo neste quadro (null = perdido).
     * 1) ORB direto. 2) De lado/girado ele não passa (casas repetidas): rastreando, refina a partir de [hint]; perdido, procura
     * um palpite em vistas giradas da referência e refina. O refino desentorta o quadro com o palpite e casa só pontos vizinhos.
     */
    fun absolute(gray: Mat, hint: Mat?): Absolute? {
        if (refDesc.empty()) return null
        direct(gray)?.let { return it }
        return if (hint != null) refine(gray, hint) else relocalize(gray)
    }

    private fun direct(gray: Mat): Absolute? {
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

    private class View(val pts: Array<Point>, val desc: Mat)
    private val refArray by lazy { refKp.toArray() }
    private val wideOrb by lazy { ORB.create(1200) }

    /** A referência vista girada em volta do campo; os pontos voltam para as coordenadas da referência. */
    private val views: List<View> by lazy {
        val det = ORB.create(500)
        val list = ArrayList<View>()
        list.add(View(Array(refArray.size) { refArray[it].pt }, refDesc))
        for (yaw in doubleArrayOf(-40.0, -20.0, 20.0, 40.0)) {
            val v = orbitHomography(ref.cols(), ref.rows(), yaw)
            val warped = Mat(); Imgproc.warpPerspective(ref, warped, v, ref.size())
            val kp = MatOfKeyPoint(); val d = Mat()
            det.detectAndCompute(warped, Mat(), kp, d)
            if (d.rows() >= 2) {
                val found = kp.toArray()
                val inv = v.inv(); val src = MatOfPoint2f(*Array(found.size) { found[it].pt }); val dst = MatOfPoint2f()
                Core.perspectiveTransform(src, dst, inv)
                list.add(View(dst.toArray(), d))
                inv.release(); src.release(); dst.release()
            }
            kp.release(); warped.release(); v.release()
        }
        list
    }

    /** Câmera girando [yaw] graus em volta da normal da mesa (vista a ~40° de cima), pelo centro da imagem. */
    private fun orbitHomography(w: Int, h: Int, yaw: Double): Mat {
        val f = w / 2.0 / Math.tan(Math.toRadians(HFOV / 2))
        val ny = Math.sin(Math.toRadians(50.0)); val nz = Math.cos(Math.toRadians(50.0))
        val a = Math.toRadians(yaw); val c = Math.cos(a); val s = Math.sin(a); val t = 1 - c
        val r = arrayOf(doubleArrayOf(c, -nz * s, ny * s), doubleArrayOf(nz * s, c + ny * ny * t, ny * nz * t), doubleArrayOf(-ny * s, ny * nz * t, c + nz * nz * t))
        // ponto girado C = (0,0,1): t = C - R·C; plano n·X = n·C
        val tr = doubleArrayOf(-r[0][2], -r[1][2], 1 - r[2][2])
        val n = doubleArrayOf(0.0, ny, nz)
        val m = Array(3) { i -> DoubleArray(3) { j -> r[i][j] + tr[i] * n[j] / nz } }
        val k = Mat(3, 3, CvType.CV_64F); k.put(0, 0, f, 0.0, w / 2.0, 0.0, f, h / 2.0, 0.0, 0.0, 1.0)
        val mm = Mat(3, 3, CvType.CV_64F); mm.put(0, 0, *m[0], *m[1], *m[2])
        val ki = k.inv(); val tmp = Mat(); val out = Mat()
        Core.gemm(k, mm, 1.0, Mat(), 0.0, tmp); Core.gemm(tmp, ki, 1.0, Mat(), 0.0, out)
        listOf(k, mm, ki, tmp).forEach { it.release() }
        return out
    }

    private fun relocalize(gray: Mat): Absolute? {
        val kp = MatOfKeyPoint(); val d = Mat()
        wideOrb.detectAndCompute(gray, Mat(), kp, d)
        if (d.rows() < 2) { kp.release(); d.release(); return null }
        val b = kp.toArray()
        val guesses = ArrayList<Absolute>()
        val matcher = BFMatcher.create(Core.NORM_HAMMING, false)
        for (v in views) {
            val knn = ArrayList<MatOfDMatch>()
            matcher.knnMatch(v.desc, d, knn, 2)
            val r = ArrayList<Point>(); val c = ArrayList<Point>()
            for (m in knn) {
                val x = m.toArray()
                if (x.size == 2 && x[0].distance < 0.8f * x[1].distance) { r.add(v.pts[x[0].queryIdx]); c.add(b[x[0].trainIdx].pt) }
                m.release()
            }
            homography(r, c, COARSE_MIN)?.let { guesses.add(it) }
        }
        kp.release(); d.release()
        guesses.sortByDescending { it.inliers }
        var best: Absolute? = null
        for (g in guesses.take(3)) {
            if (best != null) break
            best = refine(gray, g.h)
        }
        guesses.forEach { it.h.release() }
        return best
    }

    /** Desentorta o quadro com [guess] e casa cada ponto da referência só com os vizinhos (raio 40 e depois 16 px). */
    private fun refine(gray: Mat, guess: Mat): Absolute? {
        var h = guess.clone()
        var n = 0
        for (radius in doubleArrayOf(40.0, 16.0)) {
            val next = near(gray, h, radius)
            h.release()
            if (next == null) return null
            h = next.h; n = next.inliers
        }
        if (n < REFINE_MIN) { h.release(); return null }
        return Absolute(h, n)
    }

    private fun near(gray: Mat, guess: Mat, radius: Double): Absolute? {
        val flat = Mat()
        Imgproc.warpPerspective(gray, flat, guess, ref.size(), Imgproc.INTER_LINEAR or Imgproc.WARP_INVERSE_MAP)
        val kp = MatOfKeyPoint(); val d = Mat()
        orb.detectAndCompute(flat, Mat(), kp, d)
        flat.release()
        if (d.rows() < 2) { kp.release(); d.release(); return null }
        val b = kp.toArray()
        val mask = Mat(refArray.size, b.size, CvType.CV_8U)
        val row = ByteArray(b.size)
        for (i in refArray.indices) {
            val p = refArray[i].pt
            for (j in b.indices) { val dx = b[j].pt.x - p.x; val dy = b[j].pt.y - p.y; row[j] = if (dx * dx + dy * dy < radius * radius) 1 else 0 }
            mask.put(i, 0, row)
        }
        val knn = ArrayList<MatOfDMatch>()
        BFMatcher.create(Core.NORM_HAMMING, false).knnMatch(refDesc, d, knn, 2, mask)
        val r = ArrayList<Point>(); val c = ArrayList<Point>()
        for (m in knn) {
            val x = m.toArray()
            if (x.isNotEmpty() && x[0].distance < 64f && (x.size < 2 || x[0].distance < 0.9f * x[1].distance)) { r.add(refArray[x[0].queryIdx].pt); c.add(b[x[0].trainIdx].pt) }
            m.release()
        }
        kp.release(); d.release(); mask.release()
        val delta = homography(r, c, COARSE_MIN) ?: return null     // referência -> quadro desentortado
        val out = Mat(); Core.gemm(guess, delta.h, 1.0, Mat(), 0.0, out)
        delta.h.release()
        return Absolute(out, delta.inliers)
    }

    private fun homography(r: List<Point>, c: List<Point>, min: Int): Absolute? {
        if (r.size < min) return null
        val src = MatOfPoint2f(*r.toTypedArray()); val dst = MatOfPoint2f(*c.toTypedArray()); val mask = Mat()
        val hm = Calib3d.findHomography(src, dst, Calib3d.RANSAC, 3.0, mask)
        val n = if (hm.empty()) 0 else Core.countNonZero(mask)
        src.release(); dst.release(); mask.release()
        if (n < min) { hm.release(); return null }
        return Absolute(hm, n)
    }

    /**
     * Aplica um ORB calculado num quadro anterior: hThen = pose do fluxo naquele quadro (null se estava perdido),
     * current = quadro de agora. Devolve a correção em px no centro da referência (-1 = não aplicou).
     */
    fun correct(abs: Absolute, hThen: Mat?, then: Mat, current: Mat): Double {
        val now = h
        if (now == null) {
            // perdido: a pose é do quadro [then]; o fluxo a traz até o quadro de agora (a busca leva alguns quadros)
            h = abs.h.clone(); inliers = abs.inliers
            refPts.clear(); curPts.clear(); refill(then)
            if (curPts.size < MIN_POINTS || !flow(then, current)) { h?.release(); h = null; inliers = 0; refPts.clear(); curPts.clear(); return -1.0 }
            if (curPts.size < REFILL_BELOW) refill(current)
            prev?.release(); prev = current.clone()
            return 0.0
        }
        // movimento desde o quadro do ORB (pela própria pose do fluxo) aplicado sobre a pose absoluta
        val past = hThen ?: return -1.0
        val inv = past.inv(); val motion = Mat(); val fixed = Mat()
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
        const val REFILL_BELOW = 110
        const val MAX_POINTS = 180
        const val ORB_MIN = 25
        const val COARSE_MIN = 8
        /** Medido no diagnóstico 23h38: palpite deslocado 1 casa chega a 79 pontos no refino; pose certa, 102 ou mais. */
        const val REFINE_MIN = 90
        const val HFOV = 69.0
    }
}
