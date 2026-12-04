/* Giroscópio: orientação do celular -> giro da câmera entre dois instantes -> homografia de rotação (K·R·K⁻¹).
 * Serve para a grade e os monstros acompanharem o celular a cada quadro da tela, entre uma leitura da câmera e outra.
 * Convenção da orientação: a mesma do DeviceOrientationControls do three.js (câmera olhando para fora da traseira,
 * eixos da TELA: x direita, y cima, z para quem olha), já corrigida pela rotação da tela (retrato/paisagem).
 * Tempos: performance.now() (mesma base do requestVideoFrameCallback).
 */
"use strict";
const Gyro = (() => {
  const D = Math.PI / 180, hist = [];
  let listening = false, enabled = false;   // liga depois de calibrar no aparelho
  const qMul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const qConj = (q) => [-q[0], -q[1], -q[2], q[3]];
  const qAxis = (ax, ang) => { const s = Math.sin(ang / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]; };
  /** Orientação da câmera (quaternion [x,y,z,w]) a partir de alpha/beta/gamma (graus) e do ângulo da tela. */
  function cameraQuat(alpha, beta, gamma, screenDeg) {
    const x = beta * D, y = alpha * D, z = -gamma * D;          // Euler YXZ
    const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2), s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
    let q = [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3];
    q = qMul(q, qAxis([1, 0, 0], -Math.PI / 2));               // câmera olha para fora da traseira
    return qMul(q, qAxis([0, 0, 1], -screenDeg * D));          // rotação da tela
  }
  function slerp(a, b, t) {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    if (d < 0) { b = b.map((v) => -v); d = -d; }
    if (d > 0.9995) { const r = a.map((v, i) => v + t * (b[i] - v)); const n = Math.hypot(...r); return r.map((v) => v / n); }
    const th = Math.acos(d), s = Math.sin(th), wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
    return a.map((v, i) => wa * v + wb * b[i]);
  }
  /** Orientação no instante t (interpolada; fora do histórico, a ponta mais próxima). null sem dados. */
  function qAt(t) {
    if (!hist.length) return null;
    if (t <= hist[0].t) return hist[0].q;
    const n = hist.length; if (t >= hist[n - 1].t) return hist[n - 1].q;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (hist[m].t <= t) lo = m; else hi = m; }
    return slerp(hist[lo].q, hist[hi].q, (t - hist[lo].t) / (hist[hi].t - hist[lo].t));
  }
  function qToM(q) {
    const [x, y, z, w] = q;
    return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
      2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
      2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
  }
  /** Homografia (3×3 em linhas) que leva um pixel da imagem no instante da orientação q0 para o instante de q1
   *  (só giro; para a mesa a 30–60 cm e giros de mão o deslocamento é pequeno e a câmera corrige). */
  // v: variante calibrada no aparelho (sinais dos eixos e/ou giro invertido), ver calibrate()
  function rotH(q0, q1, W, H, hfovDeg, v) {
    let M = qToM(qMul(qConj(q1), q0));
    if (v && v.inv) M = [M[0], M[3], M[6], M[1], M[4], M[7], M[2], M[5], M[8]];
    if (v && v.rz) {                                        // tela girada em relação ao que o navegador informou
      const a = (v.rz * Math.PI) / 180, c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a)), Rz = [c, -s, 0, s, c, 0, 0, 0, 1], Rt = [c, s, 0, -s, c, 0, 0, 0, 1];
      const mm = (x, y) => { const r = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += x[i * 3 + k] * y[k * 3 + j]; return r; };
      M = mm(Rz, mm(M, Rt));
    }
    const sg = (v && v.S) || [1, 1, 1], c = [1, -1, -1];      // eixos three.js -> OpenCV (y para baixo, z para a frente)
    const R = M.map((x, i) => x * c[Math.floor(i / 3)] * c[i % 3] * sg[Math.floor(i / 3)] * sg[i % 3]);
    const f = (W / 2) / Math.tan((hfovDeg * D) / 2), cx = W / 2, cy = H / 2;
    const K = [f, 0, cx, 0, f, cy, 0, 0, 1], Ki = [1 / f, 0, -cx / f, 0, 1 / f, -cy / f, 0, 0, 1];
    const m3 = (a, b) => { const r = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]; return r; };
    return m3(K, m3(R, Ki));
  }
  /** Homografia de giro entre dois instantes (identidade sem giroscópio ou desligado). */
  function between(t0, t1, W, H, hfovDeg) {
    const a = enabled && qAt(t0 + cur.off), b = enabled && qAt(t1 + cur.off);
    return a && b ? rotH(a, b, W, H, hfovDeg, cur) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  }
  // Calibração no próprio aparelho: atraso do sensor em relação ao vídeo e sinais dos eixos variam entre celulares.
  // Cada leitura da câmera com movimento testa 56 variantes; usa a que mais acerta, se acertar bem mais que "parado".
  const CANDS = [];
  // Poco no app (WebView): dados chegam, mas o melhor das 56 variantes antigas errava 163–189% do "parado" -> faltavam
  // atrasos maiores (o quadro mostrado é bem posterior à captura) e tela girada (paisagem informada diferente).
  for (const off of [-240, -180, -120, -60, -30, 0, 30, 60, 120]) for (const S of [[1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, -1, -1]]) for (const inv of [false, true]) for (const rz of [0, 90, -90, 180]) CANDS.push({ off, S, inv, rz });
  let cur = CANDS.find((c) => c.off === 0 && !c.inv && !c.rz && c.S[0] === 1 && c.S[1] === 1), samples = [], ratio = null;
  function calibrate(t0, t1, Hprev, Hmeas, pts, W, H, hfovDeg) {
    if (!hist.length) return;
    const ap = (M, p) => { const w = M[6] * p[0] + M[7] * p[1] + M[8]; return [(M[0] * p[0] + M[1] * p[1] + M[2]) / w, (M[3] * p[0] + M[4] * p[1] + M[5]) / w]; };
    const m3 = (a, b) => { const r = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]; return r; };
    const target = pts.map((p) => ap(Hmeas, p));
    const err = (M) => Math.max(...pts.map((p, i) => { const a = ap(M, p); return Math.hypot(a[0] - target[i][0], a[1] - target[i][1]); }));
    const still = err(Hprev);
    if (!(still >= 6)) return;                                   // sem movimento: nada a aprender
    const e = CANDS.map((c) => { const a = qAt(t0 + c.off), b = qAt(t1 + c.off); return a && b ? err(m3(rotH(a, b, W, H, hfovDeg, c), Hprev)) : still; });
    samples.push({ still, e }); if (samples.length > 40) samples.shift();
    if (samples.length < 10) return;
    const sum = (f) => samples.reduce((a, s) => a + f(s), 0);
    const st = sum((s) => s.still), best = CANDS.map((c, i) => sum((s) => s.e[i])).reduce((bi, v, i, arr) => (v < arr[bi] ? i : bi), 0);
    ratio = sum((s) => s.e[best]) / st;
    cur = CANDS[best]; enabled = ratio < 0.75;
  }
  function check() { /* substituída por calibrate() */ }
  function screenDeg() { return (screen.orientation && screen.orientation.angle) || window.orientation || 0; }
  const stats = { rel: 0, abs: 0, nulos: 0, gen: 0 }; let src = null, rec = null;
  function start() {
    if (listening || typeof window === "undefined" || typeof DeviceOrientationEvent === "undefined") return;
    listening = true;
    // alguns aparelhos/navegadores mandam alpha nulo no "deviceorientation" e só preenchem o "absolute": ouve os dois
    // e usa o 1º que vier com dados (sem misturar: as bases de alpha são diferentes)
    const on = (kind) => (e) => {
      stats[kind]++;
      if (rec) rec.push([Math.round(performance.now()), kind, e.alpha, e.beta, e.gamma, screenDeg()]);
      if (e.alpha == null || e.beta == null || e.gamma == null) { stats.nulos++; return; }
      if (!src) src = kind; else if (src !== kind) return;
      // relógio da página (mesma base do vídeo); o timeStamp do evento nem sempre está nessa base
      const t = performance.now();
      hist.push({ t, q: cameraQuat(e.alpha, e.beta, e.gamma, screenDeg()) });
      while (hist.length > 2 && t - hist[0].t > 3000) hist.shift();
    };
    window.addEventListener("deviceorientation", on("rel"));
    window.addEventListener("deviceorientationabsolute", on("abs"));
    setTimeout(startGeneric, 1500);                               // sem dados dos eventos: tenta a Generic Sensor API
  }
  // Plano B: Generic Sensor API (RelativeOrientationSensor). Alguns navegadores/ajustes só entregam "vazio" nos eventos
  // deviceorientation mas liberam esta via (outra permissão). O quaternion (device -> terra, Euler ZXY) é o mesmo da
  // deviceorientation (conferido no Chrome com sensor emulado: alpha 30, beta 60, gamma 10 = mesmo quaternion):
  // convertido de volta para alpha/beta/gamma e entregue ao mesmo caminho.
  function eulerFromQuat(q) {
    const [x, y, z, w] = q;
    const r01 = 2 * (x * y - z * w), r11 = 1 - 2 * (x * x + z * z), r21 = 2 * (y * z + x * w), r20 = 2 * (x * z - y * w), r22 = 1 - 2 * (x * x + y * y);
    let a = Math.atan2(-r01, r11) / D; if (a < 0) a += 360;
    return [a, Math.asin(Math.max(-1, Math.min(1, r21))) / D, Math.atan2(-r20, r22) / D];
  }
  let generic = null;
  function startGeneric() {
    if (generic || hist.length) return;
    const C = typeof RelativeOrientationSensor !== "undefined" ? RelativeOrientationSensor : typeof AbsoluteOrientationSensor !== "undefined" ? AbsoluteOrientationSensor : null;
    if (!C) { generic = "indisponível"; return; }
    try {
      const sn = new C({ frequency: 60, referenceFrame: "device" });
      generic = "iniciando";
      sn.onreading = () => {
        if (!sn.quaternion) return;
        generic = "ok"; if (!src) src = "generic";
        const [a, b, g] = eulerFromQuat(Array.from(sn.quaternion)), t = performance.now();
        stats.gen++;
        if (rec) rec.push([Math.round(t), "gen", a, b, g, screenDeg()]);
        hist.push({ t, q: cameraQuat(a, b, g, screenDeg()) });
        while (hist.length > 2 && t - hist[0].t > 3000) hist.shift();
      };
      sn.onerror = (e) => { generic = "erro " + (e.error && e.error.name) + (e.error && e.error.message ? ": " + e.error.message : ""); };
      sn.start();
    } catch (e) { generic = "erro " + e.name + ": " + e.message; }
  }
  // Conferência automática: a previsão do giroscópio tem que chegar mais perto da posição medida pela câmera do
  // que "não mexer". Se, com movimento de verdade, ela errar mais na maioria das vezes, o giroscópio é desligado
  // (sensor com eixos trocados neste aparelho, por exemplo).

  // motivo para o status: sem dados do sensor (navegador bloqueou) ou desligado pela conferência
  function why() { return !hist.length ? (stats.rel + stats.abs ? `sensor manda vazio (${stats.rel + stats.abs} eventos, ${stats.nulos} vazios)` : "nenhum evento do sensor") + (generic ? ` · Sensor API: ${generic}` : "") : !enabled ? `calibrando (${samples.length}/10 leituras com movimento${ratio != null ? `, erro ${Math.round(ratio * 100)}% do parado` : ""})` : ""; }
  return { start, why, startGeneric, eulerFromQuat, generic: () => generic, calibrate, record: (on) => { const r = rec; rec = on ? [] : null; return r; }, variant: () => ({ ...cur, ratio }), stats, source: () => src, qAt, rotH, between, cameraQuat, check, active: () => enabled && hist.length > 1, _hist: hist, _setEnabled: (v) => { enabled = v; } };
})();
if (typeof module !== "undefined") module.exports = Gyro;
