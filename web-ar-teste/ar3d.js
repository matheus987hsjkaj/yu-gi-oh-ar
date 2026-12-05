/* Camada 3D do teste de AR: monstros animados (glTF) em pé sobre as zonas do tapete.
 *
 * Pose da câmera a partir do cadastro: a homografia grade->imagem vira uma homografia em METROS
 * (o tamanho físico de uma zona é ~ o de uma carta com moldura: 62 × 89 mm) e é decomposta em
 * rotação + translação usando uma lente estimada (campo de visão horizontal, padrão 68°).
 * Mundo: origem no centro da sua metade, X para a sua direita, Y para cima, Z na sua direção.
 */
import * as THREE from "three";
import { GLTFLoader } from "./lib/three-0.160.0/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "./lib/three-0.160.0/addons/utils/SkeletonUtils.js";
import { sizeOf, canonicalId } from "./modelos-config.js?v=1.49";

const ZONE_W_M = 0.062, ZONE_H_M = 0.089;
// Tamanho padronizado (pedido do responsável): "um pouco maior que a carta".
// A maior medida no chão vira ~1,2× o comprimento da carta (86 mm) e a altura fica limitada.
const CARD_L_M = 0.086, BASE_FOOT = 1.0, MAX_H_M = 0.09;   // pé ≈ comprimento da carta; altura até 9 cm
let sizeFactor = parseFloat(new URLSearchParams(location.search).get("tam") || "1");
const params = new URLSearchParams(location.search);
let HFOV = parseFloat(params.get("fov") || "68");
const MODEL_BASE = params.get("modelos") || "modelos/";
// Biblioteca do site (modelos/lista.json, mantida por tools/models/add_models.py). Cada modelo só é baixado quando a
// carta dele aparece, e fica guardado no aparelho (Cache Storage): nas próximas vezes abre sem baixar de novo.
// A chave do cache inclui o hash do arquivo, então um modelo atualizado no site é baixado uma vez de novo.
const LIB = {}, LIB_PC = {}, CACHE_NAME = "yugioh-ar-modelos";
export async function loadLibrary(ver) {
  try {
    const list = await (await fetch(MODEL_BASE + "lista.json?v=" + (ver || Date.now()))).json();
    for (const m of list.modelos) {
      LIB[m.id] = m; if (m.passcode) LIB_PC[m.passcode] = m.id;
      if (!MODELS.find((x) => x.id === m.id)) MODELS.push({ id: m.id, name: m.carta || m.id.replace(/[_-]+/g, " ") });
    }
    // apaga do aparelho versões antigas que saíram da lista
    if (self.caches) caches.open(CACHE_NAME).then(async (c) => { const ok = new Set(Object.values(LIB).map(libUrl)); for (const r of await c.keys()) if (!ok.has(new URL(r.url).pathname + new URL(r.url).search) && !ok.has(r.url)) c.delete(r); }).catch(() => {});
    return list.modelos.length;
  } catch (e) { console.warn("biblioteca de modelos", e); return 0; }
}
const libUrl = (m) => new URL(MODEL_BASE + m.arquivo + "?h=" + m.hash, location.href).href;
export function modelForCard(passcode) { return LIB_PC[passcode] || null; }
/** Quantos modelos da biblioteca já estão guardados no aparelho. */
export async function cachedCount() { try { const c = await caches.open(CACHE_NAME); const k = new Set((await c.keys()).map((r) => r.url)); return Object.values(LIB).filter((m) => k.has(libUrl(m))).length; } catch (e) { return 0; } }
async function libBuffer(m) {
  const url = libUrl(m);
  try {
    const c = await caches.open(CACHE_NAME);
    let r = await c.match(url);
    if (!r) { r = await fetch(url); if (!r.ok) throw new Error(r.status); await c.put(url, r.clone()); }
    return await r.arrayBuffer();
  } catch (e) { const r = await fetch(url); if (!r.ok) throw new Error("modelo " + m.id + ": " + r.status); return r.arrayBuffer(); }
}
export const MODELS = [
  { id: "big_jaws", name: "Surfacing Big Jaws" },
  { id: "buzzsaw_shark", name: "Buzzsaw Shark" },
  { id: "abyss_shark", name: "Abyss Shark" },
  { id: "nash_knight", name: "N.As.H. Knight" },
];

