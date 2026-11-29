/* Teste de AR na mesa (v0.1): câmera ao vivo → cadastro da metade do jogador → ocupação/posição por zona
 * → hologramas provisórios. Câmera parada (suporte). Sem identificação da carta nesta versão. */
"use strict";
const $ = (id) => document.getElementById(id);
const video = $("video"), overlay = $("overlay"), ctx = overlay.getContext("2d");
const proc = document.createElement("canvas"), pctx = proc.getContext("2d", { willReadFrequently: true });
const PROC_W = 800;                 // resolução de processamento (largura)
const N_CONFIRM = 3;                // leituras iguais seguidas para confirmar mudança
const N_CONFIRM_MONSTER = 5;        // monstros: um pouco mais (~0,5 s) para a mão passando não invocar nada

let cvReady = false, camReady = false, showZones = true;
let reg = null;                     // resultado do cadastro (zonas no quadro do cadastro)
let tracker = null;                 // rastreador do tapete (pontos do quadro do cadastro)
const cards = {};                  // zona -> carta achada: { fk, fr (lugar fixo na grade), th, s, l, tpl }
let gOff = [0, 0];                  // correção da grade medida pelas próprias cartas (em casas)
let lastHg = null;                  // grade -> imagem (exata) do último quadro aceito
let Hcur = [1, 0, 0, 0, 1, 0, 0, 0, 1];   // homografia quadro do cadastro -> quadro atual (suavizada)
let curZones = null;                // zonas reposicionadas no quadro atual (suavizadas, para desenhar)
let readZones = null;               // zonas exatas do quadro atual (para ler)
let lost = 0;                       // quadros seguidos sem achar o tapete
let empty = {};                     // amostras das casas vazias
const track = {};                   // estado confirmado por zona
let lastProc = 0, fps = 0;

function setStatus(t, cls) { const s = $("status"); s.textContent = t; s.className = cls || ""; }

// ---------- OpenCV ----------
window.onOpenCvLoaded = async function () {
  try {
    if (typeof cv === "undefined") throw new Error("OpenCV não carregou");
    if (cv instanceof Promise) window.cv = await cv;
    else if (!cv.Mat) await new Promise((r) => (cv.onRuntimeInitialized = r));
    cvReady = true;
    loadIndex();
    setStatus(camReady ? "Pronto. Com a sua metade vazia, toque em Cadastrar." : "Visão computacional pronta. Abra a câmera.", "ok");
    updateButtons();
  } catch (e) { setStatus("Erro ao iniciar a visão computacional: " + e.message, "bad"); }
};

// ---------- câmera ----------
// Lente: o usuário pode escolher outra câmera traseira (ex.: grande-angular 0.6x) ou usar zoom < 1
// quando o aparelho permite. O campo de visão (FOV) usado na pose 3D acompanha a escolha.
const HFOV_MAIN = 68;               // lente principal (estimativa)
const HFOV_ULTRA = 100;             // grande-angular 0.6x (estimativa)
let stream = null, loopStarted = false;
const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };

