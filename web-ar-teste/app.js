/* Teste de AR na mesa (v1.10: visão em segundo plano + giroscópio)
 * Antes (v0.1): câmera ao vivo → cadastro da metade do jogador → ocupação/posição por zona
 * → hologramas provisórios. Câmera parada (suporte). Sem identificação da carta nesta versão. */
"use strict";
const $ = (id) => document.getElementById(id);
const video = $("video"), overlay = $("overlay"), ctx = overlay.getContext("2d");
const proc = document.createElement("canvas"), pctx = proc.getContext("2d", { willReadFrequently: true });
const PROC_W = 800;                 // resolução de processamento (largura)

let cvReady = false, camReady = false, showZones = true;
let reg = null;                     // resultado do cadastro (zonas no quadro do cadastro)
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
    setStatus(camReady ? "Pronto. Com a sua metade vazia, toque em Analisar tapete." + (Gyro.why() ? " Giroscópio: " + Gyro.why() : " Giroscópio ok.") : "Visão computacional pronta. Abra a câmera.", "ok");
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

let nativeFov = 0;                  // > 0: câmera do app (FOV medido pelo Camera2 da lente aberta)
async function openCamera(deviceId) {
  if (stream) for (const t of stream.getTracks()) t.stop();
  if (!deviceId && typeof NativeCam !== "undefined" && NativeCam.has()) {
    try {
      stream = await NativeCam.start();
      video.srcObject = stream; await video.play();
      camReady = true; nativeFov = NativeCam.fov();
      showNativeTrack();
      $("lens-box").hidden = true; $("zoom-box").hidden = true; $("cam-pick").hidden = true;
      applyFov();
      setStatus("Câmera do app: " + NativeCam.info(), "ok");
      return;
    } catch (e) { nativeFov = 0; console.warn("câmera do app", e); setStatus("Câmera do app falhou (" + e.message + "); usando a do navegador.", "warn"); }
  }
  const video_c = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: "environment" } };
  stream = await navigator.mediaDevices.getUserMedia({ video: { ...video_c, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  video.srcObject = stream; await video.play();
  camReady = true;
  await refreshCameraUI();
}

// ---------- rastreio nativo (app 0.7+) ----------
// O app mede a pose em cada quadro da câmera e a manda junto do JPEG. A tela mostra o próprio canvas desse quadro e a grade e os
// monstros recebem a pose DELE (sem vídeo ao vivo, desenho síncrono, rastreador rápido ou giroscópio). A visão em JS continua
// lendo as casas e as cartas, com a mesma pose. ?nativo=0 ou o botão do Menu voltam ao rastreio da página.
let ntrackOn = !/[?&]nativo=0/.test(location.search), grabbedId = 0;
let nEpoch = Date.now() % 1000000000;      // o app mantém o rastreio quando a página recarrega: a época não pode repetir
const ntrack = () => nativeFov > 0 && ntrackOn && NativeCam.canTrack();
function showNativeTrack() {
  const b = $("btn-ntrack"), c = NativeCam.canvas();
  b.hidden = !(nativeFov > 0 && NativeCam.canTrack());
  b.textContent = "Rastreio nativo: " + (ntrackOn ? "ligado" : "desligado");
  if (!c) return;
  // app 0.8+: o próprio app desenha o vídeo (modo óculos precisa da imagem na página)
  const direct = !!(NativeCam.setDirect && NativeCam.setDirect(ntrack() && !headset));
  if (!ntrack() || direct) { c.remove(); return; }
  c.id = "native-view"; c.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;";
  if (!c.isConnected) video.insertAdjacentElement("afterend", c);
}
/** Quadro novo do app, já desenhado no canvas: aplica a pose dele e entrega o mesmo quadro à visão. */
function onNativeFrame(p, kind) {                              // kind: "show" (só a tela), "vision" (só a imagem) ou ambos
  if (!ntrack() || !reg || !cvReady) return;
  const measured = p.epoch === nEpoch && p.state === 2;
  if (kind !== "vision") {
    if (measured && !fixedCam) {
      if (calm.reg !== reg) calm = { reg };
      Hcur = NativeCam.steady(calm, [reg.zones.FIELD.quad[0], reg.zones.GY.quad[1], reg.zones.MAIN_DECK.quad[2], reg.zones.EXTRA_DECK.quad[3]], p.H);
      curZones = {};
      for (const [k, z] of Object.entries(reg.zones)) curZones[k] = { ...z, quad: z.quad.map((q) => apH(Hcur, q)), center: apH(Hcur, z.center) };
      if (window.AR3D) AR3D.updatePose(mul3(Hcur, reg.H));
    } else if (!measured) calm = { reg };
  }
  if (kind !== "show") pumpVision(performance.now(), { ext: measured ? { H: p.H, inliers: p.inliers } : null });
}
let calm = {};
if (typeof NativeCam !== "undefined") NativeCam.onPose(onNativeFrame);
$("btn-ntrack").addEventListener("click", () => {
  ntrackOn = !ntrackOn; if (!ntrackOn) YgoApp.trackStop();
  showNativeTrack(); needReregister("Rastreio trocado.");
});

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
  const base = nativeFov || ($("cam-lens").value === "ultra" ? HFOV_ULTRA : HFOV_MAIN);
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
    Gyro.start(); watchVideoFrames();                         // giroscópio e horário de cada quadro do vídeo
    startTiltSensor();                                       // a inclinação ajuda o "Analisar tapete" com o celular baixo
    setStatus(cvReady ? "Pronto. Com a sua metade vazia, toque em Analisar tapete." : "Câmera ok. Aguardando a visão computacional…", cvReady ? "ok" : "warn");
    setTimeout(() => { if (cvReady && !reg) setStatus("Pronto. Com a sua metade vazia, toque em Analisar tapete. Giroscópio: " + (Gyro.why() || "ok"), Gyro.why() ? "warn" : "ok"); }, 1500);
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
  $("btn-rec").disabled = !camReady;
  $("btn-vf").disabled = !(cvReady && camReady);
  $("btn-reg").textContent = reg ? "Analisar tapete de novo" : "Analisar tapete";
}

function grabFrame() {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw) return null;
  proc.width = PROC_W; proc.height = Math.round((PROC_W * vh) / vw);
  const np = ntrack() ? NativeCam.pose() : null;
  if (np) { grabbedId = np.id; YgoApp.trackHold(np.id); }      // o app guarda ESTE quadro como possível referência
  pctx.drawImage(np ? NativeCam.canvas() : video, 0, 0, proc.width, proc.height);
  return cv.imread(proc);
}