let renderer, scene, camera, clock, canvas, W = 800, H = 600;
let grid = null;                       // { Hw (mundo->imagem), zones: {key: {x,z}} }
const loader = new GLTFLoader(), cache = {}, live = {};
// Linha do tempo para o diagnóstico (onde o tempo vai entre a carta ser vista e o monstro aparecer)
const TL = [];
const tl = (ev, k, x) => { TL.push({ t: Math.round(performance.now()), ev, k, ...x }); if (TL.length > 300) TL.shift(); };
export function timeline() { return TL.slice(); }
let lastSummoned = null;
let board = null, xrMode = false;       // modo WebXR: monstros num grupo preso ao mundo (âncora do campo)
const parentObj = () => board || scene;

export function init(canvasEl) {
  canvas = canvasEl;
  renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  // a mesa esconde o que está abaixo dela: a invocação sobe de dentro da carta (antes aparecia por baixo). 3 mm de folga.
  renderer.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.003)];
  scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xdff0ff, 0x30302a, 1.7));
  const sun = new THREE.DirectionalLight(0xffffff, 2.0); sun.position.set(0.2, 0.6, 0.35); scene.add(sun);
  camera = new THREE.PerspectiveCamera(50, 4 / 3, 0.01, 20);
  camera.matrixAutoUpdate = false;
  clock = new THREE.Clock();
  renderer.setAnimationLoop(tick);
}

function preload(id) {
  if (!cache[id]) {
    const m = LIB[id];
    const p = m ? libBuffer(m).then((buf) => loader.parseAsync(buf, MODEL_BASE)) : loader.loadAsync(MODEL_BASE + id + ".glb");
    p.catch(() => { if (cache[id] === p) delete cache[id]; });   // modelo não publicado: tudo bem, pode vir do aparelho
    cache[id] = p;
  }
  return cache[id];
}

/** Modelos escolhidos pelo jogador no próprio aparelho (não saem do celular). Devolve os ids. */
/** Já existe modelo carregado com esse id? */
export function hasModel(id) { return !!cache[id] || !!LIB[id]; }

export function addFiles(files) {
  const ids = [];
  for (const f of files) {
    if (!/\.glb$/i.test(f.name)) continue;
    const id = canonicalId(f.name.replace(/\.glb$/i, ""));
    cache[id] = loader.loadAsync(URL.createObjectURL(f));
    if (!MODELS.find((m) => m.id === id)) MODELS.push({ id, name: id.replace(/[_-]+/g, " ") });
    ids.push(id);
  }
  return ids;
}

// ---------------------------------------------------------------- pose
function mat3mul(a, b) { const r = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]; return r; }
const norm = (v) => Math.hypot(v[0], v[1], v[2]);
const scale = (v, s) => v.map((x) => x * s);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** reg: resultado de registerNearHalf (H grade->imagem, sPx/lPx, zonas). frameW/H: resolução de processamento. */
export function setGrid(reg, frameW, frameH) {
  W = frameW; H = frameH;
  renderer.setSize(W, H, false);
  const Hg = reg.H;                                         // (k, rr) -> pixel
  const at = (k, r) => { const w = Hg[6] * k + Hg[7] * r + Hg[8]; return [(Hg[0] * k + Hg[1] * r + Hg[2]) / w, (Hg[3] * k + Hg[4] * r + Hg[5]) / w]; };
  // tamanho de uma "casa" (passo da grade) em metros, pela razão zona/passo medida na imagem (fixo após o cadastro)
  const pitchX = Math.hypot(...sub(at(4, 0.5), at(2, 0.5))) / 2;
  const pitchZ = Math.hypot(...sub(at(3, 1), at(3, 0)));
  // metros por casa: o passo medido no cadastro (mat.js, PITCH_MM: tapete real) — antes vinha de uma moldura
  // suposta de 62 × 89 mm, que no tapete do responsável (moldura ~55 × 79) deixava tudo ~13% maior
  const pm = typeof PITCH_MM !== "undefined" && !reg.virtual ? PITCH_MM : null;
  const pxM = pm ? pm[0] / 1000 : ZONE_W_M * pitchX / reg.sPx, pzM = pm ? pm[1] / 1000 : ZONE_H_M * pitchZ / reg.lPx;
  const zones = {};
  for (const [key, z] of Object.entries(reg.zones)) zones[key] = { x: (z.k - 3) * pxM, z: (z.rr - 0.5) * pzM, k: z.k, rr: z.rr };
  // mundo (X, Z) em metros -> grade: k = X/pxM + 3 ; rr = Z/pzM + 0.5
  grid = { zones, pxM, pzM, A: [1 / pxM, 0, 3, 0, 1 / pzM, 0.5, 0, 0, 1] };
  const pose = updatePose(Hg);
  return { pxM, pzM, distM: pose.dist, hfov: HFOV };
}

