/* Modo AR com campo fixo no mundo (WebXR + ARCore, Chrome no Android).
 *
 * O ARCore dá a pose da câmera no espaço; o campo é achado UMA vez ("Fixar campo") e fica preso numa âncora.
 * A cada leitura, a grade do campo é projetada na imagem da câmera pela pose (não precisa ver o campo inteiro):
 * a mesma visão de cartas do modo normal (mat.js) roda em cima dessa projeção.
 *  - Cadastro: a mesa (hit-test) vira uma vista de cima em escala real (1,25 mm/px) e o registerNearHalf acha as casas.
 *  - Tabuleiro: origem no centro da sua metade (coluna 3, entre as fileiras), x para a sua direita, z para você.
 *  - Modo óculos: tela dividida (olho esquerdo/direito) com a câmera e os monstros, para caixas de celular.
 * mat.js e OpenCV.js são scripts globais; este arquivo é módulo.
 */
import * as AR3D from "./ar3d.js?v=1.15.3";
import { modelForPasscode } from "./modelos-config.js?v=1.15.3";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const LO_W = 800;                         // largura da imagem de processamento
const PROC_MS = 150;                      // intervalo entre leituras da câmera
const TOP_MM = 1.25, TOP_W = 800, TOP_H = 600;   // vista de cima do cadastro: 1 m × 0,75 m
const N_CONFIRM = 3, N_CONFIRM_MONSTER = 4, STILL_MAX = 14, MAX_SIMULTANEOUS = 4;
const ID_ART_MIN = 10, ID_MIN = 12;
const PENDULUM = new Set(["ST_1", "ST_5"]);
const summonZone = (k) => k.startsWith("MONSTER") || PENDULUM.has(k);
const FLIP = params.get("flip") === "1";  // diagnóstico: se a imagem da câmera vier de cabeça para baixo

let cvReady = false, cardIndex = null, cardTypes = {};
let session = null, refSpace = null, viewerSpace = null, hitSource = null, glBinding = null, gl = null;
let renderer = null, scene = null, THREE = null, reticle = null;
let lastHit = null;                       // ponto da mesa no centro da tela
let field = null;                         // campo fixado (ver fixField)
let anchor = null, boardMat = null;
let wantFix = false, wantPhoto = false, headset = false;
let lastProc = 0, busy = false;
const track = {}, idState = {};
let posTurn = 0, posLast = 0;

function setStatus(t, cls) { const s = $("status"); s.textContent = t; s.className = cls || ""; }

// ---------------------------------------------------------------- matemática (pura)
// matrizes 4×4 em colunas (WebXR/WebGL); 3×3 em linhas (mat.js)
function mul4(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; }
function mv4(m, v) { const o = [0, 0, 0, 0]; for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[r] += m[k * 4 + r] * v[k]; return o; }
const v3 = { add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len: (a) => Math.hypot(a[0], a[1], a[2]), norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] };
/** Homografia de um plano (ponto = O + a·ax + b·az) para pixels de uma imagem W×H alinhada à vista (PV = proj·view).
 *  Devolve { H (3×3 em linhas), w: [coef a, coef b, const] da profundidade homogênea (> 0 = na frente da câmera) }. */
function planeToPixel(PV, O, ax, az, W, Hh) {
  const c0 = mv4(PV, [...ax, 0]), c1 = mv4(PV, [...az, 0]), c2 = mv4(PV, [...O, 1]);
  const M = [c0[0], c1[0], c2[0], c0[1], c1[1], c2[1], c0[3], c1[3], c2[3]];
  const N = [W / 2, 0, W / 2, 0, -Hh / 2, Hh / 2, 0, 0, 1];
  return { H: mul3(N, M), w: [c0[3], c1[3], c2[3]] };
}
function boardAxes(m) { return { ex: [m[0], m[1], m[2]], ez: [m[8], m[9], m[10]], O: [m[12], m[13], m[14]] }; }
function homography4(src, dst) {
  const a = cv.matFromArray(4, 1, cv.CV_32FC2, src.flat()), b = cv.matFromArray(4, 1, cv.CV_32FC2, dst.flat());
  const m = cv.getPerspectiveTransform(a, b), h = Array.from(m.data64F); a.delete(); b.delete(); m.delete(); return h;
}

