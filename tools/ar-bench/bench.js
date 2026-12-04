/* Banco de teste do rastreio (reproduzível, sem celular).
 * Uso: node tools/ar-bench/bench.js FOTO_DO_TAPETE_VAZIO.jpg [pasta web-ar-teste] [--fps 6] [--seg 50] [--vel 1] [--quadros out.json]
 *   --salto T:daz:del:dd[:dur]  salto brusco da câmera no instante T (levantar/girar rápido); mede quadros até recuperar
 *   --oclusao T:dur             cobre o tapete (mão/sombra) de T por dur s
 *   --corrompe T:dk             no instante T a pose do worker é deslocada dk colunas (rastreio seguindo um erro)
 *   --deck                      Deck e Deck Extra (pilhas de 30 mm) nas casas de deck, já no cadastro
 * A foto (tapete vazio, sua metade inteira) vira uma textura plana em mm. Uma câmera virtual (FOV 68°, 800 × 450) anda
 * em volta dela: azimute ±20°, elevação 40–60°, distância 35–55 cm, tremor de mão, giro e inclinação, borrão de
 * movimento e ruído. Cada quadro passa pelo vision-worker.js de verdade (o mesmo do celular), com o cadastro feito
 * pelo próprio registerAuto no 1º quadro. Mede, contra a posição verdadeira: erro das casas de monstro no tapete
 * (mm), tremor (variação do erro entre quadros, mm), deriva (fim − começo), quadros perdidos e ms/quadro.
 * Fotos pessoais ficam fora do repositório: passe o caminho. */
