// Resumo de uma gravação da prova de conceito de marcadores (botão "Gravar 15 s" em marcadores.html).
// Uso: node analisa_gravacao.js marcadores-HHMMSS.json
// Mede: quadros/s mostrados, atraso da tela, tempo da visão, quantos marcadores por quadro, erro de reprojeção,
// quadros sem pose e com só 1 marcador, e o tremor da grade (desvio do centro projetado nos trechos parados).
"use strict";
const fs = require("fs");
const j = JSON.parse(fs.readFileSync(process.argv[2]));
const F = j.frames, q = (a, p) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const f2 = (v) => (Number.isFinite(v) ? v.toFixed(1) : "-");
const dur = (F[F.length - 1].t - F[0].t) / 1000;
console.log(`${j.v} · fonte ${j.fonte} · FOV ${j.fov} · processamento ${j.proc} px · ${F.length} quadros em ${dur.toFixed(1)} s = ${(F.length / dur).toFixed(1)} quadros/s`);
console.log(`atraso da tela ms: mediana ${f2(q(F.map((f) => f.lat), 0.5))} p95 ${f2(q(F.map((f) => f.lat), 0.95))} · visão ms: mediana ${f2(q(F.map((f) => f.ms.total), 0.5))} p95 ${f2(q(F.map((f) => f.ms.total), 0.95))} (detecção ${f2(q(F.map((f) => f.ms.det), 0.5))})`);
const withPose = F.filter((f) => f.H), one = withPose.filter((f) => f.used.length === 1);
console.log(`sem pose: ${F.length - withPose.length} · só 1 marcador: ${one.length} · marcadores usados por quadro: mediana ${q(withPose.map((f) => f.used.length), 0.5)} · erro de reprojeção px: mediana ${f2(q(withPose.map((f) => f.rms), 0.5))} p95 ${f2(q(withPose.map((f) => f.rms), 0.95))}`);
// tremor: centro da área dos marcadores projetado na imagem; trechos de 6+ quadros em que ele andou < 3 px entre quadros
let box = null; for (const e of Object.values(j.layout || {})) if (e.ok) for (const p of e.c) box = box ? [Math.min(box[0], p[0]), Math.min(box[1], p[1]), Math.max(box[2], p[0]), Math.max(box[3], p[1])] : [p[0], p[1], p[0], p[1]];
if (box) {
  const c = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], ap = (H, p) => { const w = H[6] * p[0] + H[7] * p[1] + H[8]; return [(H[0] * p[0] + H[1] * p[1] + H[2]) / w, (H[3] * p[0] + H[4] * p[1] + H[5]) / w]; };
  const P = F.map((f) => (f.H ? ap(f.H, c) : null)), runs = []; let cur = [];
  for (let i = 1; i < P.length; i++) { if (P[i] && P[i - 1] && Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]) < 3) cur.push(P[i]); else { if (cur.length >= 6) runs.push(cur); cur = []; } }
  if (cur.length >= 6) runs.push(cur);
  const sd = runs.map((r) => { const m = [0, 1].map((k) => r.reduce((s, p) => s + p[k], 0) / r.length); return Math.sqrt(r.reduce((s, p) => s + (p[0] - m[0]) ** 2 + (p[1] - m[1]) ** 2, 0) / r.length); });
  console.log(`tremor (trechos parados: ${runs.length}, ${runs.reduce((s, r) => s + r.length, 0)} quadros): desvio do centro da grade px mediana ${f2(q(sd, 0.5))} máx ${f2(sd.length ? Math.max(...sd) : NaN)}`);
}