// ---------------------------------------------------------------- imagem da câmera (WebXR Raw Camera Access)
let blit = null;
function blitProgram() {
  if (blit) return blit;
  const vs = `#version 300 es
    in vec2 p; uniform vec4 uvr; uniform float flipY; out vec2 uv;
    void main() { float t = (p.y + 1.0) * 0.5; uv = vec2(mix(uvr.x, uvr.z, (p.x + 1.0) * 0.5), mix(uvr.y, uvr.w, flipY > 0.5 ? 1.0 - t : t)); gl_Position = vec4(p, 0.0, 1.0); }`;
  const fs = `#version 300 es
    precision mediump float; in vec2 uv; uniform sampler2D tex; out vec4 o; void main() { o = texture(tex, uv); }`;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(pr);
  const vao = gl.createVertexArray(), buf = gl.createBuffer();
  gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  blit = { pr, vao, uvr: gl.getUniformLocation(pr, "uvr"), flipY: gl.getUniformLocation(pr, "flipY"), tex: gl.getUniformLocation(pr, "tex"), fbos: {} };
  return blit;
}
function drawTex(tex, uvr, flipY) {
  const b = blitProgram();
  gl.useProgram(b.pr); gl.bindVertexArray(b.vao);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(b.tex, 0);
  gl.uniform4f(b.uvr, uvr[0], uvr[1], uvr[2], uvr[3]); gl.uniform1f(b.flipY, flipY ? 1 : 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.bindVertexArray(null);
}
/** Copia a imagem da câmera para um cv.Mat RGBA de largura w (linhas de cima para baixo). Só dentro do quadro XR. */
function readCamera(view, w) {
  const cam = view.camera; if (!cam || !glBinding) return null;
  const tex = glBinding.getCameraImage(cam); if (!tex) return null;
  const h = Math.round((cam.height * w) / cam.width), b = blitProgram(), key = w + "x" + h;
  let f = b.fbos[key];
  if (!f) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    f = b.fbos[key] = { fb, buf: new Uint8Array(w * h * 4) };
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, f.fb); gl.viewport(0, 0, w, h); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.SCISSOR_TEST);
  drawTex(tex, [0, 0, 1, 1], !FLIP);             // linha 0 lida = topo da imagem
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, f.buf);
  const m = new cv.Mat(h, w, cv.CV_8UC4); m.data.set(f.buf);
  return m;
}

