// Avalia o núcleo do rastreio por marcadores (web-ar-teste/marcadores-core.js) numa sequência de sim_render.py.
// Aprende o layout nos primeiros --aprender quadros e depois só rastreia. Erro = distância (mm, no plano da mesa)
// entre onde a pose estimada põe 15 pontos do tapete e onde eles estão de verdade.
// Uso: node sim_markers.js PASTA [--aprender 60] [--w 960]
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const DIR = args[0], LEARN_N = +opt("--aprender", 60), PROC = +opt("--proc", 0), WIN = opt("--win", "");
// Vínculo layout aprendido <-> mesa: similaridade (escala, giro, posição) pelos centros dos marcadores, como o
// cadastro do tapete fará na integração. Erro de escala do layout (viés dos cantos) não conta como erro de rastreio.
function simil(L, meta) {
  const A = [], B = [];
  for (const id of Object.keys(L.m)) { if (!meta.pos[id]) continue; const c = L.m[id].c, g = meta.pos[id];
    A.push([(c[0][0] + c[2][0]) / 2, (c[0][1] + c[2][1]) / 2]); B.push([g[0] + meta.size / 2, g[1] + meta.size / 2]); }
  const ma = [0, 1].map((k) => A.reduce((s, p) => s + p[k], 0) / A.length), mb = [0, 1].map((k) => B.reduce((s, p) => s + p[k], 0) / B.length);
  let sc = 0, ss = 0, na = 0;
  for (let i = 0; i < A.length; i++) { const a = [A[i][0] - ma[0], A[i][1] - ma[1]], b = [B[i][0] - mb[0], B[i][1] - mb[1]]; sc += a[0] * b[0] + a[1] * b[1]; ss += a[0] * b[1] - a[1] * b[0]; na += a[0] ** 2 + a[1] ** 2; }
  const th = Math.atan2(ss, sc), k = Math.hypot(sc, ss) / na, co = Math.cos(th), si = Math.sin(th);
  console.log(`vínculo layout->mesa: escala ${k.toFixed(4)}, giro ${(th * 180 / Math.PI).toFixed(3)}°`);
  // verdade -> aprendido
  return { toEst: (p) => { const x = (p[0] - mb[0]) / k, y = (p[1] - mb[1]) / k; return [ma[0] + co * x + si * y, ma[1] - si * x + co * y]; } };
}
(async () => {
  let cv = require(path.join(__dirname, "../../web-ar-teste/lib/opencv-4.10.0.js"));
  if (cv instanceof Promise) cv = await cv; else if (!cv.Mat) await new Promise((r) => (cv.onRuntimeInitialized = r));
  global.cv = cv;
  const MC = require(path.join(__dirname, "../../web-ar-teste/marcadores-core.js"));
  const meta = JSON.parse(fs.readFileSync(path.join(DIR, "meta.json"))), W = meta.W, H = meta.H;
  const sc = PROC ? PROC / W : 1, PW = Math.round(W * sc), PH = Math.round(H * sc);
  const cam = { f: (PW / 2) / Math.tan((meta.hfov * Math.PI) / 360), cx: PW / 2, cy: PH / 2 };
  const det = MC.makeDetector(cv, WIN ? { win: WIN.split(',').map(Number) } : {}), small = new cv.Mat(), L = MC.newLayout(meta.size), gray = new cv.Mat(H, W, cv.CV_8UC1);
  // pontos de teste: grade 5×3 sobre o tapete (mm da textura)
  const [x0, y0, x1, y1] = meta.mat, pts = [];
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) pts.push([x0 + ((x1 - x0) * i) / 4, y0 + ((y1 - y0) * j) / 2]);
  let T = null; const errs = [], ms = [], lost = []; let nDet = 0, origin = null;
  for (let i = 0; i < meta.frames.length; i++) {
    gray.data.set(fs.readFileSync(path.join(DIR, String(i).padStart(3, "0") + ".gray")));
    const t0 = performance.now(); if (sc !== 1) cv.resize(gray, small, new cv.Size(PW, PH), 0, 0, cv.INTER_AREA);
    const dets = MC.detect(cv, det, sc !== 1 ? small : gray);
    if (i === LEARN_N) { const b = MC.bundle(cv, L, cam, 20); console.log('ajuste conjunto final:', JSON.stringify(b)); }
    const r = i < LEARN_N ? MC.learn(cv, L, dets, cam) : MC.track(cv, L, dets, cam);
    ms.push(performance.now() - t0); nDet += dets.length;
    if (origin == null && L.origin != null) origin = meta.pos[String(L.origin)];
    if (i < LEARN_N) continue;
    if (!r) { lost.push(i); continue; }
    if (!T) T = simil(L, meta);
    const Hgt = meta.frames[i].H, Hgi = MC.inv3(Hgt);
    // plano estimado = plano verdadeiro - origem (marcador de menor id está alinhado aos eixos da textura)
    let e = 0, emax = 0;
    for (const p of pts) {
      const px = MC.apH(r.H, T.toEst(p)).map((v) => v / sc), back = MC.apH(Hgi, px);
      const d = Math.hypot(back[0] - p[0], back[1] - p[1]); e += d; emax = Math.max(emax, d);
    }
    errs.push({ i, mean: e / pts.length, max: emax, n: r.used.length, rms: r.rms });
  }
  const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const m = errs.map((e) => e.mean), mx = errs.map((e) => e.max);
  console.log("layout:", JSON.stringify(MC.layoutSummary(L)));
  // erro do layout aprendido (cantos, mm)
  let le = 0, ln = 0;
  for (const id of Object.keys(L.m)) if (MC.usable(L, +id)) { const pc = MC.planeCorners(L, +id), g = meta.pos[id]; MC.square(meta.size, g[0] - origin[0], g[1] - origin[1]).forEach((c, k) => { le = Math.max(le, Math.hypot(c[0] - pc[k][0], c[1] - pc[k][1])); ln++; }); }
  console.log(`layout: erro máx dos cantos aprendidos ${le.toFixed(2)} mm (${ln / 4} marcadores)`);
  console.log(`rastreio (${errs.length} quadros após aprender): erro médio ${q(m, 0.5).toFixed(2)} mm mediana, p95 ${q(m, 0.95).toFixed(2)}, pior ponto p95 ${q(mx, 0.95).toFixed(2)}, máx ${Math.max(...mx).toFixed(2)} mm`);
  console.log(`sem pose: ${lost.length} quadros ${lost.length ? "(" + lost.slice(0, 20).join(",") + ")" : ""}; marcadores/quadro ${(nDet / meta.frames.length).toFixed(1)}; ms/quadro (Node, PC) mediana ${q(ms, 0.5).toFixed(1)} p95 ${q(ms, 0.95).toFixed(1)}`);
  const occl = errs.filter((e) => e.i >= 120 && e.i < 160).map((e) => e.mean);
  if (occl.length) console.log(`durante a oclusão (quadros 120–159): ${occl.length}/40 com pose, erro médio mediana ${q(occl, 0.5).toFixed(2)} mm, máx ${Math.max(...occl).toFixed(2)}`);
  const worst = [...errs].sort((a, b) => b.max - a.max).slice(0, 3);
  console.log("piores:", worst.map((e) => `q${e.i} ${e.max.toFixed(1)}mm n=${e.n} rms=${e.rms.toFixed(2)} d=${meta.frames[e.i].dist.toFixed(0)} el=${meta.frames[e.i].el.toFixed(0)}`).join(" | "));
})();