// ---------- cadastro ----------
// Aplica um cadastro (automático ou marcado à mão) usando o quadro m.
function applyRegistration(m, r, dt) {
  reg = r; empty = {}; curZones = r.zones;
  setPitchMM(fieldPitchMM(r));                 // tamanho real das casas (o tapete do responsável é maior que o padrão)
  console.log("passo das casas (mm):", PITCH_MM.map(Math.round).join(" × ")); Hcur = [1, 0, 0, 0, 1, 0, 0, 0, 1]; lost = 0; smoothPts = null;
  lastHg = mul3([1, 0, 0, 0, 1, 0, 0, 0, 1], r.H); lastVis = null; lastSentT = 0;
  for (const k of Object.keys(r.zones)) { if (idState[k]) clearTimeout(idState[k].timer); track[k] = { state: null, pend: null, n: 0 }; }
  sendRegistration(m, r);                      // a visão (rastreio, casas, cartas) roda no worker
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
// Gravação de diagnóstico: o que a visão recebeu (quadros de 800 px), o que respondeu, o cadastro e o sensor de
// orientação, num arquivo .json para reproduzir no PC exatamente o que aconteceu no celular.
const Diag = { on: false, reg: null, frames: [], ids: [], events: [], raf: [], crops: 0, t0: 0 };
// Travamentos: tarefas longas da página (> 50 ms) e intervalo entre quadros da tela; vão no .json para comparar app × navegador
const LongTasks = [];
try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { LongTasks.push([Math.round(e.startTime), Math.round(e.duration)]); if (LongTasks.length > 600) LongTasks.shift(); } }).observe({ entryTypes: ["longtask"] }); } catch (e) { /* sem suporte */ }
let lastRaf = 0;
const pctl = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
function perfSummary() {
  const r = Diag.raf, lt = LongTasks.filter((x) => x[0] >= Diag.t0);
  return { telaQuadros: r.length, telaP50: pctl(r, 0.5), telaP95: pctl(r, 0.95), telaMax: r.length ? Math.max(...r) : 0, telaMais50ms: r.filter((x) => x > 50).length, telaMais100ms: r.filter((x) => x > 100).length,
    tarefasLongas: lt.length, tarefasLongasMsTotal: lt.reduce((s, x) => s + x[1], 0), tarefasLongasMax: lt.length ? Math.max(...lt.map((x) => x[1])) : 0, tarefasLongasLista: lt.slice(0, 80) };
}
const diagJpeg = (src, w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").drawImage(src, 0, 0, w, h); return c.toDataURL("image/jpeg", 0.6); };
// Plataforma: com ARCore (Android) o navegador oferece WebXR "immersive-ar" → mostra o modo XR. Sem ARCore e no
// iPhone (o Safari não tem WebXR AR; ARKit não é acessível pela web) fica o rastreio próprio, que é o mesmo em todos.
const AR_PLATFORM = { xr: false, ios: /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) };
(async () => {
  try { AR_PLATFORM.xr = !!(navigator.xr && (await navigator.xr.isSessionSupported("immersive-ar"))); } catch (e) { AR_PLATFORM.xr = false; }
  const a = $("xr-link"); if (a) a.style.display = AR_PLATFORM.xr ? "" : "none";
})();
$("btn-rec").addEventListener("click", () => {
  if (Diag.on) return;
  Diag.on = true; Diag.frames = []; Diag.ids = []; Diag.events = []; Diag.raf = []; Diag.crops = 0; Diag.t0 = performance.now(); Gyro.record(true);
  $("btn-rec").textContent = "Gravando… mexa como no jogo";
  setTimeout(() => {
    Diag.on = false; const gyro = Gyro.record(false);
    const data = { v: document.title, ua: navigator.userAgent, video: [video.videoWidth, video.videoHeight], fov: applyFov(), pitch: PITCH_MM, reg: Diag.reg, frames: Diag.frames, ids: Diag.ids, events: Diag.events, perf: perfSummary(), ar3d: window.AR3D && AR3D.timeline ? AR3D.timeline() : null, gyro, gyroVariant: Gyro.variant(), why: Gyro.why(), sync: SyncView.dump(), fast: fastInfo(), native: (() => { try { return NativeCam.has() ? NativeCam.info() : null; } catch (e) { return null; } })() };
    const d = new Date(), name = `diagnostico-${d.getHours()}h${String(d.getMinutes()).padStart(2, "0")}.json`;
    // no app Android (WebView) o download por link não funciona: o app salva em Downloads
    if (window.YgoApp && YgoApp.saveText) { const ok = YgoApp.saveText(name, JSON.stringify(data)); setStatus(ok ? `Diagnóstico salvo em Downloads/${name}` : "Falha ao salvar o diagnóstico.", ok ? "ok" : "bad"); }
    else { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" })); a.download = name; a.click(); }
    $("btn-rec").textContent = `Gravar diagnóstico (20 s) — salvo (${Diag.frames.length} quadros)`;
  }, 20000);
});
$("btn-save").addEventListener("click", () => {
  const c = document.createElement("canvas"); c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext("2d").drawImage(video, 0, 0);
  const a = document.createElement("a"); a.download = `quadro-${Date.now()}.jpg`; a.href = c.toDataURL("image/jpeg", 0.92); a.click();
  setStatus("Foto salva. Mande para análise se o cadastro estiver falhando.", "ok");
});

// ---------- leitura por quadro (visão em segundo plano: vision-worker.js) ----------
function apH(h, p) { const w = h[6] * p[0] + h[7] * p[1] + h[8]; return [(h[0] * p[0] + h[1] * p[1] + h[2]) / w, (h[3] * p[0] + h[4] * p[1] + h[5]) / w]; }
function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}
const STILL_MAX = 14;               // variação média máxima (0–255) entre leituras para considerar a zona parada
const PROC_MS = 100;                // intervalo mínimo entre leituras (o worker ainda limita: um quadro por vez)
let smoothPts = null;

// Quadro mostrado na tela: o requestVideoFrameCallback diz quando cada quadro foi capturado. A grade e os monstros
// usam a orientação do giroscópio NESSE instante (não "agora"), senão andariam na frente do vídeo.
const LAT_MS = parseFloat(new URLSearchParams(location.search).get("lat") || "60");   // sem captureTime: atraso estimado
let shownT = 0, rvfcAt = 0;
function watchVideoFrames() {
  if (!video.requestVideoFrameCallback) return;
  const cb = (now, md) => {
    // câmera do app: o horário de captura vem junto do JPEG (o stream de canvas não tem captureTime)
    shownT = md.captureTime || NativeCam.captureT() || (md.expectedDisplayTime || now) - LAT_MS;
    // os dois rastreadores copiam o quadro AQUI, na mesma tarefa: o horário shownT é mesmo o do quadro copiado (pedido pelo
    // ciclo de desenho podia pegar o quadro seguinte com o horário do anterior)
    rvfcAt = now; if (!ntrack()) { SyncView.pushFrame(shownT); pumpFast(shownT); if (reg && cvReady) pumpVision(performance.now()); } video.requestVideoFrameCallback(cb);
  };
  video.requestVideoFrameCallback(cb);
}
const frameT = () => shownT || performance.now() - LAT_MS;