// ---------------------------------------------------------------- fixar o campo
function fixField(frame, view, pose) {
  if (!lastHit) { setStatus("Ainda não achei a mesa: mexa o celular devagar até aparecer o anel no tapete.", "warn"); return; }
  const lo = readCamera(view, LO_W);
  if (!lo) { setStatus("Sem imagem da câmera (o Chrome precisa permitir o acesso à câmera no modo AR).", "bad"); return; }
  const PV = mul4(view.projectionMatrix, view.transform.inverse.matrix);
  // eixos da vista de cima: "para a frente" da câmera deitado na mesa vai para cima da imagem; você fica embaixo
  const cm = pose.transform.matrix, fwd = v3.norm([-cm[8], 0, -cm[10]]), right = v3.cross(fwd, [0, 1, 0]), toward = v3.mul(fwd, -1);
  const c = [lastHit[0], lastHit[1], lastHit[2]], s = TOP_MM / 1000;
  const ax = v3.mul(right, s), az = v3.mul(toward, s), O = v3.sub(v3.sub(c, v3.mul(ax, TOP_W / 2)), v3.mul(az, TOP_H / 2));
  const P = planeToPixel(PV, O, ax, az, lo.cols, lo.rows);
  const top = new cv.Mat(), Hm = cv.matFromArray(3, 3, cv.CV_64F, P.H);
  cv.warpPerspective(lo, top, Hm, new cv.Size(TOP_W, TOP_H), cv.INTER_LINEAR | cv.WARP_INVERSE_MAP, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 255));
  Hm.delete();
  for (let v = 0; v < TOP_H; v++) for (let u = 0; u < TOP_W; u++) if (P.w[0] * u + P.w[1] * v + P.w[2] <= 1e-4) top.data.fill(0, (v * TOP_W + u) * 4, (v * TOP_W + u) * 4 + 3);   // atrás da câmera
  let r;
  try { r = registerNearHalf(top); } catch (e) { r = { ok: false, error: e.message }; }
  if (wantPhoto) savePhoto(top, "vista-de-cima");
  top.delete();
  if (!r.ok) { lo.delete(); setStatus("Não achei o campo: " + (r.error || "") + ". Mire o centro da tela no meio da sua metade, com ela inteira e vazia.", "bad"); return; }
  // grade -> mundo
  const T2W = (p) => v3.add(O, v3.add(v3.mul(ax, p[0]), v3.mul(az, p[1])));
  const G2W = (k, rr) => T2W(applyH(r.H, k, rr));
  const Ob = G2W(3, 0.5), dx = v3.sub(G2W(4, 0.5), G2W(2, 0.5)), dz = v3.sub(G2W(3, 1), G2W(3, 0));
  const ex = v3.norm(dx); let ez = v3.norm(v3.sub(dz, v3.mul(ex, v3.dot(ex, dz)))); const ey = v3.cross(ez, ex);
  const pxM = v3.len(dx) / 2, pzM = v3.len(dz);
  if (!(pxM > 0.05 && pxM < 0.14 && pzM > 0.07 && pzM < 0.18)) { lo.delete(); setStatus(`Tamanho das casas estranho (${Math.round(pxM * 1000)} × ${Math.round(pzM * 1000)} mm). Tente de novo.`, "bad"); return; }
  const toLocal = (p) => { const d = v3.sub(p, Ob); return [v3.dot(d, ex), v3.dot(d, ez)]; };
  const gridPts = [[0, -0.5], [6, -0.5], [6, 1.5], [0, 1.5]];
  const Hgl = homography4(gridPts, gridPts.map(([k, rr]) => toLocal(G2W(k, rr))));
  const zones = {}, zoneXZ = {};
  for (const [key, z] of Object.entries(r.zones)) {
    zones[key] = { k: z.k, rr: z.rr, quad: z.quad.map((q) => toLocal(T2W(q))) };
    const cxz = applyH(Hgl, z.k, z.rr); zoneXZ[key] = { k: z.k, rr: z.rr, x: cxz[0], z: cxz[1] };
  }
  field = { Hgl, zones, pxM, pzM, empty: {}, lastPatch: {} };
  setPitchMM([pxM * 1000, pzM * 1000]);
  boardMat = new Float32Array([...ex, 0, ...ey, 0, ...ez, 0, ...Ob, 1]);
  AR3D.setGridXR(zoneXZ, pxM, pzM); AR3D.setBoardMatrix(boardMat);
  for (const k of Object.keys(zones)) { track[k] = { state: null, pend: null, n: 0, pos: null }; AR3D.remove(k, true); }
  // âncora: o ARCore corrige o deslocamento do mundo com o tempo
  anchor = null;
  if (frame.createAnchor) {
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...ex), new THREE.Vector3(...ey), new THREE.Vector3(...ez)));
    frame.createAnchor(new XRRigidTransform({ x: Ob[0], y: Ob[1], z: Ob[2] }, { x: q.x, y: q.y, z: q.z, w: q.w }), refSpace).then((a) => { anchor = a; }).catch(() => {});
  }
  // fotos de referência das casas vazias que estão inteiras na tela agora
  const Hg = gridToPixel(view, lo.cols, lo.rows);
  for (const k of Object.keys(zones)) { const q = zoneQuadPx(k, Hg, lo); if (q) field.empty[k] = zonePatch(lo, q); }
  lo.delete();
  reticle.visible = false;
  setStatus(`Campo fixado (casas de ${Math.round(pxM * 1000)} × ${Math.round(pzM * 1000)} mm). Pode andar em volta e chegar perto.`, "ok");
  $("btn-fix").textContent = "Fixar de novo";
}