/** Recalcula a câmera para uma nova homografia grade->imagem (rastreamento: o celular se mexeu). */
const anchors = {};
/** Centro real da carta na grade (casas), ou null para voltar ao centro da zona. */
export function setAnchor(key, g) { if (g) anchors[key] = g; else delete anchors[key]; }
/** Modo XR: põe o monstro da zona num ponto do tabuleiro (metros, eixos do campo); null volta ao centro da zona. */
export function setAnchorLocal(key, xz) {
  const sl = live[key], z = grid && grid.zones[key]; if (!sl || !z) return;
  const [x, zz] = xz || [z.x, z.z]; sl.root.position.set(x, 0, zz);
}
export function updatePose(Hg) {
  if (!grid) return null;
  const Hw = mat3mul(Hg, grid.A);
  const f = (W / 2) / Math.tan((HFOV * Math.PI) / 360), cx = W / 2, cy = H / 2;
  const Kinv = [1 / f, 0, -cx / f, 0, 1 / f, -cy / f, 0, 0, 1];
  const B = mat3mul(Kinv, Hw);
  const b1 = [B[0], B[3], B[6]], b2 = [B[1], B[4], B[7]], b3 = [B[2], B[5], B[8]];
  let lam = 2 / (norm(b1) + norm(b2));
  if (b3[2] * lam < 0) lam = -lam;                          // o tapete fica NA FRENTE da câmera
  const rX = scale(b1, lam), rZ0 = scale(b2, lam), t = scale(b3, lam);
  const ex = scale(rX, 1 / norm(rX));
  let ez = sub(rZ0, scale(ex, dot(ex, rZ0))); ez = scale(ez, 1 / norm(ez));
  const ey = cross(ez, ex);                                  // Y = Z × X (mundo destro)
  // extrínseca OpenCV: Xc = R Xw + t, colunas de R = eixos do mundo vistos pela câmera
  const E = new THREE.Matrix4().set(
    ex[0], ey[0], ez[0], t[0],
    ex[1], ey[1], ez[1], t[1],
    ex[2], ey[2], ez[2], t[2],
    0, 0, 0, 1);
  const flip = new THREE.Matrix4().makeScale(1, -1, -1);    // câmera OpenCV -> câmera three.js
  camera.matrix.copy(E).invert().multiply(flip);
  camera.matrixWorld.copy(camera.matrix);
  camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  camera.fov = (2 * Math.atan((H / 2) / f) * 180) / Math.PI; camera.aspect = W / H; camera.updateProjectionMatrix();
  // A câmera "perfeita" (rotação ortonormal) não reproduz a homografia exatamente; o erro cresce para as
  // laterais (medido: 3 px no centro, 15 px nas pontas). Correção: cada zona é recolocada no ponto da mesa
  // que a câmera vê EXATAMENTE onde a homografia diz que a zona está — a base do monstro cai sobre a carta.
  const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
  for (const [key, z] of Object.entries(grid.zones)) {
    const [gk, gr] = anchors[key] || [z.k, z.rr];          // carta achada: usa o centro real dela
    const w = Hg[6] * gk + Hg[7] * gr + Hg[8];
    const px = (Hg[0] * gk + Hg[1] * gr + Hg[2]) / w, py = (Hg[3] * gk + Hg[4] * gr + Hg[5]) / w;
    ray.setFromCamera(new THREE.Vector2((px / W) * 2 - 1, 1 - (py / H) * 2), camera);
    if (ray.ray.intersectPlane(plane, hit)) {
      z.x = hit.x; z.z = hit.z;
      const sl = live[key]; if (sl) sl.root.position.set(hit.x, 0, hit.z);
    }
  }
  if (poseMoved(Hg)) { poseDrawAt = performance.now(); if (poseDrawAt - tickLast > FRAME_MIN_MS * 0.8) draw3d(poseDrawAt); }
  return { dist: norm(t) };
}