// ---------- rastreador rápido (fast-track.js) ----------
// Uma pose por quadro do vídeo, poucos ms depois dele: movimento quadro a quadro somado à última pose completa da visão.
// "?rapido=0" desliga (comparar no aparelho). Se o worker falhar, o app segue só com a visão completa, como antes.
const FAST_W = PROC_W / 2, FAST_ON = !/[?&]rapido=0/.test(location.search);
let fastReady = false, fastBusy = 0, fusedAt = 0;
const fastSt = { n: 0, ok: 0, skipped: 0, lat: [], ms: [] };
const fast = FAST_ON ? new Worker("fast-track.js?v=1.49") : null;
if (fast) {
  fast.onmessage = (e) => {
    const m = e.data;
    if (m.type === "init") { fastReady = true; return; }
    if (m.type !== "pose") return;
    fastBusy = 0; fastSt.n++;
    if (m.error) console.warn("rastreador rápido:", m.error);
    if (m.ms != null) { fastSt.ms.push(m.ms); if (fastSt.ms.length > 120) fastSt.ms.shift(); }
    if (!m.H || !reg || !regSent || fixedCam || trackLost) return;
    fusedAt = performance.now(); fastSt.ok++; fastSt.lat.push(performance.now() - m.tf); if (fastSt.lat.length > 120) fastSt.lat.shift();
    SyncView.pushPose(m.tf, m.H);
    if (!visPose || m.tf > visPose.q) visPose = { H: m.H, q: m.tf };     // modo ao vivo (desenho síncrono desligado)
  };
  fast.onerror = (e) => { fastReady = false; console.error("rastreador rápido", e.message); };
}
async function pumpFast(tf) {
  if (!fast || !fastReady || !reg || !regSent || fixedCam || !video.videoWidth) return;
  if (fastBusy && performance.now() - fastBusy < 1000) { fastSt.skipped++; return; }   // um quadro por vez: sem fila
  fastBusy = performance.now();
  let bmp;
  try { bmp = await createImageBitmap(video, { resizeWidth: FAST_W, resizeHeight: Math.round((FAST_W * video.videoHeight) / video.videoWidth), resizeQuality: "medium" }); } catch (e) { fastBusy = 0; return; }
  fast.postMessage({ type: "frame", tf, bmp }, [bmp]);
}
const fastInfo = () => ({ on: FAST_ON, ready: fastReady, quadros: fastSt.n, comPose: fastSt.ok, pulados: fastSt.skipped,
  latP50: Math.round(pctl(fastSt.lat, 0.5)), latP90: Math.round(pctl(fastSt.lat, 0.9)), msP50: Math.round(pctl(fastSt.ms, 0.5)), msP90: Math.round(pctl(fastSt.ms, 0.9)) });