// ---------------------------------------------------------------- grade -> imagem a cada leitura
function currentBoard() { return boardMat; }
function gridToPixel(view, W, Hh) {
  const PV = mul4(view.projectionMatrix, view.transform.inverse.matrix), b = boardAxes(currentBoard());
  const P = planeToPixel(PV, b.O, b.ex, b.ez, W, Hh);
  return { H: mul3(P.H, field.Hgl), Hlp: P.H, w: P.w };
}
/** Quadrilátero da zona na imagem, ou null se ela não está inteira na tela (ou atrás da câmera). */
function zoneQuadPx(k, G, img) {
  const q = field.zones[k].quad, m = 2, out = [];
  for (const [x, z] of q) {
    if (G.w[0] * x + G.w[1] * z + G.w[2] <= 1e-4) return null;
    const p = applyH(G.Hlp, x, z);
    if (!(p[0] > m && p[1] > m && p[0] < img.cols - m && p[1] < img.rows - m)) return null;
    out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------- leitura das zonas
function process(frame, view) {
  const lo = readCamera(view, LO_W); if (!lo) return;
  const G = gridToPixel(view, lo.cols, lo.rows);
  const obs = {}, patches = {};
  for (const k of Object.keys(field.zones)) {
    const q = zoneQuadPx(k, G, lo); if (!q) continue;          // fora da tela: mantém o que sabia
    const p = zonePatch(lo, q);
    if (!field.empty[k]) { field.empty[k] = p; continue; }     // primeira vez inteira na tela: vira a referência
    const o = readZone(p, field.empty[k]);
    obs[k] = o.occupied ? o.position : null; patches[k] = p;
  }
  const changing = Object.keys(obs).filter((k) => obs[k] !== track[k].state).length;
  if (changing > MAX_SIMULTANEOUS) { lo.delete(); return; }  // muitas de uma vez: pose ruim neste quadro
  for (const [k, key] of Object.entries(obs)) {
    const t = track[k], mot = patchMotion(patches[k], field.lastPatch[k]); field.lastPatch[k] = patches[k]; t.mot = mot;
    if (key === t.state) { t.pend = null; t.n = 0; continue; }
    if (mot >= STILL_MAX) { t.pend = null; t.n = 0; continue; }
    if (key === t.pend) t.n++; else { t.pend = key; t.n = 1; }
    if (t.n >= (summonZone(k) ? N_CONFIRM_MONSTER : N_CONFIRM)) { const old = t.state; t.state = key; t.pend = null; t.n = 0; onZoneChange(k, old, key, view, lo, G); }
  }
  checkPositions(lo, G);
  lo.delete();
}
function findCardAt(lo, G, k) {
  const z = field.zones[k]; let f = null;
  try { f = findCardNear(lo, G.H, z.k, z.rr); } catch (e) { console.error(e); }
  return f && Math.hypot((f.gk - z.k) * PITCH_MM[0], (f.gr - z.rr) * PITCH_MM[1]) <= 55 ? f : null;
}
function onZoneChange(k, old, now, view, lo, G) {
  if (!summonZone(k)) return;
  if (!old && now) identify(k, now, view, lo, G);
  else if (old && !now) { track[k].pos = null; AR3D.remove(k); }
  else if (old && now && !PENDULUM.has(k)) { const f = findCardAt(lo, G, k); const p = f ? (f.def ? "DEF" : "ATK") : now; track[k].pos = p; AR3D.setPosition(k, p); }
}
function identify(k, st, view, lo, G) {
  const found = findCardAt(lo, G, k);
  const pos = PENDULUM.has(k) ? "ATK" : found ? (found.def ? "DEF" : "ATK") : st;
  track[k].pos = pos; track[k].posPend = null; track[k].posN = 0;
  let r = null;
  if (cardIndex) {
    const hi = readCamera(view, Math.min(view.camera.width, 1920)), s = hi.cols / lo.cols;
    const goodArt = (x) => x && x.byArt && x.best.score >= ID_ART_MIN && x.second.score <= x.best.score / 3;
    const good = (x) => x && x.best && x.best.score >= ID_MIN && x.second.score <= x.best.score / 2;
    if (found) {
      for (const c of cardVariants(found)) {
        let x = null; try { x = identifyCardArt(cardIndex, hi, cardQuad(G.H, c, 1.0).map(([u, v]) => [u * s, v * s])); } catch (e) { console.error(e); }
        if (x && (!r || x.best.score > r.best.score)) r = x;
        if (goodArt(r)) break;
      }
      if (!goodArt(r)) { try { const x = identifyCard(cardIndex, hi, cardQuad(G.H, found, 1.1).map(([u, v]) => [u * s, v * s])); if (good(x)) r = x; } catch (e) { console.error(e); } }
      if (!(goodArt(r) || good(r))) r = null;
    }
    hi.delete();
  }
  if (found) AR3D.setAnchorLocal(k, applyH(field.Hgl, found.gk, found.gr));
  if (r && PENDULUM.has(k) && !/Pendulum/i.test(cardTypes[String(r.best.passcode)] || "")) { setStatus(`${r.best.name} na Zona do Pêndulo: não é carta de Pêndulo.`, "warn"); return; }
  if (r) {
    const model = AR3D.modelForCard(r.best.passcode) || modelForPasscode(r.best.passcode);
    if (model) AR3D.summon(k, model, pos); else AR3D.summonLabel(k, r.best.name, pos, "sem modelo 3D ainda");
    setStatus(`Reconhecida: ${r.best.name} (${r.best.score} pontos)`, "ok");
    if (found) setTimeout(() => AR3D.setAnchorLocal(k, applyH(field.Hgl, found.gk, found.gr)), 0);
  } else if (PENDULUM.has(k)) setStatus("Não reconheci a carta da Zona do Pêndulo.", "warn");
  else {
    const fb = $("model-pick").value;
    if (fb) AR3D.summon(k, fb, pos); else AR3D.summonLabel(k, "?", pos, "carta não reconhecida");
    setStatus("Não reconheci a carta.", "warn");
  }
}
// girar a carta não muda a ocupação: confere ATK/DEF de uma casa com monstro a cada 0,5 s
function checkPositions(lo, G) {
  const now = performance.now(); if (now - posLast < 500) return;
  const ks = Object.keys(track).filter((k) => summonZone(k) && !PENDULUM.has(k) && track[k].state && track[k].pos && zoneQuadPx(k, G, lo));
  if (!ks.length) return;
  posLast = now;
  const k = ks[posTurn++ % ks.length], t = track[k];
  if (t.mot >= STILL_MAX) { t.posPend = null; t.posN = 0; return; }
  const f = findCardAt(lo, G, k); if (!f) return;
  const p = f.def ? "DEF" : "ATK";
  if (p === t.pos) { t.posPend = null; t.posN = 0; return; }
  if (p === t.posPend) t.posN++; else { t.posPend = p; t.posN = 1; }
  if (t.posN < 2) return;
  t.pos = p; t.posPend = null; t.posN = 0;
  AR3D.setPosition(k, p); AR3D.setAnchorLocal(k, applyH(field.Hgl, f.gk, f.gr));
  setStatus(p === "DEF" ? "Modo de defesa." : "Modo de ataque.", "ok");
}

// ---------------------------------------------------------------- quadro XR
function onFrame(t, frame) {
  const pose = frame.getViewerPose(refSpace); if (!pose) return false;
  const view = pose.views[0];
  if (hitSource && !field) {
    const hits = frame.getHitTestResults(hitSource);
    if (hits.length) { const hp = hits[0].getPose(refSpace); if (hp) { reticle.visible = true; reticle.matrix.fromArray(hp.transform.matrix); const p = hp.transform.position; lastHit = [p.x, p.y, p.z]; } }
    else reticle.visible = false;
  }
  if (anchor && field) { const ap = frame.getPose(anchor.anchorSpace, refSpace); if (ap) { boardMat = ap.transform.matrix; AR3D.setBoardMatrix(boardMat); } }
  let used = false;
  try {
    if (wantFix && cvReady) { wantFix = false; fixField(frame, view, pose); used = true; }
    else if (field && cvReady && t - lastProc > PROC_MS && view.camera) { lastProc = t; process(frame, view); used = true; }
    if (wantPhoto && view.camera) { wantPhoto = false; const m = readCamera(view, Math.min(view.camera.width, 1920)); if (m) { savePhoto(m, "camera"); m.delete(); } used = true; }
  } catch (e) { console.error(e); setStatus("Erro: " + e.message, "bad"); }
  if (headset) { drawHeadset(frame, view); return true; }
  if (used) renderer.resetState();
  return false;
}

// ---------------------------------------------------------------- modo óculos (tela dividida)
let eyeRT = null;
const eyeCam = () => (eyeCam.c = eyeCam.c || new THREE.PerspectiveCamera());
function drawHeadset(frame, view) {
  const layer = session.renderState.baseLayer, W = layer.framebufferWidth, Hh = layer.framebufferHeight;
  // 1) monstros numa textura, com a mesma projeção da câmera
  if (!eyeRT || eyeRT.width !== W || eyeRT.height !== Hh) { if (eyeRT) eyeRT.dispose(); eyeRT = new THREE.WebGLRenderTarget(W, Hh); }
  const cam = eyeCam();
  cam.projectionMatrix.fromArray(view.projectionMatrix); cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  cam.matrixWorld.fromArray(view.transform.matrix); cam.matrixWorldInverse.copy(cam.matrixWorld).invert(); cam.matrixAutoUpdate = false;
  renderer.xr.enabled = false;
  renderer.setRenderTarget(eyeRT); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(scene, cam);
  renderer.setRenderTarget(null);
  renderer.xr.enabled = true;
  const rtTex = renderer.properties.get(eyeRT.texture).__webglTexture;
  renderer.resetState();
  // 2) câmera + monstros, o centro da imagem em cada metade da tela (mesma escala, sem esticar)
  const camTex = view.camera ? glBinding.getCameraImage(view.camera) : null;
  gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
  gl.disable(gl.DEPTH_TEST); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.CULL_FACE);
  gl.viewport(0, 0, W, Hh); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  const shift = parseFloat(params.get("olhos") || "0") / 100;   // ajuste fino da distância entre olhos (% da tela)
  for (let eye = 0; eye < 2; eye++) {
    const off = eye ? -shift : shift, uvr = [0.25 + off, 0, 0.75 + off, 1];
    gl.viewport(eye * W / 2, 0, W / 2, Hh);
    gl.disable(gl.BLEND);
    if (camTex) drawTex(camTex, uvr, false);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    drawTex(rtTex, uvr, false);
  }
  gl.disable(gl.BLEND);
  renderer.resetState();
}

// ---------------------------------------------------------------- diagnóstico
function savePhoto(m, name) {
  const c = document.createElement("canvas"); c.width = m.cols; c.height = m.rows;
  c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(m.data), m.cols, m.rows), 0, 0);
  const a = document.createElement("a"); a.download = `${name}-${Date.now()}.png`; a.href = c.toDataURL("image/png"); a.click();
}

