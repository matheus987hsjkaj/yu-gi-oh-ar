"""Medidas dos modelos para o AR nativo do app: web-ar-teste/modelos/nativo.json.

Uso, na raiz do repositório (depois de add_models.py; precisa de: pip install playwright && playwright install chromium):
    python tools/models/native_metrics.py
Mede cada .glb de lista.json do mesmo jeito que ar3d.js (caixa do corpo animado no Idle, sem peças de efeito; desvio e giro
da guarda) e grava a escala final (metros por unidade do modelo, já com o "size" de modelos-config.js). O app lê este arquivo
pela internet: modelo novo ou substituído aparece sem instalar o app de novo.
"""
import json, os, sys
from playwright.sync_api import sync_playwright

ROOT = os.getcwd()
WEB = os.path.join(ROOT, "web-ar-teste")

JS = r"""async (ids) => {
  const THREE = await import('three');
  const { GLTFLoader } = await import('./lib/three-0.160.0/addons/loaders/GLTFLoader.js');
  const cfg = await import('./modelos-config.js');
  const src = await (await fetch('ar3d.js')).text();
  const cut = (name) => { const a = src.indexOf('function ' + name + '('); return src.slice(a, src.indexOf('\n}\n', a) + 3); };
  const consts = src.match(/^const CARD_L_M.*$/m)[0] + '\n' + src.match(/^const FX_NAME.*$/m)[0] + '\n';
  const fitScale = new Function('THREE', 'console', consts + cut('bodyBox') + cut('fitScale') + 'return fitScale;')(THREE, { log() {} });
  const out = {};
  for (const id of ids) {
    const g = await new GLTFLoader().loadAsync('modelos/' + id + '.glb');
    const obj = g.scene, mixer = new THREE.AnimationMixer(obj), actions = {};
    for (const c of g.animations) actions[c.name] = mixer.clipAction(c);
    const s = fitScale(g, obj, mixer, actions, id) * cfg.sizeOf(id);
    out[id] = { escala: +s.toPrecision(6), defShift: g.userData.defShift || null, defYaw: g.userData.defYaw || null, clipes: g.animations.map((c) => c.name) };
  }
  return out;
}"""


def main():
    lista = json.load(open(os.path.join(WEB, "modelos", "lista.json"), encoding="utf-8"))["modelos"]
    cards = {int(c["passcode"]): c["name"] for c in json.load(open(os.path.join(WEB, "cartas-indice.json"), encoding="utf-8"))["cards"]}

    def serve(route):
        p = route.request.url.split("app.test/", 1)[1].split("?")[0]
        if p == "m.html":
            return route.fulfill(content_type="text/html", body='<!doctype html><script type="importmap">{"imports":{"three":"./lib/three-0.160.0/three.module.min.js"}}</script>')
        route.fulfill(path=os.path.join(WEB, p), content_type="text/javascript" if p.endswith(".js") else "application/octet-stream")

    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("http://app.test/**", serve)
        page.goto("http://app.test/m.html")
        medidas = page.evaluate(JS, [m["id"] for m in lista])
        browser.close()
    if errors:
        sys.exit("\n".join(errors))
    modelos = [{**{k: m.get(k) for k in ("id", "arquivo", "passcode", "hash", "bytes")}, "nome": cards.get(m.get("passcode")) or m.get("carta"), **medidas[m["id"]]} for m in lista]
    json.dump({"modelos": modelos}, open(os.path.join(WEB, "modelos", "nativo.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"nativo.json: {len(modelos)} modelos; sem arte da carta no índice: " + ", ".join(m["id"] for m in modelos if m["passcode"] not in cards))


if __name__ == "__main__":
    main()