// ---------- worker ----------
const vision = new Worker("vision-worker.js?v=1.49");
let visionReady = false, visionBusy = false, frameSeq = 0, lastSentT = 0, visPose = null;
const idWait = {};                  // zona -> resolve da identificação pedida
// 3º worker da visão (mesmo arquivo): confere ATK/DEF de TODAS as casas com monstro no mesmo quadro. No worker do rastreio só
// cabia uma casa por ciclo (19h07/19h08: ~4 leituras/s para 6 casas). ?pos=0 volta ao rodízio antigo.
const posWorker = new URLSearchParams(location.search).get("pos") === "0" ? null : new Worker("vision-worker.js?v=1.49&papel=pos");
let posReady = false, posFrame = null, posSweep = 0, posCopyT = 0;      // no app, ATK/DEF a cada 350 ms: sobra processador para o rastreio
const posKs = () => Object.keys(track).filter((k) => summonZone(k) && !PENDULUM.has(k) && track[k].state && track[k].pos);
function posOff(why) { posReady = false; posSweep = 0; console.warn("worker de posição indisponível", why); }
if (posWorker) {
  posWorker.onmessage = (e) => {
    const m = e.data;
    if (m.error) { posOff(m.error); return; }
    if (m.type === "register") posReady = true;
    else if (m.type === "posAll") posSweep = 0;
    else if (m.type === "findCard") { if (Diag.on) Diag.events.push({ t: Math.round(performance.now()), ev: "pedido-pos", k: m.k, ms: posSweep ? Math.round(performance.now() - posSweep) : null, achou: !!m.found }); onFoundCard(m); }
  };
  posWorker.onerror = (e) => posOff(e.message);
  posWorker.postMessage({ type: "init" });
}
function sweepPositions(m, id) {
  const f = posFrame; if (!f || f.id !== id) return;
  posFrame = null;
  const ks = m.ok && m.trusted ? posKs() : [];
  if (!posReady || posSweep || !ks.length) { f.bmp.close(); return; }
  posSweep = performance.now();
  posWorker.postMessage({ type: "posAll", bmp: f.bmp, Hg: m.Hg, tg: m.tg, obsOK: m.obsOK, ks }, [f.bmp]);
}
vision.onmessage = (e) => {
  const m = e.data;
  if (m.error) console.warn("visão:", m.type, m.error, m.stack || "");
  if (m.type === "init") { visionReady = true; if (!m.hasIndex) console.warn("visão: sem índice de cartas"); updateButtons(); }
  else if (m.type === "register" && !m.error) { regSent = true; scanInitialCards(); }
  else if (m.type === "scanInit" && !m.error) onInitialCards(m);
  else if (m.type === "pose") { if (reg && regSent && !ntrack()) {
    // com o rastreador rápido entregando, a pose completa (150–200 ms velha) só reancora; sozinha, entra na tela como antes
    if (!(performance.now() - fusedAt < 400)) SyncView.pushPose(m.tf, m.H);
    if (fast) fast.postMessage({ type: "full", tf: m.tf, H: m.H });
  } }
  else if (m.type === "frame") { visionBusy = false; if (!m.error) { onVision(m); sweepPositions(m, m.id); } }
  else if (m.type === "identify") onIdentified(m);
  else if (m.type === "idPrep") onIdPrep(m);
  else if (m.type === "findCard") { if (m.purpose === "gone") goneBusy = false; if (m.purpose === "pos") { if (Diag.on) Diag.events.push({ t: Math.round(performance.now()), ev: "pedido-pos", k: m.k, ms: posBusy ? Math.round(performance.now() - posBusy) : null, achou: !!m.found }); posBusy = 0; } onFoundCard(m); }
};
vision.onerror = (e) => { console.error("worker", e.message); setStatus("Erro na visão em segundo plano: " + e.message, "bad"); };
vision.postMessage({ type: "init" });
// 2º worker (mesmo arquivo), só para comparar a arte das cartas: identificar no worker da visão parava o rastreio de 1 a 4,4 s
// (diagnósticos 21h43/21h44). Até ele carregar, ou se falhar, a identificação volta para o worker da visão (como antes).
const idWorker = new Worker("vision-worker.js?v=1.49&papel=id");
let idReady = false;
const idBmp = {};                   // zona -> quadro capturado para a identificação, esperando a preparação
idWorker.onmessage = (e) => {
  const m = e.data;
  if (m.type === "init") { idReady = !m.error && m.hasIndex; if (!idReady) console.warn("worker de identificação indisponível", m.error || "sem índice"); return; }
  if (m.type !== "idRun") return;
  if (m.error) { console.warn("identificação:", m.error); onIdentified({ k: m.k, ok: false, error: m.error }); return; }
  onIdentified(m);
};
idWorker.onerror = (e) => { idReady = false; console.error("worker id", e.message); };
idWorker.postMessage({ type: "init" });
function onIdPrep(m) {
  const bmp = idBmp[m.k]; delete idBmp[m.k];
  if (!bmp) return;
  if (m.error || !m.job || !idReady) { bmp.close(); if (m.error) onIdentified({ k: m.k, ok: false, error: m.error }); return; }
  m.job.seq = m.seq;
  idWorker.postMessage({ type: "idRun", job: m.job, bmp }, [bmp]);
}
let regSent = false;
function sendRegistration(m, r) {
  regSent = false; visPose = null; visionBusy = false; SyncView.reset();
  if (ntrack()) YgoApp.trackStart(grabbedId, ++nEpoch);
  posReady = false; posSweep = 0;
  const img = new ImageData(new Uint8ClampedArray(m.data), m.cols, m.rows);
  createImageBitmap(img).then((bmp) => {
    const plain = { H: r.H, sPx: r.sPx, lPx: r.lPx, virtual: !!r.virtual, zones: {} };
    for (const [k, z] of Object.entries(r.zones)) plain.zones[k] = { k: z.k, rr: z.rr, quad: z.quad, center: z.center, extra: !!z.extra };
    try { Diag.reg = { jpg: diagJpeg(bmp, bmp.width, bmp.height), reg: plain, t: performance.now() }; } catch (e) { /* só diagnóstico */ }
    if (posWorker) createImageBitmap(img).then((b) => posWorker.postMessage({ type: "register", bmp: b, reg: plain, pitch: PITCH_MM, hfov: applyFov() }, [b]));
    vision.postMessage({ type: "register", bmp, reg: plain, pitch: PITCH_MM, hfov: applyFov() }, [bmp]);
    if (fast) { fastBusy = 0; fast.postMessage({ type: "reset", H: [1, 0, 0, 0, 1, 0, 0, 0, 1], field: [plain.zones.FIELD.quad[0], plain.zones.GY.quad[1], plain.zones.MAIN_DECK.quad[2], plain.zones.EXTRA_DECK.quad[3]] }); }
    vision.postMessage({ type: "fixedCam", on: fixedCam });
  });
}
// Cartas que já estavam na mesa no cadastro: o worker confere (borda + arte) e devolve as casas ocupadas.
async function scanInitialCards() {
  if (!video.videoWidth) return;
  let bmp; try { bmp = await createImageBitmap(video); } catch (e) { return; }
  if (posWorker) try { const b = await createImageBitmap(bmp); posWorker.postMessage({ type: "scanInit", bmp: b }, [b]); } catch (e) { posOff(e.message); }
  vision.postMessage({ type: "scanInit", bmp }, [bmp]);
}
function onInitialCards(m) {
  console.log("cartas no cadastro:", JSON.stringify(m.cards), m.dbg || "");
  for (const c of m.cards || []) {
    const t = track[c.k]; if (!t || t.state) continue;
    const st = c.def ? "DEF" : "ATK";
    t.state = st; t.since = performance.now(); t.pend = null; t.n = 0;
    onZoneChange(c.k, null, st);
  }
  if (m.cards && m.cards.length) setStatus(`Cartas já na mesa: ${m.cards.map((c) => c.best.name).join(", ")}.`, "ok");
}
async function pumpVision(t, nat) {
  if (ntrack() && !nat) return;                              // com rastreio nativo, só quadros que chegam com a pose
  if (!reg || !visionReady || !regSent || visionBusy || t - lastProc < PROC_MS || !video.videoWidth) return;
  visionBusy = true; lastProc = t;
  const tf = nat ? performance.now() : frameT(), w = PROC_W, h = Math.round((PROC_W * video.videoHeight) / video.videoWidth);
  let bmp;
  try { bmp = await createImageBitmap(nat ? NativeCam.canvas() : video, { resizeWidth: w, resizeHeight: h, resizeQuality: "medium" }); } catch (e) { visionBusy = false; return; }   // o canvas é copiado já na chamada: mesmo quadro da pose
  // previsão do giroscópio do último quadro enviado até este (ponto de partida do fluxo óptico)
  const Hgyro = !nat && lastSentT ? Gyro.between(lastSentT, tf, w, h, applyFov()) : null;
  const states = {}; for (const [k, s] of Object.entries(track)) states[k] = s.state;
  if (Diag.on) try { Diag.frames.push({ t: Math.round(tf), jpg: diagJpeg(bmp, w, h), Hgyro, states }); } catch (e) { /* só diagnóstico */ }
  if (posReady && !posSweep && !posFrame && posKs().length && (!ntrack() || t - posCopyT >= 350)) try { posCopyT = t; posFrame = { id: frameSeq + 1, bmp: await createImageBitmap(bmp) }; } catch (e) { /* sem cópia: fica para o próximo quadro */ }
  vision.postMessage({ type: "frame", id: ++frameSeq, bmp, Hgyro, ext: nat ? nat.ext : undefined, states, tf, preps: prepQ.splice(0) }, [bmp]);
  vision.lastT = tf;
}

// Mesa lisa ou suporte: "Câmera parada" não roda o rastreador; a grade fica exatamente onde foi fixada.
let fixedCam = store.get("camParada") === "1";
// Desenho síncrono: desligado -> equilibrado -> rápido -> estável -> desligado (o que mais combina com o aparelho se vê testando)
const SYNC_MODES = ["off", "equilibrado", "rapido", "estavel"];
function applySync(m) { if (m === "off" || !SYNC_MODES.includes(m)) SyncView.setEnabled(false); else { SyncView.setMode(m); SyncView.setEnabled(true); } }
function showSync() { $("btn-sync").textContent = "Desenho síncrono: " + (SyncView.isEnabled() ? SyncView.modeLabel() : "desligado"); }
$("btn-sync").addEventListener("click", () => {
  const cur = SyncView.isEnabled() ? SyncView.getMode() : "off", nx = SYNC_MODES[(SYNC_MODES.indexOf(cur) + 1) % SYNC_MODES.length];
  applySync(nx); store.set("sync2", nx); showSync();
});
SyncView.init(video); applySync(store.get("sync2") || "equilibrado"); showSync();
function showFixedCam() { $("btn-fixcam").textContent = "Câmera parada: " + (fixedCam ? "ligada" : "desligada"); }
showFixedCam();
$("btn-fixcam").addEventListener("click", () => {
  fixedCam = !fixedCam; store.set("camParada", fixedCam ? "1" : "0"); showFixedCam();
  vision.postMessage({ type: "fixedCam", on: fixedCam });
  setStatus(fixedCam ? "Câmera parada: a grade não se mexe mais. Desligue se for mover o celular." : "Câmera parada desligada: a grade volta a seguir o tapete.", "ok");
});

