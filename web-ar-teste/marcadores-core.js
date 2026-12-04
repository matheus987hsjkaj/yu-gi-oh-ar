/* Núcleo do rastreio por marcadores ArUco (prova de conceito). Funções puras + chamadas à OpenCV.js (cv global).
 * Usado pelo worker (marcadores-worker.js) e pelos testes em Node (tools/markers/sim_markers.js).
 *
 * Coordenadas do plano da mesa: milímetros, z = 0 na mesa. Origem = canto superior esquerdo do marcador de MENOR id
 * visto no início do aprendizado; X para a direita e Y para baixo desse marcador (ordem de cantos da ArUco: TL, TR,
 * BR, BL). Z = X × Y aponta para DENTRO da mesa; "para cima" é Z negativo.
 * Câmera: pinhole sem distorção, cam = { f, cx, cy } em pixels da imagem processada (f = (W/2)/tan(HFOV/2)).
 * Pose = { R (3×3 em linhas), t (mm) }: ponto da câmera = R·X + t. H (9 números, linha a linha) = K·[r1 r2 t]:
 * plano (mm) -> pixel.
 */
"use strict";
var MarkerCore = (function () {
  const DICT = "DICT_4X4_50";
  const LEARN_MIN = 8;            // observações para um marcador passar a contar na pose
  const LEARN_RMS_MAX = 2.0;      // px: só guarda quadros em que a pose dos conhecidos está boa
  const OBS_MAX = 160;            // quadros guardados para o refinamento do layout
  const OUTLIER_PX = 3.0;         // marcador com erro de reprojeção acima disso sai da pose (se houver outros)

  /** opts.win = [min, max, passo] da janela do limiar adaptativo (padrão OpenCV 3, 23, 10 = 3 escalas). */
  function makeDetector(cv, opts = {}) {
    const p = new cv.aruco_DetectorParameters();
    p.cornerRefinementMethod = cv.CORNER_REFINE_SUBPIX;
    if (opts.win) { p.adaptiveThreshWinSizeMin = opts.win[0]; p.adaptiveThreshWinSizeMax = opts.win[1]; p.adaptiveThreshWinSizeStep = opts.win[2]; }
    return new cv.aruco_ArucoDetector(cv.getPredefinedDictionary(cv[DICT]), p, new cv.aruco_RefineParameters(10, 3, true));
  }
  /** Marcadores no quadro (cinza, cv.Mat CV_8UC1): [{ id, c: [[x,y] TL, TR, BR, BL] }]. */
  function detect(cv, det, gray) {
    const corners = new cv.MatVector(), ids = new cv.Mat(), rej = new cv.MatVector(), out = [];
    try {
      det.detectMarkers(gray, corners, ids, rej);
      for (let i = 0; i < corners.size(); i++) {
        const d = corners.get(i).data32F;
        out.push({ id: ids.data32S[i], c: [[d[0], d[1]], [d[2], d[3]], [d[4], d[5]], [d[6], d[7]]] });
      }
    } finally { corners.delete(); ids.delete(); rej.delete(); }
    return out;
  }

  // ------------------------------------------------------------ matemática pura
  const apH = (H, p) => { const w = H[6] * p[0] + H[7] * p[1] + H[8]; return [(H[0] * p[0] + H[1] * p[1] + H[2]) / w, (H[3] * p[0] + H[4] * p[1] + H[5]) / w]; };
  function inv3(m) {
    const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
    return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
  }
  const square = (s, x = 0, y = 0) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
  function rodrigues(r) {
    const th = Math.hypot(r[0], r[1], r[2]); if (th < 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const [x, y, z] = r.map((v) => v / th), c = Math.cos(th), s = Math.sin(th), C = 1 - c;
    return [[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]];
  }
  /** Ponto 3D do plano (mm; z < 0 = acima da mesa) -> pixel, ou null se atrás da câmera. */
  function project(pose, cam, X) {
    const { R, t } = pose, x = R[0][0] * X[0] + R[0][1] * X[1] + R[0][2] * X[2] + t[0];
    const y = R[1][0] * X[0] + R[1][1] * X[1] + R[1][2] * X[2] + t[1], z = R[2][0] * X[0] + R[2][1] * X[1] + R[2][2] * X[2] + t[2];
    return z > 1 ? [cam.cx + (cam.f * x) / z, cam.cy + (cam.f * y) / z] : null;
  }
  function Hof(pose, cam) {
    const { R, t } = pose, K = [cam.f, 0, cam.cx, 0, cam.f, cam.cy, 0, 0, 1], M = [R[0][0], R[0][1], t[0], R[1][0], R[1][1], t[1], R[2][0], R[2][1], t[2]];
    const H = new Array(9).fill(0);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) H[i * 3 + j] += K[i * 3 + k] * M[k * 3 + j];
    return H.map((v) => v / H[8]);
  }
  /** Quadrado de lado s mais próximo (rígido: centro + giro) de 4 pontos na ordem TL, TR, BR, BL. */
  function fitSquare(p, s) {
    const c = [0, 1].map((k) => (p[0][k] + p[1][k] + p[2][k] + p[3][k]) / 4), q = square(s, -s / 2, -s / 2);
    let sc = 0, ss = 0;
    for (let k = 0; k < 4; k++) { const u = [p[k][0] - c[0], p[k][1] - c[1]]; sc += q[k][0] * u[0] + q[k][1] * u[1]; ss += q[k][0] * u[1] - q[k][1] * u[0]; }
    const th = Math.atan2(ss, sc), co = Math.cos(th), si = Math.sin(th);
    return q.map(([x, y]) => [c[0] + co * x - si * y, c[1] + si * x + co * y]);
  }

  // ------------------------------------------------------------ pose 6DoF (solvePnP, plano: IPPE)
  function pnp(cv, obj, img, cam) {
    if (obj.length < 4) return null;
    const o = cv.matFromArray(obj.length, 1, cv.CV_64FC3, obj.flatMap((p) => [p[0], p[1], 0]));
    const im = cv.matFromArray(img.length, 1, cv.CV_64FC2, img.flat());
    const K = cv.matFromArray(3, 3, cv.CV_64F, [cam.f, 0, cam.cx, 0, cam.f, cam.cy, 0, 0, 1]), D = cv.Mat.zeros(4, 1, cv.CV_64F);
    const rv = new cv.Mat(), tv = new cv.Mat();
    try {
      if (!cv.solvePnP(o, im, K, D, rv, tv, false, cv.SOLVEPNP_IPPE)) return null;
      const r = Array.from(rv.data64F), t = Array.from(tv.data64F);
      if (![...r, ...t].every(Number.isFinite) || t[2] <= 0) return null;
      const pose = { R: rodrigues(r), t };
      return pose;
    } catch (e) { return null; } finally { o.delete(); im.delete(); K.delete(); D.delete(); rv.delete(); tv.delete(); }
  }
  function reproj(pose, cam, obj, img) {
    let se = 0; for (let i = 0; i < obj.length; i++) { const p = project(pose, cam, [obj[i][0], obj[i][1], 0]); if (!p) return Infinity; se += (p[0] - img[i][0]) ** 2 + (p[1] - img[i][1]) ** 2; }
    return Math.sqrt(se / obj.length);
  }

  // ------------------------------------------------------------ layout (onde cada marcador está na mesa)
  function newLayout(sizeMM) { return { size: sizeMM, origin: null, m: {}, obs: [] }; }
  const usable = (L, id) => { const e = L.m[id]; return !!e && (e.fixed || e.n >= LEARN_MIN); };
  const planeCorners = (L, id) => L.m[id].c;

  /** Pose do quadro pelos marcadores já conhecidos; tira o pior marcador enquanto o erro passar de OUTLIER_PX. */
  function track(cv, L, dets, cam) {
    let use = dets.filter((d) => usable(L, d.id));
    while (use.length) {
      const obj = use.flatMap((d) => planeCorners(L, d.id)), img = use.flatMap((d) => d.c);
      const pose = pnp(cv, obj, img, cam); if (!pose) return null;
      const per = use.map((d) => reproj(pose, cam, planeCorners(L, d.id), d.c)), worst = per.indexOf(Math.max(...per));
      if (per[worst] <= OUTLIER_PX || use.length === 1) {
        const rms = reproj(pose, cam, obj, img);
        return rms <= OUTLIER_PX * 2 ? { pose, H: Hof(pose, cam), rms, used: use.map((d) => d.id) } : null;
      }
      use = use.filter((_, i) => i !== worst);
    }
    return null;
  }
  /** Aprendizado: posição inicial dos marcadores novos pela pose dos conhecidos + guarda o quadro para o refinamento. */
  function learn(cv, L, dets, cam) {
    if (!dets.length) return null;
    if (L.origin == null) { const o = dets.reduce((a, b) => (b.id < a.id ? b : a)); L.origin = o.id; L.m[o.id] = { fixed: true, c: square(L.size), n: Infinity }; }
    const tr = track(cv, L, dets, cam);
    if (!tr || tr.rms > LEARN_RMS_MAX) return tr;
    let added = false;
    for (const d of dets) {
      if (L.m[d.id] && L.m[d.id].c) continue;
      const Hi = inv3(tr.H); L.m[d.id] = { n: 0, c: fitSquare(d.c.map((p) => apH(Hi, p)), L.size) }; added = true;
    }
    if (dets.length >= 2) { L.obs.push(dets.map((d) => ({ id: d.id, c: d.c }))); if (L.obs.length > OBS_MAX) L.obs.splice(1, 1); }
    for (const d of dets) if (!L.m[d.id].fixed) L.m[d.id].n = L.obs.filter((o) => o.some((x) => x.id === d.id)).length;
    if (added) refine(cv, L, cam, 2);                          // posição inicial razoável para o marcador novo
    if (L.obs.length % 15 === 0) bundle(cv, L, cam, 8);
    return tr;
  }
  /** Refinamento conjunto: alterna (a) pose de cada quadro guardado com o layout atual e (b) cada marcador = média das
   *  suas retroprojeções (já como quadrado do tamanho impresso). A origem fica fixa. */
  function refine(cv, L, cam, iters) {
    for (let it = 0; it < iters; it++) {
      const acc = {};
      for (const o of L.obs) {
        const known = o.filter((d) => L.m[d.id] && L.m[d.id].c);
        if (known.length < 2) continue;
        const obj = known.flatMap((d) => L.m[d.id].c), img = known.flatMap((d) => d.c);
        const pose = pnp(cv, obj, img, cam); if (!pose || reproj(pose, cam, obj, img) > 4 * LEARN_RMS_MAX) continue;
        const Hi = inv3(Hof(pose, cam));
        for (const d of known) { if (L.m[d.id].fixed) continue; (acc[d.id] = acc[d.id] || []).push(d.c.map((p) => apH(Hi, p))); }
      }
      for (const [id, list] of Object.entries(acc)) {
        const mean = [0, 1, 2, 3].map((k) => [0, 1].map((j) => list.reduce((s, c) => s + c[k][j], 0) / list.length));
        L.m[id].c = fitSquare(mean, L.size);
      }
    }
  }
  // ------------------------------------------------------------ ajuste conjunto (Levenberg-Marquardt + Schur)
  // Variáveis: pose de cada quadro guardado (rodrigues 3 + t 3) e cada marcador não-origem (centro x, y e giro θ;
  // lado fixo = tamanho impresso). Resíduo: canto projetado − canto detectado (px). As poses se eliminam por quadro
  // (complemento de Schur), sobra um sistema 3·M × 3·M nos marcadores.
  function solveDense(A, b) {                       // Gauss-Jordan com pivô parcial; A n×n (array de arrays), b n
    const n = b.length, M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null; [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const k = M[r][c] / M[c][c]; if (k) for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j]; }
    }
    return M.map((r, i) => r[n] / r[i]);
  }
  function invDense(A) { const n = A.length, cols = []; for (let j = 0; j < n; j++) { const e = new Array(n).fill(0); e[j] = 1; const x = solveDense(A, e); if (!x) return null; cols.push(x); } return A.map((_, i) => cols.map((c) => c[i])); }
  const toRvec = (R) => {                            // matriz -> vetor de Rodrigues
    const c = Math.max(-1, Math.min(1, (R[0][0] + R[1][1] + R[2][2] - 1) / 2)), th = Math.acos(c);
    if (th < 1e-9) return [0, 0, 0];
    const k = th / (2 * Math.sin(th)); return [(R[2][1] - R[1][2]) * k, (R[0][2] - R[2][0]) * k, (R[1][0] - R[0][1]) * k];
  };
  const markerCorners = (S, m) => { const co = Math.cos(m[2]), si = Math.sin(m[2]); return square(S, -S / 2, -S / 2).map(([x, y]) => [m[0] + co * x - si * y, m[1] + si * x + co * y]); };
  const markerParams = (c) => [(c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4, (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4, Math.atan2(c[1][1] - c[0][1] + c[2][1] - c[3][1], c[1][0] - c[0][0] + c[2][0] - c[3][0])];

  function bundle(cv, L, cam, iters = 15) {
    const ids = Object.keys(L.m).filter((id) => L.m[id].c && !L.m[id].fixed), col = Object.fromEntries(ids.map((id, i) => [id, i]));
    const mp = ids.map((id) => markerParams(L.m[id].c));
    const fr = [];                                    // { obs: [{id, c}], p: [rx ry rz tx ty tz] }
    for (const o of L.obs) {
      const known = o.filter((d) => L.m[d.id] && L.m[d.id].c); if (known.length < 2) continue;
      const obj = known.flatMap((d) => L.m[d.id].c), img = known.flatMap((d) => d.c), pose = pnp(cv, obj, img, cam);
      if (pose && reproj(pose, cam, obj, img) < 25) fr.push({ obs: known, p: [...toRvec(pose.R), ...pose.t] });
    }
    if (!fr.length || !ids.length) return null;
    const S = L.size, M = ids.length;
    const cornersOf = (id, mpar) => (L.m[id].fixed ? L.m[id].c : markerCorners(S, mpar[col[id]]));
    const resid = (p, c, d) => { const pose = { R: rodrigues(p.slice(0, 3)), t: p.slice(3) }, r = []; for (let k = 0; k < 4; k++) { const q = project(pose, cam, [c[k][0], c[k][1], 0]) || [1e6, 1e6]; r.push(q[0] - d.c[k][0], q[1] - d.c[k][1]); } return r; };
    const cost = (frs, mpar) => { let s = 0; for (const f of frs) for (const d of f.obs) for (const v of resid(f.p, cornersOf(d.id, mpar), d)) s += v * v; return s; };
    let lam = 1e-3, E = cost(fr, mp), E0 = E;
    const EPSF = [1e-6, 1e-6, 1e-6, 1e-3, 1e-3, 1e-3], EPSM = [1e-3, 1e-3, 1e-6];
    for (let it = 0; it < iters; it++) {
      const Cm = Array.from({ length: 3 * M }, () => new Array(3 * M).fill(0)), gm = new Array(3 * M).fill(0), per = [];
      for (const f of fr) {
        const A = Array.from({ length: 6 }, () => new Array(6).fill(0)), gf = new Array(6).fill(0), B = {};   // B[id] = 6×3
        for (const d of f.obs) {
          const c0 = cornersOf(d.id, mp), r0 = resid(f.p, c0, d);
          const Jf = EPSF.map((e, j) => { const p = f.p.slice(); p[j] += e; return resid(p, c0, d).map((v, i) => (v - r0[i]) / e); });
          const fixed = !!L.m[d.id].fixed;
          const Jm = fixed ? null : EPSM.map((e, j) => { const m = mp.slice(); m[col[d.id]] = mp[col[d.id]].slice(); m[col[d.id]][j] += e; return resid(f.p, cornersOf(d.id, m), d).map((v, i) => (v - r0[i]) / e); });
          for (let a = 0; a < 6; a++) { for (let b = 0; b < 6; b++) for (let i = 0; i < 8; i++) A[a][b] += Jf[a][i] * Jf[b][i]; for (let i = 0; i < 8; i++) gf[a] += Jf[a][i] * r0[i]; }
          if (fixed) continue;
          const o = 3 * col[d.id], Bb = (B[d.id] = B[d.id] || Array.from({ length: 6 }, () => [0, 0, 0]));
          for (let a = 0; a < 6; a++) for (let b = 0; b < 3; b++) for (let i = 0; i < 8; i++) Bb[a][b] += Jf[a][i] * Jm[b][i];
          for (let a = 0; a < 3; a++) { for (let b = 0; b < 3; b++) for (let i = 0; i < 8; i++) Cm[o + a][o + b] += Jm[a][i] * Jm[b][i]; for (let i = 0; i < 8; i++) gm[o + a] += Jm[a][i] * r0[i]; }
        }
        per.push({ A, gf, B });
      }
      // Schur: (C − Σ Bᵀ A⁻¹ B) δm = −(gm − Σ Bᵀ A⁻¹ gf)
      const Sm = Cm.map((r, i) => r.map((v, j) => v + (i === j ? lam * (v + 1e-9) : 0))), rhs = gm.map((v) => -v), keep = [];
      for (const q of per) {
        const Ad = q.A.map((r, i) => r.map((v, j) => v + (i === j ? lam * (v + 1e-9) : 0))), Ai = invDense(Ad); keep.push(Ai); if (!Ai) continue;
        const ks = Object.keys(q.B);
        const AiB = Object.fromEntries(ks.map((id) => [id, Ai.map((r) => [0, 1, 2].map((b) => r.reduce((s, v, k) => s + v * q.B[id][k][b], 0)))]));
        const Aig = Ai.map((r) => r.reduce((s, v, k) => s + v * q.gf[k], 0));
        for (const i1 of ks) for (const i2 of ks) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
          let s = 0; for (let k = 0; k < 6; k++) s += q.B[i1][k][a] * AiB[i2][k][b]; Sm[3 * col[i1] + a][3 * col[i2] + b] -= s;
        }
        for (const id of ks) for (let a = 0; a < 3; a++) { let s = 0; for (let k = 0; k < 6; k++) s += q.B[id][k][a] * Aig[k]; rhs[3 * col[id] + a] += s; }
      }
      const dm = solveDense(Sm, rhs); if (!dm) { lam *= 10; continue; }
      const mp2 = mp.map((m, i) => [m[0] + dm[3 * i], m[1] + dm[3 * i + 1], m[2] + dm[3 * i + 2]]);
      const fr2 = fr.map((f, n) => {
        const q = per[n], Ai = keep[n]; if (!Ai) return f;
        const v = q.gf.map((g, a) => { let s = g; for (const id of Object.keys(q.B)) for (let b = 0; b < 3; b++) s += q.B[id][a][b] * dm[3 * col[id] + b]; return s; });
        return { obs: f.obs, p: f.p.map((x, j) => x - Ai[j].reduce((s, w, k) => s + w * v[k], 0)) };
      });
      const E2 = cost(fr2, mp2);
      if (E2 < E) { E = E2; for (let i = 0; i < M; i++) mp[i] = mp2[i]; for (let n = 0; n < fr.length; n++) fr[n] = fr2[n]; lam = Math.max(1e-7, lam / 5); if (Math.abs(E2 - E) < 1e-9 * E) break; }
      else lam *= 10;
    }
    for (const id of ids) L.m[id].c = markerCorners(S, mp[col[id]]);
    const nres = fr.reduce((s, f) => s + f.obs.length * 4, 0);
    return { frames: fr.length, rms0: Math.sqrt(E0 / nres), rms: Math.sqrt(E / nres) };
  }

  function layoutSummary(L) {
    return Object.keys(L.m).map(Number).sort((a, b) => a - b).map((id) => ({ id, n: L.m[id].fixed ? "origem" : L.m[id].n, ok: usable(L, id) }));
  }
  /** Retângulo (mm) que cobre os marcadores usáveis. */
  function layoutBox(L) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of Object.keys(L.m)) if (usable(L, id)) for (const p of planeCorners(L, id)) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    return Number.isFinite(x0) ? [x0, y0, x1, y1] : null;
  }
  /** Layout em JSON simples (para guardar) e de volta. */
  const saveLayout = (L) => ({ size: L.size, origin: L.origin, m: Object.fromEntries(Object.entries(L.m).filter(([id]) => usable(L, id)).map(([id, e]) => [id, e.c])) });
  function loadLayout(j) {
    const L = newLayout(j.size); L.origin = j.origin;
    for (const [id, c] of Object.entries(j.m)) L.m[id] = { fixed: true, c, n: Infinity };
    return L;
  }

  return { DICT, LEARN_MIN, bundle, makeDetector, detect, apH, inv3, square, rodrigues, project, Hof, fitSquare, pnp, reproj, newLayout, usable, planeCorners, track, learn, refine, layoutSummary, layoutBox, saveLayout, loadLayout };
})();
if (typeof module !== "undefined") module.exports = MarkerCore;