async function openCamera(deviceId) {
  if (stream) for (const t of stream.getTracks()) t.stop();
  const video_c = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: "environment" } };
  stream = await navigator.mediaDevices.getUserMedia({ video: { ...video_c, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  video.srcObject = stream; await video.play();
  camReady = true;
  await refreshCameraUI();
}

async function refreshCameraUI() {
  const sel = $("cam-pick"), zoom = $("cam-zoom"), lens = $("cam-lens");
  const track = stream && stream.getVideoTracks()[0];
  const cur = track && track.getSettings ? track.getSettings().deviceId : null;
  let cams = [];
  try { cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput"); } catch (e) {}
  sel.textContent = "";
  cams.forEach((d, i) => { const o = document.createElement("option"); o.value = d.deviceId; o.textContent = "Câmera: " + (d.label || "câmera " + (i + 1)); sel.append(o); });
  if (cur) sel.value = cur;
  sel.hidden = cams.length < 2;
  // zoom (alguns aparelhos aceitam valores abaixo de 1 = grande-angular)
  const caps = track && track.getCapabilities ? track.getCapabilities() : {};
  if (caps.zoom) {
    zoom.min = caps.zoom.min; zoom.max = Math.min(caps.zoom.max, 2); zoom.step = caps.zoom.step || 0.1;
    zoom.value = track.getSettings().zoom || 1; $("zoom-box").hidden = false; showZoom();
  } else $("zoom-box").hidden = true;
  // A opção 0.6x só faz sentido se o aparelho oferece zoom abaixo de 1x ou outra câmera traseira.
  const wideAvailable = (caps.zoom && caps.zoom.min < 1) || cams.length > 1;
  $("lens-box").hidden = !wideAvailable;
  const saved = store.get("lente-" + (cur || "padrao"));
  lens.value = wideAvailable && saved ? saved : "main";
  applyFov();
}
function showZoom() { $("zoom-val").textContent = Number($("cam-zoom").value).toFixed(1) + "x"; }
function applyFov() {
  const z = $("zoom-box").hidden ? 1 : Number($("cam-zoom").value) || 1;
  const base = $("cam-lens").value === "ultra" ? HFOV_ULTRA : HFOV_MAIN;
  // zoom muda a distância focal: tan(fov/2) / zoom
  const fov = (2 * Math.atan(Math.tan((base * Math.PI) / 360) / z) * 180) / Math.PI;
  if (window.AR3D && AR3D.setHFOV) AR3D.setHFOV(fov);
  return fov;
}
function needReregister(msg) {
  if (reg && window.AR3D) for (const k of Object.keys(reg.zones)) AR3D.remove(k, true);
  reg = null; curZones = null; readZones = null; updateButtons();
  setStatus(msg + " Cadastre a sua metade de novo.", "warn");
}

$("btn-start").addEventListener("click", async () => {
  $("help").hidden = true;
  try {
    await openCamera(store.get("camera") || null);
    try { if ("wakeLock" in navigator) await navigator.wakeLock.request("screen"); } catch (e) {}
    startTiltSensor();                                       // a inclinação ajuda o "Analisar tapete" com o celular baixo
    setStatus(cvReady ? "Pronto. Com a sua metade vazia, toque em Cadastrar." : "Câmera ok. Aguardando a visão computacional…", cvReady ? "ok" : "warn");
    updateButtons();
    if (!loopStarted) { loopStarted = true; requestAnimationFrame(loop); }
  } catch (e) {
    if (store.get("camera")) { store.set("camera", ""); }   // câmera salva sumiu: tenta a padrão na próxima
    $("help").hidden = false;
    setStatus("Não consegui abrir a câmera: " + e.name + ". Permita o acesso à câmera para este site.", "bad");
  }
});
$("cam-pick").addEventListener("change", async (e) => {
  try { await openCamera(e.target.value); store.set("camera", e.target.value); needReregister("Câmera trocada."); }
  catch (err) { setStatus("Essa câmera não abriu (" + err.name + "). Escolha outra.", "bad"); }
});
$("cam-zoom").addEventListener("input", () => showZoom());
$("cam-zoom").addEventListener("change", async () => {
  const track = stream && stream.getVideoTracks()[0];
  try { await track.applyConstraints({ advanced: [{ zoom: Number($("cam-zoom").value) }] }); } catch (e) {}
  applyFov(); needReregister("Zoom alterado.");
});
$("cam-lens").addEventListener("change", () => {
  const cur = stream && stream.getVideoTracks()[0].getSettings().deviceId;
  store.set("lente-" + (cur || "padrao"), $("cam-lens").value);
  applyFov(); needReregister("Lente alterada.");
});

function updateButtons() {
  $("btn-reg").disabled = !(cvReady && camReady);
  $("btn-zones").disabled = !reg;
  $("btn-save").disabled = !camReady;
  $("btn-vf").disabled = !(cvReady && camReady);
  $("btn-reg").textContent = reg ? "Analisar tapete de novo" : "Analisar tapete";
}

function grabFrame() {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw) return null;
  proc.width = PROC_W; proc.height = Math.round((PROC_W * vh) / vw);
  pctx.drawImage(video, 0, 0, proc.width, proc.height);
  return cv.imread(proc);
}

// ---------- cadastro ----------
// Aplica um cadastro (automático ou marcado à mão) usando o quadro m.
function applyRegistration(m, r, dt) {
  for (const k in lastPatch) delete lastPatch[k];
  reg = r; empty = {}; curZones = r.zones;
  setPitchMM(fieldPitchMM(r));                 // tamanho real das casas (o tapete do responsável é maior que o padrão)
  console.log("passo das casas (mm):", PITCH_MM.map(Math.round).join(" × ")); Hcur = [1, 0, 0, 0, 1, 0, 0, 0, 1]; lost = 0; smoothPts = null;
  for (const k of Object.keys(cards)) dropCard(k); gOff = [0, 0]; lastHg = null; lastHtrack = [1, 0, 0, 0, 1, 0, 0, 0, 1]; deformRun = null;
  for (const [k, z] of Object.entries(r.zones)) { empty[k] = zonePatch(m, z.quad); track[k] = { state: null, pend: null, n: 0 }; }
  if (tracker) freeTracker(tracker);
  tracker = makeTracker(m);
  let extra = "";
  if (window.AR3D) {
    for (const k of Object.keys(r.zones)) AR3D.remove(k, true);
    const info = AR3D.setGrid(r, proc.width, proc.height);
    extra = ` · câmera a ~${Math.round(info.distM * 100)} cm do tapete`;
  }
  setMenu(false);                 // libera a tela para ver os monstros
  setStatus(`${r.virtual ? "Campo virtual fixado" : "Tapete analisado em " + dt + " ms"}: 14 zonas${extra}. Confira as casas verdes e coloque cartas.`, "ok");
  updateButtons();
}

$("btn-reg").addEventListener("click", () => {
  const m = grabFrame(); if (!m) return;
  setStatus("Procurando as 14 zonas da sua metade…", "warn");
  setTimeout(() => {
    const t0 = performance.now();
    let r;
    // celular baixo/perto: o cadastro endireita a imagem pela inclinação (sensor, se houver, e alguns ângulos padrão)
    try { r = registerAuto(m, applyFov(), tiltSensorOn ? sensorTilt : 0); } catch (e) { r = { ok: false, error: "erro interno: " + e.message }; }
    if (r.ok) console.log("cadastro: inclinação usada", r.tilt, "sensor", tiltSensorOn ? Math.round(sensorTilt) : "—");
    const dt = Math.round(performance.now() - t0);
    if (r.ok) applyRegistration(m, r, dt);
    else setStatus(`Não deu (${r.error}). Tente de novo, ou use Menu → "Campo virtual".`, "bad");
    m.delete(); updateButtons();
  }, 30);
});

// ---------- campo virtual (sem tapete), como no Quest: posiciona, ajusta e fixa ----------
// Um campo do tamanho real é desenhado como se a câmera estivesse a "distância" cm da mesa, inclinada
// "inclinação" graus. O jogador ajusta (deslizar o dedo move; controles mudam distância/giro/inclinação)
// e toca em "Fixar campo": a partir daí o rastreamento usa os desenhos da própria mesa para mantê-lo no lugar.
let vf = null;                      // { dist, rot, tilt, off:[x,z] em metros }
const VF_PITCH = [0.072, 0.102];
function vfH() {
  const W = proc.width, H = proc.height, hf = 68;
  const f = (W / 2) / Math.tan((hf * Math.PI) / 360), cx = W / 2, cy = H / 2;
  const el = (vf.tilt * Math.PI) / 180, d = vf.dist;
  const cam = [0, d * Math.sin(el), d * Math.cos(el)];                 // câmera olhando para a origem da mesa
  const fwd = [-cam[0] / d, -cam[1] / d, -cam[2] / d];
  let right = [fwd[2], 0, -fwd[0]]; const rn = Math.hypot(...right); right = right.map((v) => -v / rn);
  const up = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
  const R = [right, up.map((v) => -v), fwd];                            // linhas: eixos da câmera (x dir., y baixo, z frente)
  const t = R.map((row) => -(row[0] * cam[0] + row[1] * cam[1] + row[2] * cam[2]));
  const c = Math.cos((vf.rot * Math.PI) / 180), sn = Math.sin((vf.rot * Math.PI) / 180);
  // grade (k, rr) -> mesa (X, Z) em metros: girada e deslocada
  const G = (k, rr) => { const x = (k - 3) * VF_PITCH[0], z = (rr - 0.5) * VF_PITCH[1]; return [c * x - sn * z + vf.off[0], sn * x + c * z + vf.off[1]]; };
  const proj = ([X, Z]) => { const pc = R.map((row, i) => row[0] * X + row[2] * Z + t[i]); return [f * pc[0] / pc[2] + cx, f * pc[1] / pc[2] + cy]; };
  const src = [], dst = [];
  for (const [k, rr] of [[-0.5, -0.5], [6.5, -0.5], [6.5, 1.5], [-0.5, 1.5]]) { src.push(k, rr); dst.push(...proj(G(k, rr))); }
  const sM = cv.matFromArray(4, 1, cv.CV_32FC2, src), dM = cv.matFromArray(4, 1, cv.CV_32FC2, dst);
  const M = cv.getPerspectiveTransform(sM, dM); const Hh = Array.from(M.data64F); sM.delete(); dM.delete(); M.delete();
  return { H: Hh, proj, G };
}
function vfShow(on) {
  $("vf-panel").hidden = !on;
  $("btn-vf").textContent = on ? "Cancelar campo virtual" : "Campo virtual (sem tapete)";
}
function vfLabel() {
  $("vf-dist-val").textContent = Math.round(vf.dist * 100) + " cm";
  $("vf-rot-val").textContent = Math.round(vf.rot) + "°";
  $("vf-tilt-val").textContent = Math.round(vf.tilt) + "°" + (vf.autoTilt && tiltSensorOn ? " (sensor)" : "");
}
$("btn-vf").addEventListener("click", () => {
  if (!cvReady || !camReady) return;
  if (vf) { vf = null; vfShow(false); setStatus("Campo virtual cancelado.", "warn"); return; }
  const m0 = grabFrame(); if (!m0) return; m0.delete();          // garante o tamanho real do quadro de processamento
  vf = { dist: 0.55, rot: 0, tilt: 50, off: [0, 0], autoTilt: true };
  startTiltSensor();
  for (const id of ["vf-dist", "vf-rot", "vf-tilt"]) $(id).value = { "vf-dist": 55, "vf-rot": 0, "vf-tilt": 50 }[id];
  vfLabel(); vfShow(true); setMenu(false);
  setStatus("Ajuste o campo: deslize o dedo para mover; use Distância, Girar e Inclinação. Depois toque em Fixar campo.", "warn");
});
$("vf-dist").addEventListener("input", (e) => { vf.dist = e.target.value / 100; vfLabel(); });
$("vf-rot").addEventListener("input", (e) => { vf.rot = Number(e.target.value); vfLabel(); });
$("vf-tilt").addEventListener("input", (e) => { vf.tilt = Number(e.target.value); vf.autoTilt = false; vfLabel(); });   // mexeu à mão: o sensor para de mandar

// Inclinação pelo sensor do celular: o quanto a câmera de trás aponta para baixo, a partir da gravidade.
// Com R = Rz(alpha)·Rx(beta)·Ry(gamma), a gravidade no celular é [sen g·cos b, −sen b, −cos g·cos b] e a câmera
// olha para −Z, então o ângulo abaixo do horizonte = asen(cos b · cos g). Vale em retrato e em paisagem.
function cameraTiltDeg(beta, gamma) {
  const b = (beta * Math.PI) / 180, g = (gamma * Math.PI) / 180;
  return (Math.asin(Math.max(-1, Math.min(1, Math.cos(b) * Math.cos(g)))) * 180) / Math.PI;
}
let tiltSensorOn = false, tiltListening = false;   // tiltSensorOn: já chegou leitura do sensor
let sensorTilt = 0;                                 // inclinação da câmera pelo sensor (graus abaixo do horizonte), suavizada
function startTiltSensor() {
  if (tiltListening || typeof DeviceOrientationEvent === "undefined") return;
  tiltListening = true;
  window.addEventListener("deviceorientation", (e) => {
    if (e.beta == null || e.gamma == null) return;
    const el = Math.max(25, Math.min(85, cameraTiltDeg(e.beta, e.gamma)));
    sensorTilt = tiltSensorOn ? sensorTilt + 0.3 * (el - sensorTilt) : el;
    tiltSensorOn = true;
    if (!vf || !vf.autoTilt) return;
    vf.tilt += 0.3 * (el - vf.tilt);                         // suaviza o tremor do sensor
    $("vf-tilt").value = Math.round(vf.tilt); vfLabel();
  });
  // iPhone só manda leituras depois de pedir permissão (no toque do botão); no Android já chegam
  if (typeof DeviceOrientationEvent.requestPermission === "function") DeviceOrientationEvent.requestPermission().catch(() => {});
}
let vfDrag = null;
overlay.style.pointerEvents = "auto";
overlay.style.touchAction = "none";
overlay.addEventListener("pointerdown", (e) => { if (vf) { vfDrag = { x: e.clientX, y: e.clientY, off: [...vf.off] }; overlay.setPointerCapture(e.pointerId); } });
overlay.addEventListener("pointermove", (e) => {
  if (!vf || !vfDrag) return;
  // converte o arrasto da tela em metros na mesa (escala aproximada no centro do campo)
  const vm = viewMap(), { proj, G } = vfH();
  const a = proj(G(3, 0.5)), b = proj(G(4, 0.5)), pxPerM = Math.hypot(b[0] - a[0], b[1] - a[1]) / VF_PITCH[0] * vm.s;
  vf.off = [vfDrag.off[0] + (e.clientX - vfDrag.x) / pxPerM, vfDrag.off[1] + (e.clientY - vfDrag.y) / pxPerM];
});
overlay.addEventListener("pointerup", () => { vfDrag = null; });
// Ao fixar: se houver tapete embaixo, a grade é ENCAIXADA nas molduras das 14 casas (snapGrid, corrige até ~meia
// casa e alguns graus). Sem tapete (nota baixa: mesa lisa ~10–18, tapete 50–93) fica onde o jogador pôs.
const SNAP_MIN = 35;
$("vf-fix").addEventListener("click", () => {
  const m = grabFrame(); if (!m) return;
  const H0 = vfH().H;
  vf = null; vfShow(false);
  setStatus("Encaixando o campo no tapete…", "warn");
  setTimeout(() => {
    let H = H0, snapped = false;
    try { const sg = snapGrid(m, H0); console.log("encaixe: nota", sg.score.toFixed(1)); if (sg.score >= SNAP_MIN) { H = sg.H; snapped = true; } } catch (e) { console.error(e); }
    applyRegistration(m, registerFromH(H), 0);
    m.delete();
    if (snapped) setStatus("Campo encaixado no tapete. Confira as casas verdes; se ficou uma coluna fora, ajuste o campo virtual e fixe de novo.", "ok");
  }, 30);
});

function setMenu(open) { $("panel").hidden = !open; $("btn-menu").setAttribute("aria-expanded", String(open)); $("btn-menu").textContent = open ? "✕ Fechar menu" : "☰ Menu"; }
$("btn-menu").addEventListener("click", () => setMenu($("panel").hidden));
$("btn-zones").addEventListener("click", () => { showZones = !showZones; $("btn-zones").textContent = "Zonas: " + (showZones ? "ligadas" : "desligadas"); });
$("btn-save").addEventListener("click", () => {
  const c = document.createElement("canvas"); c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext("2d").drawImage(video, 0, 0);
  const a = document.createElement("a"); a.download = `quadro-${Date.now()}.jpg`; a.href = c.toDataURL("image/jpeg", 0.92); a.click();
  setStatus("Foto salva. Mande para análise se o cadastro estiver falhando.", "ok");
});

// ---------- leitura por quadro ----------
function apH(h, p) { const w = h[6] * p[0] + h[7] * p[1] + h[8]; return [(h[0] * p[0] + h[1] * p[1] + h[2]) / w, (h[3] * p[0] + h[4] * p[1] + h[5]) / w]; }
const MAX_SIMULTANEOUS = 6;
const STILL_MAX = 14;               // variação média máxima (0–255) entre leituras para considerar a zona parada
const lastPatch = {};
let lastInfo = {};         // mais que isso mudando de uma vez = foi a câmera, não as cartas
let smoothPts = null;

// Posição do tapete PROPOSTA pelo rastreador (ainda não aceita).
function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}
// Correção pelas cartas: desloca a grade gOff casas dentro do próprio plano da mesa.
function corrected(Htrack) { return mul3(Htrack, mul3(reg.H, mul3([1, 0, gOff[0], 0, 1, gOff[1], 0, 0, 1], inv3(reg.H)))); }
function zonesFor(H) { const zones = {}; for (const [k, z] of Object.entries(reg.zones)) zones[k] = { quad: z.quad.map((p) => apH(H, p)) }; return zones; }
// Mesa lisa (campo virtual) ou suporte: o rastreador acha poucos pontos ou nenhum. Aí a câmera é dada como parada
// (a grade fica onde estava) em vez de "perder o tapete" ou tremer com pontos de ruído. As cartas reconhecidas
// continuam corrigindo a grade (gOff). Leitura fraca (< 40 pontos) que mexeria a grade só um pouco também é ignorada.
let lastHtrack = null;
const WEAK_INLIERS = 40, HOLD_PX = 4;
function refCorners() { return [reg.zones.FIELD.quad[0], reg.zones.GY.quad[1], reg.zones.MAIN_DECK.quad[2], reg.zones.EXTRA_DECK.quad[3]]; }
function cornerMove(Ha, Hb) {
  return Math.max(...refCorners().map((p) => { const a = apH(Ha, p), b = apH(Hb, p); return Math.hypot(a[0] - b[0], a[1] - b[1]); }));
}
// Guarda de deformação: se o contorno do campo mudar mais de 15% em área ou proporção de uma leitura para a outra,
// o rastreio errou (o celular não deforma o tapete tão rápido) e a grade fica onde estava. Se a mesma posição nova
// se repetir por 5 leituras seguidas, foi o celular que mudou de lugar de verdade: aí ela é aceita.
const DEFORM_MAX = 0.15, DEFORM_CONFIRM = 5;
let deformRun = null;
function deformOk(Hnew) {
  const qn = refCorners().map((p) => apH(Hnew, p)), qo = refCorners().map((p) => apH(lastHtrack, p));
  if (quadDeform(qn, qo) <= DEFORM_MAX) { deformRun = null; return true; }
  deformRun = deformRun && quadDeform(qn, deformRun.q) <= DEFORM_MAX ? { q: qn, n: deformRun.n + 1 } : { q: qn, n: 1 };
  if (deformRun.n >= DEFORM_CONFIRM) { deformRun = null; return true; }
  return false;
}
// Câmera parada (suporte): não roda o rastreador; a grade fica exatamente onde foi fixada.
let fixedCam = store.get("camParada") === "1";
function showFixedCam() { $("btn-fixcam").textContent = "Câmera parada: " + (fixedCam ? "ligada" : "desligada"); }
showFixedCam();
$("btn-fixcam").addEventListener("click", () => {
  fixedCam = !fixedCam; store.set("camParada", fixedCam ? "1" : "0"); deformRun = null; showFixedCam();
  setStatus(fixedCam ? "Câmera parada: a grade não se mexe mais. Desligue se for mover o celular." : "Câmera parada desligada: a grade volta a seguir o tapete.", "ok");
});
function proposeTracking(m) {
  if (fixedCam) {
    const Ht = lastHtrack || [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const r = { H: corrected(Ht), Htrack: Ht, inliers: 0, held: true, pending: null };
    return { r, zones: zonesFor(r.H) };
  }
  let r = trackFrame(tracker, m);
  if (r && lastHtrack && r.inliers < WEAK_INLIERS && cornerMove(r.H, lastHtrack) < HOLD_PX) { acceptKey(tracker, r, false); r = null; }
  if (r && lastHtrack && !deformOk(r.H)) { acceptKey(tracker, r, false); r = null; }
  if (!r) { if (!lastHtrack) return null; r = { H: lastHtrack, inliers: 0, held: true, pending: null }; }
  r.Htrack = r.H;
  // As cartas já reconhecidas são marcos fixos na mesa: onde elas aparecem mostra quanto o rastreamento escorregou.
  const list = Object.values(cards);
  if (list.length) {
    const Hg = mul3(corrected(r.Htrack), reg.H);
    let dk = 0, dr = 0, n = 0;
    for (const c of list) {
      const t = trackCard(m, Hg, c.fk, c.fr, c.tpl);
      c.score = t.score;
      if (t.score >= 0.6) { dk += t.gk - c.fk; dr += t.gr - c.fr; n++; }
    }
    if (n) {
      const lim = (v) => Math.max(-0.25, Math.min(0.25, v));
      gOff = [gOff[0] + 0.7 * lim(dk / n), gOff[1] + 0.7 * lim(dr / n)];
    }
  }
  r.H = corrected(r.Htrack);
  return { r, zones: zonesFor(r.H) };
}

// Aceita a posição: suaviza para desenhar e atualiza a câmera 3D.
function acceptTracking(r) {
  const ref = [reg.zones.FIELD.quad[0], reg.zones.GY.quad[1], reg.zones.MAIN_DECK.quad[2], reg.zones.EXTRA_DECK.quad[3]];
  const now = ref.map((p) => apH(r.H, p));
  if (!smoothPts) smoothPts = now;
  const move = Math.max(...now.map((p, i) => Math.hypot(p[0] - smoothPts[i][0], p[1] - smoothPts[i][1])));
  const a = Math.min(1, 0.45 + move / 25);
  smoothPts = smoothPts.map((p, i) => [p[0] + a * (now[i][0] - p[0]), p[1] + a * (now[i][1] - p[1])]);
  const s = cv.matFromArray(4, 1, cv.CV_32FC2, ref.flat()), d = cv.matFromArray(4, 1, cv.CV_32FC2, smoothPts.flat());
  const M = cv.getPerspectiveTransform(s, d); Hcur = Array.from(M.data64F); s.delete(); d.delete(); M.delete();
  curZones = {};
  for (const [k, z] of Object.entries(reg.zones)) curZones[k] = { ...z, quad: z.quad.map((p) => apH(Hcur, p)), center: apH(Hcur, z.center) };
  if (window.AR3D) AR3D.updatePose(mul3(Hcur, reg.H));
}

let rejected = 0;                   // leituras seguidas com posição do tapete recusada
function processFrame() {
  const m = grabFrame(); if (!m) return;
  const prop = proposeTracking(m);
  if (!prop) {
    lost++;
    if (lost >= 3) setStatus("Perdi o tapete de vista — aponte a câmera de volta para a sua metade.", "warn");
    m.delete(); return;                       // sem tapete: não muda nenhuma zona
  }
  lost = 0;
  const obs = {}, still = {}, patches = {};
  for (const [k, z] of Object.entries(prop.zones)) {
    const patch = zonePatch(m, z.quad);
    const o = readZone(patch, empty[k]);
    obs[k] = o.occupied ? o.position : null;
    patches[k] = patch;
  }
  // Conferência: se de repente muitas zonas "mudaram", a posição proposta está errada
  // (o tapete tem fileiras e colunas parecidas e o rastreador pode encaixar deslocado).
  const changing = Object.keys(obs).filter((k) => obs[k] !== track[k].state).length;
  if (changing > MAX_SIMULTANEOUS) {
    acceptKey(tracker, prop.r, false);
    rejected++;
    if (rejected >= 12) setStatus("Não estou conseguindo reencontrar a sua metade. Volte o celular para a posição do cadastro ou toque em Recadastrar.", "warn");
    m.delete(); return;
  }
  rejected = 0;
  acceptKey(tracker, prop.r, true);
  acceptTracking(prop.r);
  readZones = prop.zones; lastHg = mul3(prop.r.H, reg.H); lastHtrack = prop.r.Htrack;
  lastFrameForId = m;                         // usado pela identificação de cartas (liberado por ela)
  for (const [k, key] of Object.entries(obs)) {
    const mot = patchMotion(patches[k], lastPatch[k]); lastPatch[k] = patches[k];
    const t = track[k]; t.mot = mot;
    if (key === t.state) { t.pend = null; t.n = 0; continue; }
    if (mot >= STILL_MAX) { t.pend = null; t.n = 0; continue; }   // algo se mexendo na zona: espera parar
    if (key === t.pend) t.n++; else { t.pend = key; t.n = 1; }
    const need = summonZone(k) ? N_CONFIRM_MONSTER : N_CONFIRM;
    if (t.n >= need) { const old = t.state; t.state = key; t.since = performance.now(); t.pend = null; t.n = 0; onZoneChange(k, old, key); }
  }
  checkPositions(m);
  if (lastFrameForId === m) { lastFrameForId = null; m.delete(); }
}
let lastFrameForId = null;

// Ataque/defesa: girar a carta não muda a ocupação da casa, então nada avisaria a troca. A cada ~0,5 s confere uma
// casa com monstro (rodízio): carta deitada = DEF, em pé = ATK. Só com a casa parada e 2 leituras iguais seguidas.
const POS_EVERY_MS = 500, POS_CONFIRM = 2;
let posTurn = 0, posLast = 0;
function checkPositions(m) {
  const now = performance.now();
  if (!window.AR3D || !lastHg || now - posLast < POS_EVERY_MS) return;
  const ks = Object.keys(track).filter((k) => summonZone(k) && !PENDULUM.has(k) && track[k].state && track[k].pos);
  if (!ks.length) return;
  posLast = now;
  const k = ks[posTurn++ % ks.length], t = track[k];
  if (t.mot >= STILL_MAX) { t.posPend = null; t.posN = 0; return; }   // mão mexendo na carta: espera
  const f = findCardAt(m, k); if (!f) return;
  const p = f.def ? "DEF" : "ATK";
  if (p === t.pos) { t.posPend = null; t.posN = 0; return; }
  if (p === t.posPend) t.posN++; else { t.posPend = p; t.posN = 1; }
  if (t.posN < POS_CONFIRM) return;
  t.pos = p; t.posPend = null; t.posN = 0;
  AR3D.setPosition(k, p);
  if (cards[k]) {                              // a carta girou: o molde antigo (outra orientação) não serve mais
    dropCard(k);
    cards[k] = { fk: f.gk, fr: f.gr, th: f.th, s: f.s, l: f.l, tpl: cardTemplate(m, lastHg, f) };
    AR3D.setAnchor(k, [f.gk, f.gr]);
  }
  setStatus(p === "DEF" ? "Modo de defesa." : "Modo de ataque.", "ok");
}

// ---------- monstros 3D ----------
// Identificação: quando uma carta entra numa zona de monstro, recorta a zona em ALTA resolução
// e procura a arte entre as cartas do deck (cartas-indice.json). Reconhecida + modelo → monstro 3D;
// reconhecida sem modelo → painel com o nome; não reconhecida → painel "?".
let cardIndex = null;
const ID_MIN = 12;                  // pontos mínimos (medido: carta 22–31, zona vazia 0–8)
const ID_ART_MIN = 10;              // pela arte recortada: carta real 13–22 pontos (3 posições), casa vazia até 7 (foto real)
const idState = {};                 // zona -> { tries, timer }
let cardTypes = {};                 // passcode -> tipo ("Pendulum Effect Monster", "Spell Card"...), de cartas-tipos.json
async function loadIndex() {
  try {
    const r = await fetch("cartas-indice.json"); cardIndex = loadCardIndex(await r.json());
  } catch (e) { cardIndex = null; console.error("índice de cartas", e); }
  try { cardTypes = await (await fetch("cartas-tipos.json?v=1.7")).json(); } catch (e) { cardTypes = {}; console.error("tipos de cartas", e); }
}
// Na Zona do Pêndulo só carta de Pêndulo vira monstro (magia/armadilha ali não invoca nada).
function isPendulumCard(passcode) { return /Pendulum/i.test(cardTypes[String(passcode)] || ""); }
function grabHiRes() {
  const c = grabHiRes.c || (grabHiRes.c = document.createElement("canvas"));
  c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext("2d", { willReadFrequently: true }).drawImage(video, 0, 0);
  return cv.imread(c);
}
function identifyZone(k) {
  const st = track[k].state; if (!st || !readZones) return;
  const s = video.videoWidth / proc.width;
  // 1) acha a própria carta perto da zona (vista de cima: proporção real mesmo com o celular inclinado)
  const z = reg.zones[k];
  let found = null, lo = null;
  if (lastHg) {
    lo = grabFrame();
    try { found = findCardNear(lo, lastHg, z.k, z.rr); } catch (e) { console.error(e); }
    if (found && Math.hypot((found.gk - z.k) * PITCH_MM[0], (found.gr - z.rr) * PITCH_MM[1]) > 55) found = null;   // longe demais: é de outra zona
  }
  // 2) identifica a arte recortando a CARTA (não a casa). Se falhar (ex.: achou a moldura impressa no tapete,
  //    não a carta), tenta pela casa. Só ancora o monstro na carta achada se foi ELA que deu a identificação.
  const hi = grabHiRes();
  const good = (x) => x && x.best && x.best.score >= ID_MIN && x.second.score <= x.best.score / 2;
  const idBy = (quad) => { try { return identifyCard(cardIndex, hi, quad.map(([x, y]) => [x * s, y * s])); } catch (e) { console.error(e); return null; } };
  // 1º pela arte recortada na posição fixa dela dentro da carta (bom com a carta pequena no quadro); 2º pela carta inteira
  const goodArt = (x) => x && x.byArt && x.best.score >= ID_ART_MIN && x.second.score <= x.best.score / 3;
  let r = null;
  if (found) {
    // a medida da carta pode sair inflada (borda, sombra, reflexo): tenta também o tamanho nominal encostado em cada lado
    for (const c of cardVariants(found)) {
      let x = null;
      try { x = identifyCardArt(cardIndex, hi, cardQuad(lastHg, c, 1.0).map(([u, v]) => [u * s, v * s])); } catch (e) { console.error(e); }
      if (x && (!r || x.best.score > r.best.score)) r = x;
      if (goodArt(r)) break;
    }
    if (!goodArt(r)) r = idBy(cardQuad(lastHg, found, 1.1));
  }
  const byCard = goodArt(r) || good(r);
  if (!byCard) { const r2 = idBy(readZones[k].quad); if (!r || (r2 && r2.best.score > r.best.score)) r = r2; }
  hi.delete();
  if (byCard && lo) {
    if (cards[k]) dropCard(k);
    cards[k] = { fk: found.gk, fr: found.gr, th: found.th, s: found.s, l: found.l, tpl: cardTemplate(lo, lastHg, found) };
    AR3D.setAnchor(k, [found.gk, found.gr]);          // o monstro fica em cima da carta, não no centro da casa
  }
  if (lo) lo.delete();
  const ok = byCard || good(r);
  const id = idState[k] || (idState[k] = { tries: 0 });
  const pos = PENDULUM.has(k) ? "ATK" : found ? (found.def ? "DEF" : "ATK") : st;   // a carta achada diz melhor se está deitada que a casa
  track[k].pos = pos; track[k].posPend = null; track[k].posN = 0;
  if (ok && PENDULUM.has(k) && !isPendulumCard(r.best.passcode)) {
    track[k].card = r.best;
    setStatus(`${r.best.name} na Zona do Pêndulo: não é carta de Pêndulo, nenhum monstro.`, "warn");
  } else if (ok) {
    track[k].card = r.best;
    const model = modelForPasscode(r.best.passcode);
    if (model) AR3D.summon(k, model, pos);
    else AR3D.summonLabel(k, r.best.name, pos, "sem modelo 3D ainda");
    setStatus(`Reconhecida: ${r.best.name} (${r.best.score} pontos)`, "ok");
  } else if (++id.tries < 4) {
    id.timer = setTimeout(() => identifyZone(k), 250);       // tenta de novo (mão saindo, foco, etc.)
  } else if (PENDULUM.has(k)) {
    setStatus("Não reconheci a carta da Zona do Pêndulo: nenhum monstro.", "warn");   // sem saber se é Pêndulo, não invoca
  } else {
    const fb = $("model-pick").value;
    if (fb) AR3D.summon(k, fb, pos); else AR3D.summonLabel(k, "?", pos, "carta não reconhecida");
    setStatus("Não reconheci a carta" + (r && r.best ? ` (melhor palpite: ${r.best.name}, ${r.best.score} pontos)` : "") + ".", "warn");
  }
}
// A carta perto da zona k no quadro m (ou null se não achou / está longe demais: é de outra zona).
function findCardAt(m, k) {
  const z = reg.zones[k];
  let f = null;
  try { f = findCardNear(m, lastHg, z.k, z.rr); } catch (e) { console.error(e); }
  return f && Math.hypot((f.gk - z.k) * PITCH_MM[0], (f.gr - z.rr) * PITCH_MM[1]) <= 55 ? f : null;
}
// Ataque/defesa pela própria carta (deitada = DEF), ou null se ela não foi achada perto da zona.
function cardPosition(k) {
  if (!lastHg || !reg) return null;
  const lo = grabFrame(), f = findCardAt(lo, k);
  lo.delete();
  return f ? (f.def ? "DEF" : "ATK") : null;
}
// Zonas onde aparecem monstros: as 5 de Monstro e as 2 do Pêndulo (pontas da fileira de magias).
const PENDULUM = new Set(["ST_1", "ST_5"]);
function summonZone(k) { return k.startsWith("MONSTER") || PENDULUM.has(k); }
function dropCard(k) { const c = cards[k]; if (!c) return; c.tpl.delete(); delete cards[k]; if (window.AR3D) AR3D.setAnchor(k, null); }
function onZoneChange(k, old, now) {
  if (!window.AR3D || !summonZone(k)) return;
  if (!old && now) {
    if (idState[k]) clearTimeout(idState[k].timer);
    idState[k] = { tries: 0 };
    if (cardIndex) setTimeout(() => identifyZone(k), 0);
    else if (!PENDULUM.has(k)) { const fb = $("model-pick").value; if (fb) AR3D.summon(k, fb, now); else AR3D.summonLabel(k, "?", now, "índice de cartas não carregado"); }
  } else if (old && !now) { if (idState[k]) clearTimeout(idState[k].timer); track[k].card = null; track[k].pos = null; dropCard(k); AR3D.remove(k); }
  else if (old && now && !PENDULUM.has(k)) { const p = cardPosition(k) || now; track[k].pos = p; AR3D.setPosition(k, p); }
  for (const id of ["btn-attack", "btn-damage", "btn-destroy"]) $(id).disabled = AR3D.liveCount() === 0 && !now;
}
$("btn-attack").addEventListener("click", () => window.AR3D && AR3D.action("Attack"));
$("btn-damage").addEventListener("click", () => window.AR3D && AR3D.action("Damage"));
$("btn-destroy").addEventListener("click", () => window.AR3D && AR3D.action("Destroy"));

// ---------- desenho ----------
function viewMap() {
  const W = overlay.clientWidth, H = overlay.clientHeight;
  const s = Math.max(W / proc.width, H / proc.height);
  return { s, ox: (W - proc.width * s) / 2, oy: (H - proc.height * s) / 2 };
}
function P(vm, p) { return [vm.ox + p[0] * vm.s, vm.oy + p[1] * vm.s]; }

function drawHologram(z, pos, t, vm) {
  const q = z.quad.map((p) => P(vm, p)), c = P(vm, z.center);
  const w = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]);
  const isDef = pos === "DEF", h = w * (isDef ? 0.9 : 1.6);
  const born = Math.min(1, (performance.now() - (z.since || 0)) / 600);     // animação de entrada
  const col = isDef ? "60,140,255" : "54,194,255";
  // base brilhante
  const g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], w * 0.7);
  g.addColorStop(0, `rgba(${col},${0.55 * born})`); g.addColorStop(1, `rgba(${col},0)`);
  ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(c[0], c[1], w * 0.7, w * 0.28, 0, 0, Math.PI * 2); ctx.fill();
  // feixe vertical
  const top = c[1] - h * born;
  const lg = ctx.createLinearGradient(0, c[1], 0, top);
  lg.addColorStop(0, `rgba(${col},0.45)`); lg.addColorStop(1, `rgba(${col},0)`);
  ctx.fillStyle = lg; ctx.fillRect(c[0] - w * 0.18, top, w * 0.36, c[1] - top);
  // cristal flutuante (marcador provisório do monstro)
  const cy = top + Math.sin(t / 500) * w * 0.05, r = w * (isDef ? 0.26 : 0.34), a = t / 900;
  ctx.save(); ctx.translate(c[0], cy);
  ctx.beginPath();
  for (let i = 0; i < 4; i++) { const ang = a + (i * Math.PI) / 2; ctx.lineTo(Math.cos(ang) * r, Math.sin(ang) * r * 0.35); }
  ctx.closePath(); ctx.fillStyle = `rgba(${col},0.25)`; ctx.fill();
  ctx.strokeStyle = `rgba(200,240,255,0.9)`; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, -r * 1.1); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r * 0.35); ctx.lineTo(0, r * 1.1);
  ctx.lineTo(Math.cos(a + Math.PI) * r, Math.sin(a + Math.PI) * r * 0.35); ctx.closePath(); ctx.stroke();
  ctx.restore();
  // etiqueta
  ctx.font = `700 ${Math.max(11, w * 0.16)}px system-ui, sans-serif`; ctx.textAlign = "center";
  ctx.fillStyle = "#000a"; ctx.fillText(isDef ? "DEF" : "ATQ", c[0] + 1, top - r * 1.3 + 1);
  ctx.fillStyle = isDef ? "#9cc4ff" : "#bfeaff"; ctx.fillText(isDef ? "DEF" : "ATQ", c[0], top - r * 1.3);
}