let rejected = 0, lastVis = null, heldRun = 0, trackLost = false, goneBusy = false;
function onVision(m) {
  if (!reg) return;                 // resposta de um quadro pedido antes de o cadastro ser apagado
  const tf = vision.lastT;
  if (Diag.on && Diag.frames.length) { const f = Diag.frames[Diag.frames.length - 1]; if (!f.res) f.res = { ok: m.ok, H: m.H, held: m.held, flow: m.flow, inliers: m.inliers, rejected: m.rejected, lostN: m.lostN, zn: m.zn, T: m.T, obs: m.obs }; }
  if (!m.ok) {
    lost++;
    if (lost >= 3) setStatus("Perdi o tapete de vista — aponte a câmera de volta para a sua metade.", "warn");
    return;
  }
  lost = 0;
  if (m.rejected) {                                              // imagem ruim para ler casas: só a pose vale
    if (++rejected >= 12) setStatus("Imagem tremida/escura: segure o celular mais firme para ler as cartas.", "warn");
  } else rejected = 0;
  lastSentT = tf;
  heldRun = !fixedCam && m.held ? heldRun + 1 : 0;                // pose não medida neste quadro
  const lostNow = heldRun >= HELD_DIM;
  if (lostNow !== trackLost) { trackLost = lostNow; if (window.AR3D) AR3D.setDim(trackLost); }
  // conferência do giroscópio: a previsão desde a leitura anterior tem que chegar mais perto que "não mexer"
  if (lastVis && !ntrack() && !m.held && !m.rejected) {
    const ref = [reg.zones.FIELD.quad[0], reg.zones.GY.quad[1], reg.zones.MAIN_DECK.quad[2], reg.zones.EXTRA_DECK.quad[3]];
    Gyro.calibrate(lastVis.t, tf, lastVis.H, m.H, ref, proc.width, proc.height, applyFov());
  }
  lastVis = { H: m.H, t: tf };
  if (!visPose || tf >= visPose.q || m.held) visPose = { H: m.H, q: tf };
  lastHg = m.Hg;
  readZones = zonesFor(m.H);
  if (m.rejected) return;
  // PERSISTÊNCIA (zone-logic.js): perder o campo (celular virou, mão na frente, pose não medida) NÃO é tirar a carta; sumir exige
  // 4 leituras paradas e 0,8 s, e várias casas lendo vazia de uma vez = visão perdida. Ver o comentário do módulo.
  for (const [k, t] of Object.entries(track)) t.monster = !!(window.AR3D && AR3D.hasMonster(k));   // proteção de "visão perdida" só para casas com monstro
  const zr = ZoneLogic.step(track, m, performance.now(), summonZone, zoneSt);
  if (zr.skipped) return;
  const massEmpty = zr.massEmpty;
  for (const [k, t] of Object.entries(track)) {
    if (!t.state || !t.card || !summonZone(k) || PENDULUM.has(k) || m.obs[k] == null || idState[k] && idState[k].busy) continue;
    // v1.43: uma identificação por vez para as reconferências. Mão ou celular mexendo disparava todas as casas juntas e a carta
    // NOVA esperava na fila (15h33: até 3,1 s por resposta). Enquanto houver outra em andamento, a reconferência espera.
    const free = !Object.values(idState).some((s) => s && s.busy);
    if (ZoneLogic.reidStep(t, performance.now(), free, STILL_MAX)) { idState[k] = { tries: 0, reid: true, busy: true }; identifyZone(k); }
  }
  // Casa ocupada que desistiu da identificação (4 falhas): a carta continua lá e a vista pode ter melhorado (mão saiu, ângulo, foco).
  // Antes nunca mais tentava: o Shark Drake em M2 ficou ~20 s sem monstro com a carta na mesa (22h01).
  for (const [k, t] of Object.entries(track)) {
    const id = idState[k];
    if (!t.state || t.card || !summonZone(k) || m.obs[k] == null || !id || !id.gaveUp || id.busy || (id.rounds || 0) >= (PENDULUM.has(k) ? PEND_ROUNDS : ID_RETRY_ROUNDS)) continue;
    if (t.mot >= STILL_MAX || performance.now() - id.gaveUp < ID_RETRY_MS[id.gaveFound ? 0 : 1]) continue;
    idState[k] = { tries: 0, rounds: (id.rounds || 0) + 1, vote: id.vote };
    identifyZone(k);
  }
  for (const c of zr.changes) { if (Diag.on) Diag.events.push({ t: Math.round(performance.now()), ev: "zona", k: c.k, de: c.old, para: c.now }); onZoneChange(c.k, c.old, c.now); }
  // Remoção rápida: a leitura da casa diz "vazia" para uma casa com monstro -> confere já se há carta (diferença com a casa
  // vazia), sem esperar o rodízio de checkPositions (5 monstros = 1,25 s por casa). Mão se mexendo na casa: espera.
  const tNow = performance.now();
  for (const [k, key] of Object.entries(m.obs)) {
    const t = track[k];
    if (key != null) { t.goneN = 0; t.emptyN = 0; continue; }
    t.emptyN = (t.emptyN || 0) + 1;
    // 2 leituras "vazia" seguidas e no máximo 1 pedido na fila (cada um custa ~100 ms no worker do celular)
    if (t.state && t.pos && summonZone(k) && t.emptyN >= 3 && !massEmpty && !(t.mot >= STILL_MAX) && !goneBusy && tNow - (t.goneAsk || 0) > 200) { t.goneAsk = tNow; goneBusy = true; vision.postMessage({ type: "findCard", k, purpose: "gone" }); }
  }
  checkPositions();
  const nowT = performance.now(); fps = 0.8 * fps + 0.2 * (1000 / Math.max(PROC_MS, nowT - (onVision.lastT || nowT - 1000))); onVision.lastT = nowT;
  if (trackLost) setStatus("Rastreio perdido: recuperando o tapete… (aponte para o campo)", "warn");
  else if (lost < 3 && (!onVision.lastMsg || nowT - onVision.lastMsg > 1000)) {
    onVision.lastMsg = nowT;
    const ms = m.T ? Math.round((m.T.track || 0) + (m.T.zones || 0) + (m.T.img || 0)) : 0;
    setStatus(`Cadastrado · ${fps.toFixed(1)} leituras/s · visão ${ms} ms · ${m.held ? "parado" : ntrack() ? "rastreio nativo" : m.flow ? "fluxo" : "ORB"}${m.zn != null ? " (ajuste " + Math.round(m.zn * 100) + "%)" : ""} · ${ntrack() ? "" : Gyro.active() ? "giroscópio" : "SEM giroscópio: " + Gyro.why()}${fixedCam ? " · câmera parada" : ""}`, "ok");
  }
}
function zonesFor(H) { const zones = {}; for (const [k, z] of Object.entries(reg.zones)) zones[k] = { quad: z.quad.map((p) => apH(H, p)) }; return zones; }