// ---------------------------------------------------------------- monstros
function ring(color) {
  const g = new THREE.RingGeometry(0.03, 0.045, 48);
  const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false });
  const r = new THREE.Mesh(g, m); r.rotation.x = -Math.PI / 2; r.position.y = 0.001; return r;
}

export async function summon(key, modelId, position) {
  if (!grid || !grid.zones[key]) return;
  remove(key, true);
  tl("invocar", key, { modelo: modelId, pos: position, emCache: !!cache[modelId] });
  const slot = { key, modelId, position, root: new THREE.Group(), dying: false };
  live[key] = slot;
  const z = grid.zones[key];
  slot.root.position.set(z.x, 0, z.z);
  slot.root.rotation.y = Math.PI;                                            // olha para o oponente (−Z)
  const halo = ring(position === "DEF" ? 0x5aa0ff : 0x36c2ff); slot.root.add(halo); slot.halo = halo;
  parentObj().add(slot.root);
  let gltf;
  try { gltf = await preload(modelId); } catch (e) { return; }
  if (live[key] !== slot) return;                                           // foi removido enquanto carregava
  tl("modelo pronto", key, { modelo: modelId });
  const obj = cloneSkinned(gltf.scene);
  slot.obj = obj; slot.root.add(obj);
  slot.mixer = new THREE.AnimationMixer(obj); slot.actions = {};
  for (const c of gltf.animations) slot.actions[c.name] = slot.mixer.clipAction(c);
  slot.baseScale = fitScale(gltf, obj, slot.mixer, slot.actions, modelId) * sizeOf(modelId);
  obj.scale.setScalar(slot.baseScale * sizeFactor);
  slot.defShift = gltf.userData.defShift || null; slot.defYaw = gltf.userData.defYaw || null; slot.defK = slot.position === "DEF" ? 1 : 0; placeObj(slot);
  slot.mixer.addEventListener("finished", (e) => {
    const n = e.action.getClip().name;
    if (n === "Destroy") { slot.root.removeFromParent(); if (live[key] === slot) delete live[key]; return; }
    if (slot.dying) return;
    if (slot.position === "DEF" && n !== "Defense" && slot.actions.Defense) play(slot, "Defense");   // Summon/Attack/Damage em defesa: volta à guarda
    else rest(slot);
  });
  faceFor(slot);
  play(slot, slot.actions.Summon ? "Summon" : slot.position === "DEF" && slot.actions.Defense ? "Defense" : restName(slot));
  lastSummoned = key;
}

// Defesa (padrão dos modelos): Defense uma vez (entra na guarda e para nela) -> Defense_Idle em loop.
// Sair da defesa: crossfade para Idle. Modelo sem Defense: gira 90° (de lado), como antes.
const LOOPS = new Set(["Idle", "Defense_Idle"]);
function hasDefense(slot) { return !!(slot.actions && slot.actions.Defense); }
function restName(slot) { return slot.position === "DEF" && slot.actions.Defense_Idle ? "Defense_Idle" : "Idle"; }
function rest(slot, fade) { play(slot, restName(slot), fade); }
// Ataque e defesa: o monstro olha para o campo do oponente (−Z). A defesa é só o clipe Defense; girar o corpo 90° (ou para o
// topo da carta deitada) deixava o monstro de lado. A orientação própria de cada .glb fica no obj (dentro do root).
function faceFor(slot) { slot.root.rotation.y = Math.PI; }
// Em defesa alguns modelos saem do centro (medido nos .glb: Abyss Shark 31% do pé, Big Jaws 25%, Cristal Shark e Xyz Remora
// 15%; Defense_Idle vs Idle). O deslocamento medido é desfeito aos poucos (0,9 s ≈ duração do clipe Defense: 0,79–1,0 s).
const DEF_RAMP_S = 0.9;
function placeObj(slot) {
  if (!slot.obj) return;
  const sh = slot.defShift, k = slot.defK || 0, sc = slot.baseScale * sizeFactor, dw = slot.defYaw;
  if (!dw) { slot.obj.rotation.y = 0; slot.obj.position.set(sh ? -sh[0] * sc * k : 0, 0, sh ? -sh[1] * sc * k : 0); return; }
  // desfaz o giro da guarda e põe o centro girado da guarda (cd) onde fica o centro do Idle (ci): pos = k·(ci − R·cd)
  const th = -dw.dy * k, c = Math.cos(th), s = Math.sin(th), [cx, cz] = dw.cd;
  slot.obj.rotation.y = th;
  slot.obj.position.set(k * (dw.ci[0] - (c * cx + s * cz)) * sc, 0, k * (dw.ci[1] - (-s * cx + c * cz)) * sc);
}
/** Rastreio perdido: monstros esmaecidos (a pose mostrada é velha) em vez de parados no lugar errado como se valessem. */
export function setDim(on) { if (canvas) canvas.style.opacity = on ? "0.25" : "1"; }

