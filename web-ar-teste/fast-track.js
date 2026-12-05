/* Rastreador rápido (v1.42), num worker próprio: mede só o movimento do tapete de um quadro do vídeo para o seguinte
 * (fluxo óptico em 400 px) e soma esse movimento à última pose COMPLETA do worker da visão. Assim há uma pose para
 * (quase) cada quadro do vídeo, dezenas de ms depois dele, e o desenho síncrono deixa de segurar a imagem 300–500 ms
 * (diagnósticos 14h37/14h38/14h40: poses completas chegam 150–200 ms depois do quadro, a cada 130–200 ms).
 * A pose completa continua sendo a verdade: cada uma que chega reancora a soma, então a deriva não passa de poucos quadros.
 * H sempre em pixels do quadro de 800 px (cadastro -> quadro), como no resto do app. */
"use strict";
const FastTrack = (() => {
  const MAX_PTS = 120, REFILL = 70, MIN_INL = 15, MIN_FRAC = 0.6, KEEP_MS = 3000, ANCHOR_STALE_MS = 1500, GAP_MS = 500;
  const mul = (a, b) => { const r = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]; return r; };
  const inv = (m) => { const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
    return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det); };
  const ap = (H, p) => { const w = H[6] * p[0] + H[7] * p[1] + H[8]; return [(H[0] * p[0] + H[1] * p[1] + H[2]) / w, (H[3] * p[0] + H[4] * p[1] + H[5]) / w]; };
  const norm = (m) => m.map((v) => v / m[8]);
  const I = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];

  /** Soma dos movimentos + âncora na pose completa. Puro (sem OpenCV): hist guarda C(t) = quadro inicial do trecho -> quadro t. */
  function Fuser() {
    let hist = [], seg = 0, C = I(), anchor = null;
    /** Quadro novo: step = homografia quadro anterior -> este (px de 800), ou null se não deu para medir (começa outro trecho). */
    function frame(t, step) {
      if (!step || (hist.length && t - hist[hist.length - 1].t > GAP_MS)) { seg++; C = I(); } else C = norm(mul(step, C));
      hist.push({ t, seg, C });
      while (hist.length > 2 && t - hist[0].t > KEEP_MS) hist.shift();
      return pose(t);
    }
    /** C no horário t (exato ou entre dois quadros do mesmo trecho). */
    function at(t) {
      for (let i = hist.length - 1; i >= 0; i--) {
        const a = hist[i];
        if (a.t > t) continue;
        const b = hist[i + 1];
        if (t - a.t < 1 || !b) return t - a.t <= 80 ? a : null;
        if (b.seg !== a.seg) return t - a.t <= 5 ? a : b.t - t <= 5 ? b : null;
        const f = (t - a.t) / (b.t - a.t);
        return { t, seg: a.seg, C: a.C.map((v, k) => v + f * (b.C[k] - v)) };
      }
      return hist.length && hist[0].t - t <= 5 ? hist[0] : null;
    }
    /** Pose completa H medida no quadro do horário t. */
    function full(t, H) {
      if (anchor && t <= anchor.t) return false;
      const h = at(t);
      if (!h) return false;
      anchor = { t, seg: h.seg, H0: norm(mul(inv(h.C), H)) };           // H0 = pose levada de volta ao início do trecho
      return true;
    }
    /** Pose fundida para o quadro mais novo (horário t); null sem âncora válida no mesmo trecho. */
    function pose(t) {
      const h = hist[hist.length - 1];
      if (!anchor || !h || h.t !== t || anchor.seg !== h.seg || t - anchor.t > ANCHOR_STALE_MS) return null;
      return norm(mul(h.C, anchor.H0));
    }
    const reset = () => { hist = []; anchor = null; seg++; C = I(); };
    return { frame, full, pose, reset, anchorT: () => (anchor ? anchor.t : null) };
  }

  /** Movimento entre quadros (precisa do OpenCV). field = polígono do tapete no quadro (px do quadro pequeno). */
  function Motion() {
    let prev = null, pts = [];
    const reset = () => { if (prev) prev.delete(); prev = null; pts = []; };
    function corners(gray, field, max, avoid) {
      const cx = field.reduce((s, p) => s + p[0], 0) / field.length, cy = field.reduce((s, p) => s + p[1], 0) / field.length;
      const poly = field.map((p) => [Math.round(cx + 1.12 * (p[0] - cx)), Math.round(cy + 1.12 * (p[1] - cy))]);
      const mask = cv.Mat.zeros(gray.rows, gray.cols, cv.CV_8UC1), m = cv.matFromArray(poly.length, 1, cv.CV_32SC2, poly.flat()), v = new cv.MatVector(), out = new cv.Mat();
      v.push_back(m); cv.fillPoly(mask, v, new cv.Scalar(255));
      for (const p of avoid) cv.circle(mask, new cv.Point(Math.round(p[0]), Math.round(p[1])), 6, new cv.Scalar(0), -1);
      cv.goodFeaturesToTrack(gray, out, max, 0.01, 6, mask, 5);
      const r = []; for (let i = 0; i < out.rows; i++) r.push([out.data32F[2 * i], out.data32F[2 * i + 1]]);
      [mask, m, out].forEach((x) => x.delete()); v.delete();
      return r;
    }
    /** gray passa a ser do rastreador. Devolve { H, inliers } (anterior -> este, px do quadro pequeno) ou null. */
    function step(gray, field) {
      let res = null;
      if (prev && (prev.cols !== gray.cols || prev.rows !== gray.rows)) reset();
      if (prev && pts.length >= MIN_INL) {
        const n = pts.length, a = cv.matFromArray(n, 1, cv.CV_32FC2, pts.flat()), b = new cv.Mat(), back = new cv.Mat();
        const st = new cv.Mat(), st2 = new cv.Mat(), err = new cv.Mat(), win = new cv.Size(15, 15), crit = new cv.TermCriteria(3, 15, 0.03);
        cv.calcOpticalFlowPyrLK(prev, gray, a, b, st, err, win, 3, crit);
        cv.calcOpticalFlowPyrLK(gray, prev, b, back, st2, err, win, 3, crit);
        const src = [], dst = [];
        for (let i = 0; i < n; i++) {
          if (!st.data[i] || !st2.data[i]) continue;
          if (Math.hypot(back.data32F[2 * i] - pts[i][0], back.data32F[2 * i + 1] - pts[i][1]) > 1) continue;
          src.push(pts[i][0], pts[i][1]); dst.push(b.data32F[2 * i], b.data32F[2 * i + 1]);
        }
        [a, b, back, st, st2, err].forEach((x) => x.delete());
        const m = src.length / 2;
        pts = [];
        if (m >= MIN_INL) {
          const S = cv.matFromArray(m, 1, cv.CV_32FC2, src), D = cv.matFromArray(m, 1, cv.CV_32FC2, dst), mask = new cv.Mat();
          const Hm = cv.findHomography(S, D, cv.RANSAC, 1.5, mask);
          const keep = []; for (let i = 0; i < mask.rows; i++) if (mask.data[i]) keep.push([dst[2 * i], dst[2 * i + 1]]);
          if (!Hm.empty() && keep.length >= MIN_INL && keep.length >= MIN_FRAC * m) { res = { H: Array.from(Hm.data64F), inliers: keep.length }; pts = keep; }
          [S, D, mask, Hm].forEach((x) => x.delete());
        }
      } else pts = [];
      if (pts.length < REFILL && field) try { pts = pts.concat(corners(gray, field, MAX_PTS - pts.length, pts)); } catch (e) { /* tapete fora da tela */ }
      if (prev) prev.delete();
      prev = gray;
      return res;
    }
    return { step, reset };
  }
  return { Fuser, Motion, mul, inv, ap };
})();
if (typeof module !== "undefined") module.exports = FastTrack;