// Pose mostrada a cada quadro da tela: última leitura da câmera + giro do celular desde ela (giroscópio).
function updateShownPose() {
  if (ntrack() || !visPose || !reg) return;                  // nativo: a pose é aplicada na chegada do quadro (onNativeFrame)
  SyncView.setWanted(!headset);
  const ref = [reg.zones.FIELD.quad[0], reg.zones.GY.quad[1], reg.zones.MAIN_DECK.quad[2], reg.zones.EXTRA_DECK.quad[3]];
  let now;
  const tShown = SyncView.step();                                 // desenho síncrono: quadro antigo + pose medida para ele
  if (tShown != null) {
    now = SyncView.points(tShown, ref, apH);                      // interpolada entre leituras ou extrapolada depois da última
    smoothPts = now;                                              // sem suavização extra: ela atrasaria a grade em relação ao quadro
  } else {
    const Hg = Gyro.between(visPose.q, frameT(), proc.width, proc.height, applyFov());
    const Hpred = mul3(Hg, visPose.H);
    now = ref.map((p) => apH(Hpred, p));
    if (!smoothPts) smoothPts = now;
    // tremor pequeno (ruído da leitura) é suavizado; movimento de verdade passa direto
    const move = Math.max(...now.map((p, i) => Math.hypot(p[0] - smoothPts[i][0], p[1] - smoothPts[i][1])));
    const a = Math.min(1, 0.55 + move / 12);
    smoothPts = smoothPts.map((p, i) => [p[0] + a * (now[i][0] - p[0]), p[1] + a * (now[i][1] - p[1])]);
  }
  const s = cv.matFromArray(4, 1, cv.CV_32FC2, ref.flat()), d = cv.matFromArray(4, 1, cv.CV_32FC2, smoothPts.flat());
  const M = cv.getPerspectiveTransform(s, d); Hcur = Array.from(M.data64F); s.delete(); d.delete(); M.delete();
  curZones = {};
  for (const [k, z] of Object.entries(reg.zones)) curZones[k] = { ...z, quad: z.quad.map((p) => apH(Hcur, p)), center: apH(Hcur, z.center) };
  if (window.AR3D) AR3D.updatePose(mul3(Hcur, reg.H));
}

// Ataque/defesa: girar a carta não muda a ocupação da casa, então nada avisaria a troca. Confere uma casa com monstro por vez
// (um pedido em voo); a casa onde a mão passou ou com mudança por confirmar vai na frente e mais rápido (ZoneLogic.posPick).
const POS_EVERY_MS = 250, POS_HOT_MS = 120, GONE_CONFIRM = 3, HELD_DIM = 3;
const zoneSt = { bad: false };      // estado do ZoneLogic (pose duvidosa)
let posTurn = 0, posLast = 0, posBusy = 0;
function checkPositions() {
  const now = performance.now();
  if (posSweep && now - posSweep > 5000) posOff("sem resposta");
  if (posReady || !window.AR3D || (posBusy && now - posBusy < 2000)) return;
  const ks = Object.keys(track).filter((k) => summonZone(k) && !PENDULUM.has(k) && track[k].state && track[k].pos);
  for (const k of ks) if (track[k].mot >= 1.6 * ZoneLogic.P.STILL_MAX) track[k].posHand = now;
  const pick = ZoneLogic.posPick(track, ks.filter((k) => !(track[k].mot >= 1.6 * ZoneLogic.P.STILL_MAX)), now, posTurn);   // mão em cima da carta: espera
  if (!pick || now - posLast < (pick.hot ? POS_HOT_MS : POS_EVERY_MS)) return;
  posLast = now; posTurn++; posBusy = now;
  vision.postMessage({ type: "findCard", k: pick.k, purpose: "pos" });
}
function applyPosition(k, p, found, via) {
  const t = track[k];
  t.pos = p; t.posPend = null; t.posN = 0; t.posAt = performance.now();
  AR3D.setPosition(k, p);
  if (found) AR3D.setAnchor(k, [found.gk, found.gr]);
  if (Diag.on) Diag.events.push({ t: Math.round(t.posAt), ev: "posicao", k, para: p, via });
  setStatus(p === "DEF" ? "Modo de defesa." : "Modo de ataque.", "ok");
}
const posWaiters = {};
function onFoundCard(m) {
  const k = m.k, w = posWaiters[k];
  if (w) { delete posWaiters[k]; w(m.found); return; }
  const t = track[k], f = m.found; if (!t || !t.state || !t.pos) return;
  // sem carta na casa (pela diferença com a casa vazia) em 3 conferências seguidas: tiraram a carta → monstro sai.
  // Antes só a leitura da casa tirava o monstro, e ela espera a imagem parar (com o celular na mão demorava muito).
  if (!f) {
    // só conta se a LEITURA DA CASA também diz vazia (2 sinais independentes). Antes bastava a busca da carta falhar
    // (grade um pouco deslocada, reflexo) e o monstro de uma casa ainda ocupada sumia.
    if (!(t.emptyN >= 1)) { t.goneN = 0; return; }
    t.goneN = (t.goneN || 0) + 1;
    if (t.goneN >= GONE_CONFIRM) { const old = t.state; t.state = null; t.pend = null; t.goneN = 0; onZoneChange(k, old, null); setStatus("Carta retirada.", "ok"); }
    return;
  }
  t.goneN = 0;
  if (Diag.on) Diag.events.push({ t: Math.round(performance.now()), ev: "leitura-pos", k, def: f.def, amb: f.ambiguous, mot: t.mot });
  if (t.mot >= 1.6 * ZoneLogic.P.STILL_MAX) return;
  const p = ZoneLogic.posStep(t, f, performance.now());
  if (p) applyPosition(k, p, f, "conferencia");
}
function cardPosition(k) {                                      // Promise: "DEF" | "ATK" | null
  return new Promise((res) => { posWaiters[k] = (f) => res(f && !f.ambiguous ? (f.def ? "DEF" : "ATK") : null); vision.postMessage({ type: "findCard", k }); });
}

