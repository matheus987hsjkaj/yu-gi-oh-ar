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
  $("btn-reg").textContent = reg ? "Recadastrar" : "Cadastrar minha metade";
}

function grabFrame() {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw) return null;
  proc.width = PROC_W; proc.height = Math.round((PROC_W * vh) / vw);
  pctx.drawImage(video, 0, 0, proc.width, proc.height);
  return cv.imread(proc);
}

// ---------- cadastro ----------
$("btn-reg").addEventListener("click", () => {
  const m = grabFrame(); if (!m) return;
  setStatus("Procurando as 14 zonas da sua metade…", "warn");
  setTimeout(() => {
    const t0 = performance.now();
    let r;
    try { r = registerNearHalf(m); } catch (e) { r = { ok: false, error: "erro interno: " + e.message }; }
    const dt = Math.round(performance.now() - t0);
    if (r.ok) {
      for (const k in lastPatch) delete lastPatch[k];
      reg = r; empty = {}; curZones = r.zones; Hcur = [1, 0, 0, 0, 1, 0, 0, 0, 1]; lost = 0; smoothPts = null;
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
      setStatus(`Cadastro OK em ${dt} ms: 14 zonas (câmera ${video.videoWidth}×${video.videoHeight})${extra}. Coloque cartas na sua metade.`, "ok");
    } else {
      setStatus(`Não deu (${r.error}). Dicas: sua metade inteira e vazia na tela, sem reflexo de luz forte. Tente de novo.`, "bad");
    }
    m.delete(); updateButtons();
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
function proposeTracking(m) {
  const r = trackFrame(tracker, m);
  if (!r) return null;
  const zones = {};
  for (const [k, z] of Object.entries(reg.zones)) zones[k] = { quad: z.quad.map((p) => apH(r.H, p)) };
  return { r, zones };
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
  readZones = prop.zones;
  lastFrameForId = m;                         // usado pela identificação de cartas (liberado por ela)
  for (const [k, key] of Object.entries(obs)) {
    const mot = patchMotion(patches[k], lastPatch[k]); lastPatch[k] = patches[k];
    const t = track[k];
    if (key === t.state) { t.pend = null; t.n = 0; continue; }
    if (mot >= STILL_MAX) { t.pend = null; t.n = 0; continue; }   // algo se mexendo na zona: espera parar
    if (key === t.pend) t.n++; else { t.pend = key; t.n = 1; }
    const need = k.startsWith("MONSTER") ? N_CONFIRM_MONSTER : N_CONFIRM;
    if (t.n >= need) { const old = t.state; t.state = key; t.since = performance.now(); t.pend = null; t.n = 0; onZoneChange(k, old, key); }
  }
  if (lastFrameForId === m) { lastFrameForId = null; m.delete(); }
}
let lastFrameForId = null;

// ---------- monstros 3D ----------
// Identificação: quando uma carta entra numa zona de monstro, recorta a zona em ALTA resolução
// e procura a arte entre as cartas do deck (cartas-indice.json). Reconhecida + modelo → monstro 3D;
// reconhecida sem modelo → painel com o nome; não reconhecida → painel "?".
let cardIndex = null;
const ID_MIN = 12;                  // pontos mínimos (medido: carta 22–31, zona vazia 0–8)
const idState = {};                 // zona -> { tries, timer }
async function loadIndex() {
  try {
    const r = await fetch("cartas-indice.json"); cardIndex = loadCardIndex(await r.json());
  } catch (e) { cardIndex = null; console.error("índice de cartas", e); }
}
function grabHiRes() {
  const c = grabHiRes.c || (grabHiRes.c = document.createElement("canvas"));
  c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext("2d", { willReadFrequently: true }).drawImage(video, 0, 0);
  return cv.imread(c);
}
function identifyZone(k) {
  const st = track[k].state; if (!st || !readZones) return;
  const s = video.videoWidth / proc.width;
  const hi = grabHiRes();
  let r = null;
  try { r = identifyCard(cardIndex, hi, readZones[k].quad.map(([x, y]) => [x * s, y * s])); } catch (e) { console.error(e); }
  hi.delete();
  const ok = r && r.best && r.best.score >= ID_MIN && r.second.score <= r.best.score / 2;
  const id = idState[k] || (idState[k] = { tries: 0 });
  if (ok) {
    track[k].card = r.best;
    const model = modelForPasscode(r.best.passcode);
    if (model) AR3D.summon(k, model, st);
    else AR3D.summonLabel(k, r.best.name, st, "sem modelo 3D ainda");
    setStatus(`Reconhecida: ${r.best.name} (${r.best.score} pontos)`, "ok");
  } else if (++id.tries < 4) {
    id.timer = setTimeout(() => identifyZone(k), 500);       // tenta de novo (mão saindo, foco, etc.)
  } else {
    const fb = $("model-pick").value;
    if (fb) AR3D.summon(k, fb, st); else AR3D.summonLabel(k, "?", st, "carta não reconhecida");
    setStatus("Não reconheci a carta" + (r && r.best ? ` (melhor palpite: ${r.best.name}, ${r.best.score} pontos)` : "") + ".", "warn");
  }
}
function onZoneChange(k, old, now) {
  if (!window.AR3D || !k.startsWith("MONSTER")) return;
  if (!old && now) {
    if (idState[k]) clearTimeout(idState[k].timer);
    idState[k] = { tries: 0 };
    if (cardIndex) setTimeout(() => identifyZone(k), 0);
    else { const fb = $("model-pick").value; if (fb) AR3D.summon(k, fb, now); else AR3D.summonLabel(k, "?", now, "índice de cartas não carregado"); }
  } else if (old && !now) { if (idState[k]) clearTimeout(idState[k].timer); track[k].card = null; AR3D.remove(k); }
  else if (old && now) AR3D.setPosition(k, now);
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

function loop(t) {
  requestAnimationFrame(loop);
  const W = overlay.clientWidth, H = overlay.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  if (overlay.width !== Math.round(W * dpr)) { overlay.width = Math.round(W * dpr); overlay.height = Math.round(H * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  if (!reg || !cvReady) return;
  if (t - lastProc > 110) {                 // ~9 leituras por segundo
    const t0 = performance.now(); processFrame(); const dt = performance.now() - t0;
    fps = 0.8 * fps + 0.2 * (1000 / Math.max(110, t - lastProc)); lastProc = t;
    if (lost < 3 && (!processFrame.lastMsg || t - processFrame.lastMsg > 1000)) { processFrame.lastMsg = t; setStatus(`Cadastrado · leitura ${dt.toFixed(0)} ms/quadro · ${fps.toFixed(1)} leituras/s`, "ok"); }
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
    if (k.startsWith("MONSTER")) { if (!window.AR3D) drawHologram(z, st, t, vm); }
    else if (k.startsWith("ST_") || k === "FIELD") drawPanel(z, t, vm);
  }
}