const fs = require("fs"), vm = require("vm"), path = require("path"), { execSync } = require("child_process");
const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const PHOTO = args[0], DIR = path.resolve(args[1] && !args[1].startsWith("--") ? args[1] : path.join(__dirname, "../../web-ar-teste"));
const FPS = +opt("--fps", 6), SEG = +opt("--seg", 50), VEL = +opt("--vel", 1), W = 800, H = 450, HFOV = 68;
(async () => {
  let cv = require(path.join(DIR, "lib/opencv-4.10.0.js"));
  if (cv instanceof Promise) cv = await cv; else if (!cv.Mat) await new Promise((r) => (cv.onRuntimeInitialized = r));
  global.cv = cv;
  vm.runInThisContext(fs.readFileSync(path.join(DIR, "mat.js"), "utf8").replace(/if \(typeof module[\s\S]*$/, ""));
  const out = []; let running = false;
  global.self = { postMessage: (m) => out.push(m), location: { search: "" } }; global.importScripts = () => {};
  global.OffscreenCanvas = class { constructor(w, h) { this.width = w; this.height = h; } getContext() { const c = this; return { drawImage(b) { c.m = b.m; }, getImageData() { return { data: c.m.data, width: c.m.cols, height: c.m.rows }; } }; } };
  global.fetch = async () => ({ json: async () => JSON.parse(fs.readFileSync(path.join(DIR, "cartas-indice.json"))) });
  vm.runInThisContext(fs.readFileSync(path.join(DIR, "vision-worker.js"), "utf8").replace(/importScripts\([^)]*\);?.*/, ""));
  const send = async (m) => { self.onmessage({ data: m }); for (let i = 0; i < 2000 && !out.length; i++) await new Promise((r) => setTimeout(r, 2)); return out.pop(); };
  const bmpOf = (m) => ({ m, width: m.cols, height: m.rows, close() {} });
  await send({ type: "init" });

  // ---- textura do tapete em mm (2 px/mm) a partir da foto
  const raw = execSync(`ffmpeg -loglevel error -i "${PHOTO}" -vf scale=1920:1080 -f rawvideo -pix_fmt rgba -`, { maxBuffer: 1e9 });
  const big = new cv.Mat(1080, 1920, cv.CV_8UC4); big.data.set(raw);
  const lo = new cv.Mat(); cv.resize(big, lo, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
  const r0 = registerAuto(lo, HFOV, 0); const [pX, pY] = fieldPitchMM(r0);
  const PX = 2, gk0 = -0.8, gr0 = -1.9, TW = Math.round(7.6 * pX * PX), TH = Math.round(3.8 * pY * PX);
  const S = [1920 / W, 0, 0, 0, 1080 / H, 0, 0, 0, 1];
  const texToGrid = [1 / (PX * pX), 0, gk0, 0, 1 / (PX * pY), gr0, 0, 0, 1];
  const Htex = mul3(S, mul3(r0.H, texToGrid));          // pixel da textura -> pixel da foto
  const tex = new cv.Mat(); const Hm0 = cv.matFromArray(3, 3, cv.CV_64F, Htex);
  cv.warpPerspective(big, tex, Hm0, new cv.Size(TW, TH), cv.INTER_LINEAR | cv.WARP_INVERSE_MAP, cv.BORDER_CONSTANT, new cv.Scalar(20, 20, 20, 255));

  // ---- câmera virtual (mundo em mm: X = coluna, Y = linha para o jogador, Z para dentro da mesa)
  const f = W / 2 / Math.tan((HFOV * Math.PI) / 360), K = [f, 0, W / 2, 0, f, H / 2, 0, 0, 1];
  const n3 = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); }, cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const D = Math.PI / 180, C = [3 * pX, 0.4 * pY, 0];
  // --salto T:daz:del:dd  (+ opcional :dur) = a câmera dá um salto de uma vez (levantar/girar rápido) no instante T (s), por
  // dur segundos (padrão: fica); --oclusao T:dur cobre o tapete com um retângulo escuro (mão/sombra) de T por dur s
  const CORR = opt("--corrompe") ? opt("--corrompe").split(":").map(Number) : null;   // T:dk -> pose do worker deslocada dk colunas (grade presa no lugar errado)
  const SALTO = opt("--salto") ? opt("--salto").split(":").map(Number) : null, OCL = opt("--oclusao") ? opt("--oclusao").split(":").map(Number) : null;
  let lastRt = null;
  // --deck: Deck e Deck Extra (pilhas de 30 mm de altura, capas azuis) nas casas MAIN_DECK (6,1) e EXTRA_DECK (0,1)
  const DECK = args.includes("--deck");
  function drawDecks(fr) {
    const { R, tt } = lastRt, prj = ([X, Y, Z]) => { const c = R.map((r, i) => r[0] * X + r[1] * Y + r[2] * Z + tt[i]); return [f * c[0] / c[2] + W / 2, f * c[1] / c[2] + H / 2]; };
    for (const [k, rr] of [[0, 1], [6, 1]]) {
      const cx = k * pX, cy = rr * pY, hw = 33, hl = 46, h = 30;
      const b = [[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]].map(([x, y]) => [cx + x, cy + y]);
      const bot = b.map(([x, y]) => prj([x, y, 0])), top = b.map(([x, y]) => prj([x, y, -h]));
      const poly = (pts, col) => { const m = cv.matFromArray(pts.length, 1, cv.CV_32SC2, pts.flat().map(Math.round)); const v = new cv.MatVector(); v.push_back(m); cv.fillPoly(fr, v, col); m.delete(); v.delete(); };
      for (let i = 0; i < 4; i++) poly([bot[i], bot[(i + 1) % 4], top[(i + 1) % 4], top[i]], new cv.Scalar(25, 35, 120, 255));
      poly(top, new cv.Scalar(45, 70, 200, 255));
      for (let i = 0; i < 4; i++) cv.line(fr, new cv.Point(...top[i].map(Math.round)), new cv.Point(...top[(i + 1) % 4].map(Math.round)), new cv.Scalar(150, 170, 255, 255), 1);
    }
  }
  function pose(t) {
    const tj = t; t *= VEL;
    const jump = SALTO && tj >= SALTO[0] && (!SALTO[4] || tj < SALTO[0] + SALTO[4]) ? SALTO : null;
    const az = (20 * Math.sin((2 * Math.PI * t) / 20) + 2.5 * Math.sin((2 * Math.PI * t) / 1.3) + (jump ? jump[1] : 0)) * D;
    const el = (50 + 10 * Math.sin((2 * Math.PI * t) / 13) + 1.5 * Math.sin((2 * Math.PI * t) / 0.9) + (jump ? jump[2] : 0)) * D;
    const d = 450 + 100 * Math.sin((2 * Math.PI * t) / 17) + (jump ? jump[3] : 0), roll = 2 * Math.sin((2 * Math.PI * t) / 5) * D;
    const tg = [C[0] + 15 * Math.sin(t / 2.1), C[1] + 10 * Math.sin(t / 3.3), 0];
    const P = [tg[0] + d * Math.sin(az) * Math.cos(el), tg[1] + d * Math.cos(az) * Math.cos(el), -d * Math.sin(el)];
    const z = n3(tg.map((x, i) => x - P[i])); let x = n3(cr(z, [0, 0, -1])); let y = cr(z, x);
    const xr = x.map((v, i) => Math.cos(roll) * v + Math.sin(roll) * y[i]), yr = y.map((v, i) => -Math.sin(roll) * x[i] + Math.cos(roll) * v);
    const R = [xr, yr, z], tt = R.map((row) => -(row[0] * P[0] + row[1] * P[1] + row[2] * P[2]));
    lastRt = { R, tt };
    return mul3(K, [R[0][0], R[0][1], tt[0], R[1][0], R[1][1], tt[1], R[2][0], R[2][1], tt[2]]);   // mundo(X,Y,1) -> imagem
  }
  const gridToWorld = [pX, 0, 0, 0, pY, 0, 0, 0, 1], texToWorld = [1 / PX, 0, gk0 * pX, 0, 1 / PX, gr0 * pY, 0, 0, 1];
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  function render(t, prevGt) {
    const Hw = pose(t), Gt = mul3(Hw, gridToWorld), Hm = cv.matFromArray(3, 3, cv.CV_64F, mul3(Hw, texToWorld));
    const fr = new cv.Mat(); cv.warpPerspective(tex, fr, Hm, new cv.Size(W, H), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(25, 22, 20, 255)); Hm.delete();
    if (DECK) drawDecks(fr);
    if (prevGt) {                                           // borrão de movimento: ~15% do deslocamento entre leituras
      const a = applyH(Gt, 3, 0.5), b = applyH(prevGt, 3, 0.5), dx = a[0] - b[0], dy = a[1] - b[1], L = Math.round(0.15 * Math.hypot(dx, dy));
      if (L >= 2) { const k = cv.Mat.zeros(2 * L + 1, 2 * L + 1, cv.CV_32F); const ux = dx / Math.hypot(dx, dy), uy = dy / Math.hypot(dx, dy);
        for (let s = -L; s <= L; s++) k.floatPtr(Math.round(L + s * uy), Math.round(L + s * ux))[0] = 1;
        const k2 = new cv.Mat(); k.convertTo(k2, -1, 1 / cv.countNonZero(k)); cv.filter2D(fr, fr, -1, k2); k.delete(); k2.delete(); }
    }
    if (OCL && t >= OCL[0] && t < OCL[0] + OCL[1]) cv.rectangle(fr, new cv.Point(Math.round(W * 0.15), Math.round(H * 0.25)), new cv.Point(Math.round(W * 0.85), Math.round(H * 0.95)), new cv.Scalar(30, 28, 26, 255), -1);
    const g = 1 + 0.08 * Math.sin(t / 3.7);                // luz mudando + ruído
    const d = fr.data; for (let i = 0; i < d.length; i += 4) { const nz = (rnd() - 0.5) * 10; d[i] = Math.min(255, Math.max(0, d[i] * g + nz)); d[i + 1] = Math.min(255, Math.max(0, d[i + 1] * g + nz)); d[i + 2] = Math.min(255, Math.max(0, d[i + 2] * g + nz)); }
    return { fr, Gt };
  }
  // ---- cadastro no 1º quadro (como o usuário faz)
  const first = render(0, null);
  if (opt("--png")) { const t = render(+opt("--png"), null).fr; fs.writeFileSync("/tmp/bench_frame.raw", Buffer.from(t.data)); }
  const reg = registerAuto(first.fr, HFOV, 0); setPitchMM(fieldPitchMM(reg));
  const plain = { H: reg.H, sPx: reg.sPx, lPx: reg.lPx, zones: {} }; for (const [k, z] of Object.entries(reg.zones)) plain.zones[k] = { k: z.k, rr: z.rr, quad: z.quad, center: z.center };
  await send({ type: "register", bmp: bmpOf(first.fr), reg: plain, pitch: PITCH_MM });
  const MON = [1, 2, 3, 4, 5].map((k) => [k, 0]);
  const errMM = (Hg, Gt) => { const Gi = inv3h(Gt); return MON.map(([k, r]) => { const p = applyH(Hg, k, r), g = applyH(Gi, p[0], p[1]); return [(g[0] - k) * pX, (g[1] - r) * pY]; }); };
  const e0 = errMM(reg.H, first.Gt), regErr = Math.max(...e0.map((v) => Math.hypot(...v)));
  // ---- vídeo
  const TT = {};
  let shownHg = reg.H, prevGt0 = first.Gt, rej = 0, prev = first.Gt, lost = 0, held = 0, n = 0, ms = 0; const E = [], J = []; let lastE = null; const frames = [];
  for (let i = 1; i <= FPS * SEG; i++) {
    const t = i / FPS, { fr, Gt } = render(t, prev); prev = Gt;
    if (CORR && Math.abs(t - CORR[0]) < 0.5 / FPS) vm.runInThisContext(`lastHtrack = mul3(lastHtrack, mul3(reg.H, mul3([1, 0, ${CORR[1]}, 0, 1, 0, 0, 0, 1], inv3(reg.H))));`);
    const states = {}; for (const k of Object.keys(plain.zones)) states[k] = null;
    const t0 = performance.now(); const res = await send({ type: "frame", bmp: bmpOf(fr), Hgyro: null, states }); ms += performance.now() - t0; n++;
    if (res && res.T) for (const k in res.T) TT[k] = (TT[k] || 0) + res.T[k];
    // o que aparece na tela: a última pose recebida (quadro perdido/descartado = grade parada enquanto a câmera anda)
    const ok = res && res.ok && !res.rejected && res.Hg;      // v1.12 e antes: quadro "rejeitado" não trazia pose
    if (!ok && !(res && res.Hg)) lost++;
    const shown = (res && res.Hg) || shownHg; shownHg = shown;
    if (res && res.held) held++; if (res && res.rejected) rej++;
    const e = errMM(shown, Gt), m = Math.max(...e.map((v) => Math.hypot(...v)));
    E.push(m); if (lastE) J.push(Math.max(...e.map((v, j) => Math.hypot(v[0] - lastE[j][0], v[1] - lastE[j][1])))); lastE = e;
    frames.push({ i, m: +m.toFixed(1), held: !!(res && res.held), flow: !!(res && res.flow), rej: !!(res && res.rejected), mov: +Math.hypot(...[0, 1].map((j) => applyH(Gt, 3, 0.5)[j] - applyH(prevGt0, 3, 0.5)[j])).toFixed(0), inl: res && res.inliers, zn: res && res.zn != null ? +res.zn.toFixed(2) : null }); prevGt0 = Gt;
  }
  const avg = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length), p95 = (a) => [...a].sort((x, y) => x - y)[Math.floor(0.95 * (a.length - 1))] || 0;
  const q = Math.floor(E.length / 5);
  const T0 = SALTO ? SALTO[0] : OCL ? OCL[0] + OCL[1] : CORR ? CORR[0] : null; let rec = null, worst = 0, after = 0;
  if (T0 != null) { const i0 = Math.round(T0 * FPS); for (let i = i0; i < E.length; i++) { worst = Math.max(worst, E[i]); if (rec == null && E[i] < 15) rec = i - i0; } after = avg(E.slice(Math.min(E.length - 1, i0 + 8 * FPS))); }
  const res = { versao: path.basename(DIR), passo_mm: [pX.toFixed(1), pY.toFixed(1)], cadastro_mm: +regErr.toFixed(1), erro_medio_mm: +avg(E).toFixed(1), erro_p95_mm: +p95(E).toFixed(1), erro_max_mm: +Math.max(...E).toFixed(1),
    tremor_medio_mm: +avg(J).toFixed(2), tremor_p95_mm: +p95(J).toFixed(2), deriva_mm: +(avg(E.slice(-q)) - avg(E.slice(0, q))).toFixed(1), perdidos: lost, parados: held, casas_ignoradas: rej, quadros: n, ms_quadro: +(ms / n).toFixed(0), ...(T0 != null ? { quadros_ate_recuperar: rec, erro_max_apos_evento_mm: +worst.toFixed(0), erro_medio_8s_depois_mm: +after.toFixed(1) } : {}) };
  res.T_medio_ms = Object.fromEntries(Object.entries(TT).map(([k, v]) => [k, +(v / n).toFixed(1)]));
  console.log(JSON.stringify(res));
  if (opt("--quadros")) fs.writeFileSync(opt("--quadros"), JSON.stringify(frames));
  process.exit(0);
})();