// ---------- monstros 3D ----------
// Identificação (no worker): acha a carta perto da zona, recorta a arte em ALTA resolução e procura no índice.
// Reconhecida + modelo → monstro 3D; reconhecida sem modelo → painel com o nome; não reconhecida → painel "?".
const lastCard = {};                 // zona -> { card, at }: carta retirada há pouco (ver ZoneLogic.cameBack)
let idSeq = 0;                       // número do pedido de identificação: resultado pedido antes da última mudança da casa é descartado
const prepQ = [];                   // preparos de identificação à espera do próximo quadro
const PEND_TRIES = 2, PEND_ROUNDS = 1;   // Zona do Pêndulo: menos tentativas (12h35: 9 de 25 identificações ali, nenhuma carta)
const idState = {};                 // zona -> { tries, timer, gaveUp, gaveFound, rounds, vote }
const ID_VOTE_MIN = 8;              // pontuação mínima do palpite para valer como voto (ver onIdentified)
const ID_RETRY_MS = [2500, 6000];   // casa ocupada sem carta reconhecida: nova rodada após isto (achou carta / não achou nada)
const ID_RETRY_ROUNDS = 6;          // rodadas máximas por ocupação (mão na casa não gasta o worker para sempre)
let cardTypes = {};                 // passcode -> tipo ("Pendulum Effect Monster", "Spell Card"...), de cartas-tipos.json
let cardIndex = true;               // o índice fica no worker
async function loadIndex() {
  try { cardTypes = await (await fetch("cartas-tipos.json?v=1.49")).json(); } catch (e) { cardTypes = {}; console.error("tipos de cartas", e); }
}
// Na Zona do Pêndulo só carta de Pêndulo vira monstro (magia/armadilha ali não invoca nada).
function isPendulumCard(passcode) { return /Pendulum/i.test(cardTypes[String(passcode)] || ""); }
const idSentAt = {};                // seq -> horário do pedido (tempo total de cada identificação no diagnóstico)
async function identifyZone(k) {
  if (!track[k].state || !video.videoWidth) return;
  let bmp;
  try { bmp = await createImageBitmap(video); } catch (e) { return; }
  if (Diag.on) Diag.events.push({ t: Math.round(performance.now()), ev: "identificar", k });
  const pile = !!(idState[k] && (idState[k].tries >= 1 || idState[k].reid)), dbg = Diag.on && Diag.crops < 14;
  const seq = ++idSeq; idState[k] && (idState[k].sentAt = performance.now());
  idSentAt[seq] = performance.now();
  if (!idReady) { vision.postMessage({ type: "identify", k, bmp, pile, dbg, seq }, [bmp]); return; }
  if (idBmp[k]) idBmp[k].close();
  idBmp[k] = bmp;
  // v1.40: o preparo vai junto do próximo quadro (roda depois da pose); sem quadro em 500 ms, vai sozinho
  const req = { k, pile, dbg, seq };
  prepQ.push(req);
  setTimeout(() => { const i = prepQ.indexOf(req); if (i >= 0) { prepQ.splice(i, 1); vision.postMessage({ type: "idPrep", ...req }); } }, 500);
}
function onIdentified(m) {
  const totalMs = m.seq != null && idSentAt[m.seq] ? Math.round(performance.now() - idSentAt[m.seq]) : null; delete idSentAt[m.seq];
  if (Diag.on) { Diag.ids.push({ t: Math.round(performance.now()), k: m.k, ms: { total: totalMs, ...(m.ms || {}) }, ok: m.ok, best: m.best && [m.best.name, m.best.score], found: m.found, near: m.near, thumb: m.thumb, topScores: m.topScores, crop: m.dbg || undefined }); if (m.dbg) Diag.crops++; }
  const k = m.k, st = track[k] && track[k].state;
  if (!st) return;                                             // a carta saiu enquanto identificava
  if (m.seq != null && m.seq < (track[k].gen || 0)) return;    // pedido anterior à última mudança desta casa (outra carta)
  if (m.error) console.warn("identificação:", m.error);
  track[k].fx = m.byCard && m.found ? [m.found.gk, m.found.gr] : null;
  if (m.ok) track[k].pile = !!(m.found && m.found.pile);       // tentativa falha não apaga o que se sabe da carta
  if (m.byCard && m.found) AR3D.setAnchor(k, [m.found.gk, m.found.gr]);   // o monstro fica em cima da carta
  const id = idState[k] || (idState[k] = { tries: 0 }), r = m;
  if (m.ok && m.best) {
    const dup = ZoneLogic.duplicateOf(track, k, m.best, m.found, m.byCard, (j) => { const z = reg.zones[j]; return [z.k, z.rr]; });
    if (dup) { if (Diag.on) Diag.events.push({ t: Math.round(performance.now()), ev: "duplicata", k, de: dup, carta: m.best.name }); m.ok = false; m.byCard = false; }
  }
  // Voto: a mesma carta como melhor palpite em 2 tentativas seguidas, com pontuação baixa mas real (>= ID_VOTE_MIN), vale como
  // reconhecida. Medido (22h01): Ray Lancer em M1 deu 21 e 10 pontos com a carta certa, e ficou sem monstro por falta de margem.
  if (!m.ok && m.best && m.best.score >= ID_VOTE_MIN && !id.reid) {
    if (id.vote && id.vote.passcode === m.best.passcode) id.vote.n++; else id.vote = { passcode: m.best.passcode, n: 1 };
    if (id.vote.n >= 2 && m.found) { m.ok = true; m.byCard = true; if (Diag.on) Diag.events.push({ t: Math.round(performance.now()), ev: "voto", k, carta: m.best.name }); }
  } else if (!m.ok) id.vote = null;
  if (id.reid) {                                               // casa já ocupada: a carta pode ter sido trocada/empilhada (Xyz)
    const same = m.ok && track[k].card && track[k].card.passcode === m.best.passcode;
    // mesma carta, reconhecida no lugar: a posição dela vale na hora (130004 no 12h00: reconhecida em pé e o app seguia como antes)
    if (same && m.byCard && m.found && !m.found.ambiguous && !PENDULUM.has(k) && !((track[k].posAt || 0) > (id.sentAt || 0))) {
      const p = m.found.def ? "DEF" : "ATK"; if (p !== track[k].pos) applyPosition(k, p, m.found, "identificacao");
    }
    if (m.ok && !same) { id.reid = false; id.busy = false; }      // outra carta reconhecida: segue o fluxo normal e troca o monstro
    else { if (same || ++id.tries >= 3) { id.busy = false; id.reid = false; id.tries = 0; } else id.timer = setTimeout(() => identifyZone(k), 150); return; }   // igual ou não reconheceu: mantém o monstro que já está
  }
  const pos = PENDULUM.has(k) ? "ATK" : m.found && !m.found.ambiguous ? (m.found.def ? "DEF" : "ATK") : track[k].pos || st;   // a carta achada diz melhor se está deitada
  // tentativa que não reconhece não muda a posição de um monstro já em campo: o estado passava a ATK com o modelo em DEF e a conferência nunca corrigia
  if (m.ok || !AR3D.hasMonster(k)) { track[k].pos = pos; track[k].posPend = null; track[k].posN = 0; }
  if (m.ok && PENDULUM.has(k) && !isPendulumCard(r.best.passcode)) {
    track[k].card = r.best;
    setStatus(`${r.best.name} na Zona do Pêndulo: não é carta de Pêndulo, nenhum monstro.`, "warn");
  } else if (m.ok) {
    track[k].card = r.best;
    summonCard(k, r.best, pos);
    setStatus(`Reconhecida: ${r.best.name} (${r.best.score} pontos)`, "ok");
  } else if (++id.tries < (PENDULUM.has(k) ? PEND_TRIES : 4)) {
    // sem sinal nenhum (carta fora do índice, reflexo): espaça, para a comparação de arte não disputar o processador com o rastreio
    id.timer = setTimeout(() => identifyZone(k), r.best && r.best.score >= 4 ? 80 : 700);   // tenta de novo (mão saindo, foco, etc.)
  } else if ((id.gaveUp = performance.now(), id.gaveFound = !!m.found, true) && PENDULUM.has(k)) {
    setStatus("Não reconheci a carta da Zona do Pêndulo: nenhum monstro.", "warn");   // sem saber se é Pêndulo, não invoca
  } else if (!m.found) {
    // a casa "mudou" mas não há nada com forma de carta: reflexo, sombra ou grade fora do lugar. Nada aparece.
    setStatus(`A casa ${k.replace("MONSTER_", "M")} mudou, mas não achei carta nela (reflexo/sombra?). Ignorando.`, "warn");
  } else {
    const fb = $("model-pick").value;
    if (fb === "none") { /* padrão: não reconhecida não invoca */ }
    else if (fb) AR3D.summon(k, fb, pos); else AR3D.summonLabel(k, "?", pos, "carta não reconhecida");
    setStatus("Não reconheci a carta" + (r.best ? ` (melhor palpite: ${r.best.name}, ${r.best.score} pontos)` : "") + ".", "warn");
  }
}
// Zonas onde aparecem monstros: as 5 de Monstro e as 2 do Pêndulo (pontas da fileira de magias).
const PENDULUM = new Set(["ST_1", "ST_5"]);
function summonZone(k) { return k.startsWith("MONSTER") || k.startsWith("EXTRA_MZ") || PENDULUM.has(k); }
function modelFor(card) {                 // pelo passcode da configuração; senão, um modelo carregado com o nome da carta ("Bahamut_Shark.glb")
  const byName = card.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return AR3D.modelForCard(card.passcode) || modelForPasscode(card.passcode) || (AR3D.hasModel(byName) ? byName : null);
}
function summonCard(k, card, pos) { const model = modelFor(card); if (model) AR3D.summon(k, model, pos); else AR3D.summonLabel(k, card.name, pos, "sem modelo 3D ainda"); }
// Carta levantada e recolocada na mesma casa (virar ATK/DEF): o monstro volta assim que há carta ali, sem esperar reconhecer de
// novo (deitada na Zona Extra as 5 identificações das gravações 12h00 deram 0 pontos). A identificação segue e troca se for outra.
async function restoreCard(k) {
  const t = track[k], gen = t.gen, card = ZoneLogic.cameBack(lastCard[k], track, k, performance.now());
  delete lastCard[k];
  if (!card) return;
  const pos = await cardPosition(k);
  if (!pos || t.gen !== gen || t.card || !t.state) return;       // sem carta visível ali, mudou de novo ou já reconheceu
  t.card = card; t.pos = PENDULUM.has(k) ? "ATK" : pos; t.posPend = null; t.posN = 0;
  idState[k].reid = true; idState[k].busy = true;                // casa com carta conhecida: só troca se reconhecer OUTRA
  summonCard(k, card, t.pos);
  if (Diag.on) Diag.events.push({ t: Math.round(performance.now()), ev: "volta", k, carta: card.name, para: t.pos });
}
function dropAnchor(k) { if (window.AR3D) AR3D.setAnchor(k, null); }
function onZoneChange(k, old, now) {
  if (!window.AR3D || !summonZone(k)) return;
  if (!old !== !now) track[k].gen = ++idSeq;                   // carta nova ou retirada
  if (!old && now) {
    if (idState[k]) clearTimeout(idState[k].timer);
    idState[k] = { tries: 0 };
    identifyZone(k);
    restoreCard(k);
  } else if (old && !now) {
    const mem = track[k].card && AR3D.hasMonster(k) ? { card: track[k].card, at: performance.now() } : null;
    if (idState[k]) clearTimeout(idState[k].timer); track[k].card = null; track[k].pos = null; dropAnchor(k);
    // Xyz: a carta que sumiu foi posta embaixo de uma pilha da casa vizinha (material). Material não é destruído: some na hora (a
    // pilha vira o monstro Xyz; ver ZoneLogic.absorbedBy). Fora disso toca o Destroy como antes.
    const by = ZoneLogic.absorbedBy(track, k, performance.now(), (j) => { const z = reg.zones[j]; return [z.k, z.rr]; }, summonZone);
    if (by && Diag.on) Diag.events.push({ t: Math.round(performance.now()), ev: "material", k, em: by });
    AR3D.remove(k, !!by);
    if (mem && !by) lastCard[k] = mem; else delete lastCard[k];
  }   // toca Destroy e só então tira; se a carta voltar nesse meio tempo, o summon troca o modelo na hora
  else if (old && now && !PENDULUM.has(k)) cardPosition(k).then((p) => { p = p || now; if (track[k].state) { track[k].pos = p; AR3D.setPosition(k, p); } });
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
  if (typeof NativeCam !== "undefined" && nativeFov > 0) showNativeTrack();
  if (on) { setMenu(false); try { document.documentElement.requestFullscreen && document.documentElement.requestFullscreen(); screen.orientation && screen.orientation.lock && screen.orientation.lock("landscape").catch(() => {}); } catch (e) {} }
}
$("btn-headset").addEventListener("click", () => setHeadset(!headset));
$("sbs").addEventListener("click", () => setHeadset(false));
function drawHeadset() {
  const src = ntrack() ? NativeCam.canvas() : video;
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
    g.drawImage(src, x0, y0, visW / 2, visH, eye * SW / 2, 0, SW / 2, SH);
    if (three.width) g.drawImage(three, x0 * tx, y0 * ty, (visW / 2) * tx, visH * ty, eye * SW / 2, 0, SW / 2, SH);
  }
  g.fillStyle = "#000"; g.fillRect(SW / 2 - 1, 0, 2, SH);
}
function loop(t) {
  requestAnimationFrame(loop);
  if (Diag.on) { if (lastRaf) Diag.raf.push(Math.round(t - lastRaf)); lastRaf = t; } else lastRaf = 0;
  if (headset) drawHeadset();
  const W = overlay.clientWidth, H = overlay.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  if (overlay.width !== Math.round(W * dpr)) { overlay.width = Math.round(W * dpr); overlay.height = Math.round(H * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1; ctx.clearRect(0, 0, W, H);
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
  if (!ntrack() && performance.now() - rvfcAt > 150) pumpVision(t);          // sem requestVideoFrameCallback (ou parado)
  updateShownPose();
  const vm = viewMap();
  for (const [k, z] of Object.entries(curZones)) {
    if (showZones) {
      ctx.globalAlpha = trackLost ? 0.3 : 1;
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