function play(slot, name, fade = 0.12) {
  const a = slot.actions && slot.actions[name]; if (!a) return false;
  if (slot.active && slot.active !== a) slot.active.fadeOut(fade);
  a.reset();
  if (LOOPS.has(name)) a.setLoop(THREE.LoopRepeat); else { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
  a.fadeIn(fade).play(); slot.active = a;
  return true;
}

/** Painel holográfico com texto (carta sem modelo 3D, ou não reconhecida). */
export function summonLabel(key, text, position, sub) {
  if (!grid || !grid.zones[key]) return;
  remove(key, true);
  const c = document.createElement("canvas"); c.width = 512; c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "rgba(8,24,40,0.78)"; g.strokeStyle = "rgba(120,220,255,0.95)"; g.lineWidth = 8;
  g.beginPath(); g.roundRect(8, 8, 496, 240, 24); g.fill(); g.stroke();
  g.fillStyle = "#e8f6ff"; g.textAlign = "center"; g.textBaseline = "middle";
  let size = 54; g.font = `700 ${size}px system-ui, sans-serif`;
  while (g.measureText(text).width > 460 && size > 22) { size -= 2; g.font = `700 ${size}px system-ui, sans-serif`; }
  g.fillText(text, 256, sub ? 108 : 128);
  if (sub) { g.font = "500 30px system-ui, sans-serif"; g.fillStyle = "#9fd8ff"; g.fillText(sub, 256, 186); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  spr.scale.set(0.09, 0.045, 1); spr.position.y = 0.05;
  const slot = { key, root: new THREE.Group(), label: true, position };
  const z = grid.zones[key]; slot.root.position.set(z.x, 0, z.z);
  const halo = ring(0x36c2ff); slot.root.add(halo); slot.halo = halo; slot.root.add(spr);
  parentObj().add(slot.root); live[key] = slot;
}

export function remove(key, instant) {
  const slot = live[key]; if (!slot) return;
  tl("remover", key, { instantaneo: !!instant, animacao: !instant && !!(slot.actions && slot.actions.Destroy) });
  if (instant || !slot.actions || !slot.actions.Destroy) { slot.root.removeFromParent(); delete live[key]; return; }
  if (slot.dying) return;
  slot.dying = true; play(slot, "Destroy");
}

export function setPosition(key, position) {
  const slot = live[key]; if (!slot || slot.position === position) return;
  slot.position = position;
  slot.halo.material.color.set(position === "DEF" ? 0x5aa0ff : 0x36c2ff);
  if (slot.label) return;
  faceFor(slot);
  if (!slot.actions || slot.dying) return;                  // ainda carregando: o summon já lê slot.position
  const cur = slot.active && slot.active.getClip().name;
  if (cur === "Summon" || cur === "Attack" || cur === "Damage") return;   // termina a ação; o "finished" leva à pose certa
  if (position === "DEF") { if (!play(slot, "Defense")) rest(slot); }
  else rest(slot, 0.35);                                     // saindo da guarda: crossfade para Idle
}

export function action(name, key) {
  const slot = live[key || lastSummoned]; if (!slot || slot.dying) return false;
  if (name === "Destroy") { remove(slot.key); return true; }
  play(slot, name); return true;
}

/** Campo de visão horizontal da lente em uso (graus). Vale a partir do próximo cadastro/atualização. */
export function setHFOV(deg) { HFOV = deg; }

/** Diagnóstico: onde (em pixels do quadro de processamento) o 3D desenha o centro de uma zona. */
export function projectZone(key) {
  if (!grid || !grid.zones[key]) return null;
  const z = grid.zones[key], v = new THREE.Vector3(z.x, 0, z.z).project(camera);
  return [(v.x + 1) / 2 * W, (1 - v.y) / 2 * H];
}

/** Diagnóstico: nome da animação tocando no monstro da zona (ou null). */
export function activeClip(key) { const s = live[key]; return s && s.active ? s.active.getClip().name : null; }

export function hasMonster(key) { const s = live[key]; return !!s && !s.dying; }
export function liveCount() { return Object.keys(live).length; }

// Tamanho do monstro EM MOVIMENTO: a caixa do modelo parado (pose de repouso) não inclui asas abertas etc.
// Junta a caixa exata (ossos aplicados) de 6 momentos do Idle. Uma vez por modelo.
// Caixa só do CORPO. As peças de efeito (explosão, escudo, raios) ficam recolhidas a tamanho zero no Idle, mas LONGE do corpo
// (Armor Fortress: explosão a 1,65 à frente; corpo com 0,49): entravam na medida e o monstro saía minúsculo.
const FX_NAME = /^(fx|explosion|shield|beam)/i, tmpMesh = new THREE.Box3(), tmpSize = new THREE.Vector3();
function bodyBox(obj, out) {
  out.makeEmpty();
  obj.traverse((o) => {
    if (!o.isMesh || FX_NAME.test(o.name) || FX_NAME.test((Array.isArray(o.material) ? o.material[0] : o.material).name || "")) return;
    tmpMesh.setFromObject(o, true);
    const d = tmpMesh.getSize(tmpSize);
    if (Math.max(d.x, d.y, d.z) > 1e-5) out.union(tmpMesh);
  });
  if (out.isEmpty()) out.setFromObject(obj, true);
  return out;
}

function fitScale(gltf, obj, mixer, actions, id) {
  if (gltf.userData.fitScale) return gltf.userData.fitScale;
  const parent = obj.parent; obj.removeFromParent(); obj.position.set(0, 0, 0); obj.rotation.set(0, 0, 0); obj.scale.setScalar(1);
  const box = new THREE.Box3(), tmp = new THREE.Box3(), a = actions.Idle || actions.Defense_Idle;
  if (a) {
    a.reset().play();
    const d = a.getClip().duration || 1;
    for (let i = 0; i < 6; i++) { mixer.setTime((d * i) / 6); obj.updateMatrixWorld(true); bodyBox(obj, tmp); box.union(tmp); }
    a.stop(); mixer.setTime(0);
    const cen = (act) => { // centro (x,z) da caixa animada num clipe: média de 6 momentos
      let sx = 0, sz = 0; const c = new THREE.Vector3(), dd = act.getClip().duration || 1; act.reset().play();
      for (let i = 0; i < 6; i++) { mixer.setTime((dd * i) / 6); obj.updateMatrixWorld(true); bodyBox(obj, tmp); tmp.getCenter(c); sx += c.x; sz += c.z; }
      act.stop(); mixer.setTime(0); return [sx / 6, sz / 6];
    };
    // Giro do corpo na guarda: em alguns .glb o Defense_Idle gira o nó raiz em torno da vertical (medido: Abyss Shark 65°,
    // Big Jaws 40°; os outros ≈ 0°) e o monstro ficava meio de lado. Média de 6 momentos da rotação relativa Defense_Idle × Idle
    // do nó animado mais alto, projetada no eixo vertical; desfeita no obj (o .glb não muda). Se o clipe também tomba o corpo
    // (> 30°, Buzzsaw Shark 70°) o giro vertical não é bem definido: não compensa.
    const tops = new Set(); for (const c of [actions.Idle, actions.Defense_Idle]) if (c) for (const tr of c.getClip().tracks) tops.add(tr.name.split(".")[0]);
    let rootNode = null, rootDepth = 1e9;
    for (const nm of tops) { const o = obj.getObjectByName(nm); if (!o) continue; let dpt = 0; for (let p = o.parent; p && p !== obj; p = p.parent) dpt++; if (dpt < rootDepth) { rootDepth = dpt; rootNode = o; } }
    const rotAt = (act) => { const out = [], dd = act.getClip().duration || 1; act.reset().play();
      for (let i = 0; i < 6; i++) { mixer.setTime((dd * i) / 6); obj.updateMatrixWorld(true); out.push(new THREE.Matrix4().extractRotation(rootNode.matrixWorld)); }
      act.stop(); mixer.setTime(0); return out; };
    if (actions.Idle && actions.Defense_Idle) {
      const ci = cen(actions.Idle), cd = cen(actions.Defense_Idle); gltf.userData.defShift = [cd[0] - ci[0], cd[1] - ci[1]];
      if (rootNode) {
        const rd = rotAt(actions.Defense_Idle), ri = rotAt(actions.Idle); let sx = 0, sz = 0, tilt = 0;
        for (let i = 0; i < 6; i++) {
          const D = rd[i].clone().multiply(ri[i].clone().transpose()).elements;      // coluna-maior: D[r + 4c]
          const y = Math.atan2(D[8] - D[2], D[0] + D[10]); sx += Math.sin(y); sz += Math.cos(y);
          tilt = Math.max(tilt, Math.acos(Math.max(-1, Math.min(1, D[5]))));
        }
        const dy = Math.atan2(sx, sz);
        if (Math.abs(dy) > (10 * Math.PI) / 180 && tilt < (30 * Math.PI) / 180) gltf.userData.defYaw = { dy, ci, cd };
      }
    }
  } else { obj.updateMatrixWorld(true); bodyBox(obj, box); }
  if (parent) parent.add(obj);
  const size = box.getSize(new THREE.Vector3());
  const foot = Math.max(size.x, size.z, 1e-3), hgt = Math.max(size.y, 1e-3);
  const s = Math.min((CARD_L_M * BASE_FOOT) / foot, MAX_H_M / hgt);
  if (gltf.userData.defShift) console.log(`defesa de ${id}: centro desloca ${(gltf.userData.defShift[0] * s * 100).toFixed(1)} × ${(gltf.userData.defShift[1] * s * 100).toFixed(1)} cm`);
  if (gltf.userData.defYaw) console.log(`defesa de ${id}: corpo gira ${(gltf.userData.defYaw.dy * 180 / Math.PI).toFixed(0)}° (compensado)`);
  console.log(`tamanho de ${id}: ${(size.x * s * 100).toFixed(1)} × ${(size.y * s * 100).toFixed(1)} × ${(size.z * s * 100).toFixed(1)} cm (animado)`);
  gltf.userData.fitScale = s;
  return s;
}

/** Ajuste de tamanho pelo jogador (1 = padrão). Aplica nos monstros já em campo. */
export function setSize(f) {
  sizeFactor = Math.min(3, Math.max(0.3, f));
  for (const sl of Object.values(live)) if (sl.obj) { sl.obj.scale.setScalar(sl.baseScale * sizeFactor); placeObj(sl); }
  return sizeFactor;
}
export function getSize() { return sizeFactor; }

function animate(d) {
  for (const s of Object.values(live)) {
    if (s.mixer) s.mixer.update(d);
    if (s.obj && (s.defShift || s.defYaw)) { const tg = s.position === "DEF" ? 1 : 0, k = s.defK || 0; if (k !== tg) { s.defK = k + Math.max(-d / DEF_RAMP_S, Math.min(d / DEF_RAMP_S, tg - k)); placeObj(s); } }
    if (s.halo) s.halo.rotation.z += d * 0.8;
  }
}
let tickLast = 0;
const FRAME_MIN_MS = 30;      // 3D a ~30/s: a imagem da câmera chega a ≤ 15/s; desenhar a 60/s só esquentava o aparelho
function tick(t) {
  // com a pose redesenhando junto da imagem, o ciclo próprio só preenche os intervalos longos (não desenha em dobro)
  if (t - tickLast < (t - poseDrawAt < 100 ? 1.5 * FRAME_MIN_MS : FRAME_MIN_MS)) return;
  draw3d(t);
}
let poseDrawAt = -1e9;
function draw3d(t) {
  tickLast = t; draws++;
  animate(clock.getDelta());
  if (grid) renderer.render(scene, camera);
}
// A pose mudou (quadro novo na tela): desenha o 3D já, junto da imagem, em vez de esperar o próximo ciclo de 30/s.
const lastPose = new Float64Array(9);
let draws = 0;
export function drawCount() { return draws; }
function poseMoved(Hg) {
  const moved = Hg.some((v, i) => Math.abs(v / Hg[8] - lastPose[i]) > (i === 2 || i === 5 ? 0.3 : i > 5 ? 1e-6 : 5e-4));
  if (moved) Hg.forEach((v, i) => (lastPose[i] = v / Hg[8]));
  return moved;
}

// ---------------------------------------------------------------- modo WebXR (Chrome + ARCore)
/** Cria o renderizador WebXR. onFrame(t, frame) roda a cada quadro AR antes de desenhar; se devolver true,
 *  ele mesmo desenhou (modo óculos) e o desenho normal é pulado. */
export function initXR(onFrame) {
  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType("local");
  scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xdff0ff, 0x30302a, 1.7));
  const sun = new THREE.DirectionalLight(0xffffff, 2.0); sun.position.set(0.2, 0.6, 0.35); scene.add(sun);
  camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.01, 20);
  board = new THREE.Group(); board.matrixAutoUpdate = false; board.visible = false; scene.add(board);
  clock = new THREE.Clock(); xrMode = true;
  renderer.setAnimationLoop((t, frame) => {
    animate(clock.getDelta());
    const drawn = frame && onFrame ? onFrame(t, frame) : false;
    if (!drawn) renderer.render(scene, camera);
  });
  return { renderer, scene, THREE };
}
/** Modo XR: zonas em metros no tabuleiro ({key: {k, rr, x, z}}; x para a direita, z para o jogador). */
export function setGridXR(zones, pxM, pzM) { grid = { zones, pxM, pzM }; board.visible = true; }
/** Modo XR: pose do tabuleiro no mundo (matriz 4×4 em colunas, como XRRigidTransform.matrix). */
export function setBoardMatrix(m) { board.matrix.fromArray(m); board.matrixWorldNeedsUpdate = true; }