function drawPanel(z, t, vm) {
  const c = P(vm, z.center), q = z.quad.map((p) => P(vm, p));
  const w = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) * 0.7, h = w * 1.2;
  const born = Math.min(1, (performance.now() - (z.since || 0)) / 500);
  ctx.save(); ctx.globalAlpha = 0.85 * born;
  ctx.fillStyle = "rgba(40,200,160,0.22)"; ctx.strokeStyle = "rgba(120,255,210,0.9)"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.rect(c[0] - w / 2, c[1] - h * born - w * 0.1, w, h * born); ctx.fill(); ctx.stroke();
  const shine = ((t / 1200) % 1) * h;
  ctx.fillStyle = "rgba(255,255,255,0.18)"; ctx.fillRect(c[0] - w / 2, c[1] - h - w * 0.1 + shine, w, 4);
  ctx.restore();
}

// Modo óculos (caixa de celular tipo Cardboard, celular deitado): a imagem que estaria no centro da tela vai para
// as duas metades (olho esquerdo/direito), com a câmera e os monstros na mesma escala. Toque na tela para sair.
// ?olhos=N desloca as duas imagens N% da largura para ajustar à distância entre os olhos.
let headset = false;
const EYE_SHIFT = parseFloat(new URLSearchParams(location.search).get("olhos") || "0") / 100;
function setHeadset(on) {
  headset = on; $("sbs").hidden = !on; document.body.classList.toggle("headset", on);
  $("btn-headset").textContent = on ? "Sair do modo óculos" : "Modo óculos";
  if (on) { setMenu(false); try { document.documentElement.requestFullscreen && document.documentElement.requestFullscreen(); screen.orientation && screen.orientation.lock && screen.orientation.lock("landscape").catch(() => {}); } catch (e) {} }
}
$("btn-headset").addEventListener("click", () => setHeadset(!headset));
$("sbs").addEventListener("click", () => setHeadset(false));
function drawHeadset() {
  const c = $("sbs"), SW = c.clientWidth, SH = c.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  if (c.width !== Math.round(SW * dpr)) { c.width = Math.round(SW * dpr); c.height = Math.round(SH * dpr); }
  const g = c.getContext("2d"), vw = video.videoWidth, vh = video.videoHeight;
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = "#000"; g.fillRect(0, 0, SW, SH);
  if (!vw) return;
  // mesmo recorte que a tela mostra (object-fit: cover); cada olho recebe a metade central dele
  const sc = Math.max(SW / vw, SH / vh), visW = SW / sc, visH = SH / sc, y0 = (vh - visH) / 2;
  const three = $("three"), tx = three.width / vw, ty = three.height / vh;
  for (let eye = 0; eye < 2; eye++) {
    const x0 = (vw - visW) / 2 + visW / 4 + (eye ? -1 : 1) * EYE_SHIFT * visW;
    g.drawImage(video, x0, y0, visW / 2, visH, eye * SW / 2, 0, SW / 2, SH);
    if (three.width) g.drawImage(three, x0 * tx, y0 * ty, (visW / 2) * tx, visH * ty, eye * SW / 2, 0, SW / 2, SH);
  }
  g.fillStyle = "#000"; g.fillRect(SW / 2 - 1, 0, 2, SH);
}
function loop(t) {
  requestAnimationFrame(loop);
  if (headset) drawHeadset();
  const W = overlay.clientWidth, H = overlay.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  if (overlay.width !== Math.round(W * dpr)) { overlay.width = Math.round(W * dpr); overlay.height = Math.round(H * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  if (vf && cvReady && proc.width) {
    const vm = viewMap(), { H } = vfH();
    ctx.lineWidth = 2;
    for (let rr = -1; rr < 2; rr++) for (let k = 0; k < 7; k++) {
      if (rr === -1 && k !== 2 && k !== 4) continue;                   // fileira do meio: só as 2 Zonas de Monstro Extra
      const q = [[k - 0.43, rr - 0.43], [k + 0.43, rr - 0.43], [k + 0.43, rr + 0.43], [k - 0.43, rr + 0.43]].map(([x, y]) => P(vm, applyH(H, x, y)));
      ctx.strokeStyle = rr === -1 ? "rgba(120,160,255,0.95)" : rr === 0 ? "rgba(255,170,80,0.95)" : "rgba(80,230,200,0.95)";
      ctx.beginPath(); q.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.stroke();
    }
    const o = [[-0.6, -1.6], [6.6, -1.6], [6.6, 1.6], [-0.6, 1.6]].map(([x, y]) => P(vm, applyH(H, x, y)));
    ctx.strokeStyle = "rgba(61,220,132,0.9)"; ctx.beginPath(); o.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.stroke();
  }
  if (!reg || !cvReady) return;
  if (t - lastProc > 110) {                 // ~9 leituras por segundo
    const t0 = performance.now(); processFrame(); const dt = performance.now() - t0;
    fps = 0.8 * fps + 0.2 * (1000 / Math.max(110, t - lastProc)); lastProc = t;
    if (lost < 3 && (!processFrame.lastMsg || t - processFrame.lastMsg > 1000)) { processFrame.lastMsg = t; setStatus(`Cadastrado · leitura ${dt.toFixed(0)} ms/quadro · ${fps.toFixed(1)} leituras/s${fixedCam ? " · câmera parada" : ""}`, "ok"); }
  }
  const vm = viewMap();
  for (const [k, z] of Object.entries(curZones)) {
    if (showZones) {
      const q = z.quad.map((p) => P(vm, p));
      ctx.strokeStyle = track[k].state ? "rgba(61,220,132,0.9)" : "rgba(61,220,132,0.35)"; ctx.lineWidth = 1.5;
      ctx.beginPath(); q.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.stroke();
    }
  }
  for (const [k, z] of Object.entries(curZones)) {
    const st = track[k].state; if (!st) continue;
    z.since = track[k].since;
    if (summonZone(k)) { if (!window.AR3D) drawHologram(z, st, t, vm); }
    else if (k.startsWith("ST_") || k === "FIELD") drawPanel(z, t, vm);
  }
}
