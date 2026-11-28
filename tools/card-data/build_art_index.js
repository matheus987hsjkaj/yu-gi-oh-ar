/* Gera o índice de identificação de cartas para o navegador (web-ar-teste/cartas-indice.json).
 * Para cada arte: pontos ORB (posição + descritor binário de 32 bytes), calculados com a MESMA
 * biblioteca (OpenCV.js) usada no celular. Não guarda a imagem, só a "impressão digital".
 * Uso: node build_art_index.js <pasta com list.json e <art>.rgba 320x320> <saida.json>
 */
const fs = require('fs');
let cv = require('../../web-ar-teste/lib/opencv-4.10.0.js');
(async () => {
  if (cv instanceof Promise) cv = await cv; else if (!cv.Mat) await new Promise((r) => (cv.onRuntimeInitialized = r));
  const [dir, outPath] = process.argv.slice(2);
  const list = JSON.parse(fs.readFileSync(dir + '/list.json'));
  const orb = new cv.ORB(500), out = [];
  for (const [art, passcode, name] of list) {
    const rgba = cv.matFromArray(320, 320, cv.CV_8UC4, Array.from(fs.readFileSync(`${dir}/${art}.rgba`)));
    const g = new cv.Mat(); cv.cvtColor(rgba, g, cv.COLOR_RGBA2GRAY);
    const kp = new cv.KeyPointVector(), des = new cv.Mat(), none = new cv.Mat();
    orb.detectAndCompute(g, none, kp, des);
    const pts = []; for (let i = 0; i < kp.size(); i++) { const p = kp.get(i).pt; pts.push(Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10); }
    out.push({ art: Number(art), passcode, name, n: des.rows, pts, des: Buffer.from(des.data).toString('base64') });
    [rgba, g, kp, des, none].forEach((m) => m.delete());
  }
  fs.writeFileSync(outPath, JSON.stringify({ size: 320, feats: 500, cards: out }));
  console.log(out.length, 'artes;', (fs.statSync(outPath).size / 1024).toFixed(0), 'KB');
  process.exit(0);
})();