// ---------------------------------------------------------------- sessão
async function start() {
  if (!navigator.xr || !(await navigator.xr.isSessionSupported("immersive-ar").catch(() => false))) {
    setStatus("Este navegador/celular não tem AR (WebXR). Use o Chrome no Android com o Google Play Services para RA instalado.", "bad"); return;
  }
  try {
    session = await navigator.xr.requestSession("immersive-ar", {
      requiredFeatures: ["hit-test", "camera-access"], optionalFeatures: ["dom-overlay", "anchors"], domOverlay: { root: $("ui") } });
  } catch (e) {
    setStatus("Não consegui abrir o AR: " + e.message + " (precisa do Chrome com acesso à câmera no AR).", "bad"); return;
  }
  ({ renderer, scene, THREE } = AR3D.initXR(onFrame));
  AR3D.loadLibrary("1.15.3");
  gl = renderer.getContext();
  reticle = new THREE.Mesh(new THREE.RingGeometry(0.03, 0.04, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x36c2ff }));
  reticle.matrixAutoUpdate = false; reticle.visible = false; scene.add(reticle);
  await renderer.xr.setSession(session);
  glBinding = new XRWebGLBinding(session, gl);
  refSpace = renderer.xr.getReferenceSpace();
  viewerSpace = await session.requestReferenceSpace("viewer");
  hitSource = await session.requestHitTestSource({ space: viewerSpace });
  session.addEventListener("end", () => { session = null; hitSource = null; document.body.classList.remove("xr"); setStatus("AR encerrado.", ""); });
  document.body.classList.add("xr");
  $("start").hidden = true;
  setStatus("Mexa o celular devagar até aparecer o anel azul no tapete. A uns 40–60 cm, com a sua metade vazia na tela e o anel no meio dela, toque em Fixar campo.", "");
}