/** Diagnóstico/testes: estado do monstro da zona (rotação em Y, posição, animação). */
// Rotação (3×3, coluna-maior) do nó animado mais alto e centro da caixa, no referencial do campo: teste/diagnóstico da guarda.
function bodyPose(s) {
  if (!s.obj || !s.root.parent || !s.actions) return null;
  let rn = null, best = 1e9;
  for (const c of Object.values(s.actions)) for (const tr of c.getClip().tracks) { const o = s.obj.getObjectByName(tr.name.split(".")[0]); if (!o) continue; let d = 0; for (let p = o.parent; p && p !== s.obj; p = p.parent) d++; if (d < best) { best = d; rn = o; } }
  if (!rn) return null;
  s.obj.updateMatrixWorld(true);
  // matriz do nó relativa ao slot, só com as matrizes locais (não depende da pose da câmera nem do tabuleiro)
  const rel = (o) => { const m = o.matrix.clone(); for (let p = o.parent; p && p !== s.root; p = p.parent) m.premultiply(p.matrix); return m; };
  const m = new THREE.Matrix4().extractRotation(rel(rn)).elements;
  const b = new THREE.Box3(); b.setFromObject(s.obj, true);                   // centro da caixa animada, ainda no mundo
  const inv = new THREE.Matrix4().copy(s.root.matrixWorld).invert(), c = b.getCenter(new THREE.Vector3()).applyMatrix4(inv);
  return { R: [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]], cx: c.x, cz: c.z };
}
export function slotInfo(key) { const s = live[key]; return s ? { body: bodyPose(s), objRotY: s.obj ? s.obj.rotation.y : null, defYaw: s.defYaw ? s.defYaw.dy : null, objPos: s.obj ? [s.obj.position.x, s.obj.position.z] : null, defK: s.defK, rotY: s.root.rotation.y, position: s.position, clip: s.active ? s.active.getClip().name : null, dying: !!s.dying } : null; }