// ---------------------------------------------------------------- worker
if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  importScripts("lib/opencv-4.10.0.js");
  const fuser = FastTrack.Fuser(), motion = FastTrack.Motion(), S = 2, Sm = [S, 0, 0, 0, S, 0, 0, 0, 1], Si = [1 / S, 0, 0, 0, 1 / S, 0, 0, 0, 1];
  let ready = false, off = null, ctx = null, field = null, lastH = null;      // field/lastH: cantos do tapete no cadastro e última pose
  const wait = () => { if (self.cv && cv.Mat) { ready = true; self.postMessage({ type: "init" }); } else if (self.cv && cv.then) cv.then((m) => { delete m.then; self.cv = m; wait(); }); else setTimeout(wait, 50); };
  wait();
  self.onmessage = (e) => {
    const m = e.data;
    if (m.type === "reset") { fuser.reset(); motion.reset(); field = m.field; lastH = m.H; return; }
    if (m.type === "full") { if (fuser.full(m.tf, m.H)) lastH = m.H; return; }
    if (m.type !== "frame") return;
    if (!ready || !field || !lastH) { m.bmp.close(); self.postMessage({ type: "pose", tf: m.tf, H: null }); return; }
    const t0 = performance.now();
    let H = null, inliers = 0, err = null;
    try {
      if (!off || off.width !== m.bmp.width || off.height !== m.bmp.height) { off = new OffscreenCanvas(m.bmp.width, m.bmp.height); ctx = off.getContext("2d", { willReadFrequently: true }); }
      ctx.drawImage(m.bmp, 0, 0); m.bmp.close();
      const rgba = cv.matFromImageData(ctx.getImageData(0, 0, off.width, off.height)), gray = new cv.Mat();
      cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY); rgba.delete();
      const r = motion.step(gray, field.map((p) => FastTrack.ap(FastTrack.mul(Si, lastH), p)));
      if (r) inliers = r.inliers;
      H = fuser.frame(m.tf, r ? FastTrack.mul(Sm, FastTrack.mul(r.H, Si)) : null);
      if (H) lastH = H;
    } catch (x) { err = x.message || String(x); motion.reset(); }
    self.postMessage({ type: "pose", tf: m.tf, H, inliers, ms: performance.now() - t0, error: err });
  };
}