$("btn-enter").addEventListener("click", start);
$("btn-fix").addEventListener("click", () => { if (!cvReady) { setStatus("Aguardando a visão computacional carregar…", "warn"); return; } wantFix = true; });
$("btn-photo").addEventListener("click", () => { wantPhoto = true; });
$("btn-headset").addEventListener("click", () => {
  headset = !headset; document.body.classList.toggle("headset", headset);
  $("btn-headset").textContent = headset ? "Sair do modo óculos" : "Modo óculos";
});
$("headset-exit").addEventListener("click", () => { headset = false; document.body.classList.remove("headset"); $("btn-headset").textContent = "Modo óculos"; });
$("btn-attack").addEventListener("click", () => AR3D.action("Attack"));
$("btn-damage").addEventListener("click", () => AR3D.action("Damage"));
$("btn-smaller").addEventListener("click", () => AR3D.setSize(AR3D.getSize() / 1.15));
$("btn-bigger").addEventListener("click", () => AR3D.setSize(AR3D.getSize() * 1.15));
$("btn-exit").addEventListener("click", () => session && session.end());
$("model-files").addEventListener("change", (e) => {
  const ids = AR3D.addFiles(e.target.files);
  fillModels();
  $("models-msg").textContent = ids.length ? `${ids.length} modelo(s) carregado(s).` : "Nenhum .glb escolhido.";
});
function fillModels() {
  const sel = $("model-pick"); sel.textContent = "";
  const o0 = document.createElement("option"); o0.value = ""; o0.textContent = "Carta não reconhecida: \"?\""; sel.append(o0);
  for (const m of AR3D.MODELS) { const o = document.createElement("option"); o.value = m.id; o.textContent = "Não reconhecida: " + m.name; sel.append(o); }
}
fillModels();

window.onOpenCvLoaded = async () => {
  if (cv instanceof Promise) cv = await cv; else if (!cv.Mat) await new Promise((r) => (cv.onRuntimeInitialized = r));
  cvReady = true;
  try { cardIndex = loadCardIndex(await (await fetch("cartas-indice.json")).json()); } catch (e) { console.error(e); }
  try { cardTypes = await (await fetch("cartas-tipos.json?v=1.15.3")).json(); } catch (e) { cardTypes = {}; }
  $("cv-msg").textContent = cardIndex ? "Visão pronta." : "Visão pronta (sem índice de cartas).";
};
if (window.cv && (window.cv.Mat || window.cv instanceof Promise)) window.onOpenCvLoaded();
(async () => {
  const ok = navigator.xr && (await navigator.xr.isSessionSupported("immersive-ar").catch(() => false));
  $("xr-msg").textContent = ok ? "AR disponível neste aparelho." : "AR (WebXR) não disponível aqui: use o Chrome no Android com o Google Play Services para RA.";
  $("btn-enter").disabled = !ok;
})();
