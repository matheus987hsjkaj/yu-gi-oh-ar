"""Acrescenta cartas ao reconhecimento do app (web-ar-teste/cartas-indice.json e cartas-tipos.json).

Uso, na raiz do repositório (precisa de Python 3 com Pillow ou OpenCV, e de Node):
    python tools/card-data/add_cards.py 43138260 [outro passcode ...]
Para cada passcode: baixa nome/tipo (API do YGOPRODeck) e a arte recortada, reduz para 320 × 320 (mesmo tamanho das
outras artes do índice), calcula os pontos ORB com o mesmo OpenCV.js do celular (build_art_index.js) e junta ao índice.
Carta que já está no índice é substituída. Opção --img PASSCODE=arquivo.jpg usa uma imagem local (só a ARTE, recortada)
em vez de baixar; com ela, --name PASSCODE="Nome" e --type PASSCODE="Effect Monster" dão nome e tipo.
"""
import json, os, subprocess, sys, tempfile, urllib.request

API = "https://db.ygoprodeck.com/api/v7/cardinfo.php?id={}"
ART = "https://images.ygoprodeck.com/images/cards_cropped/{}.jpg"
ROOT = os.getcwd()
INDEX = os.path.join(ROOT, "web-ar-teste", "cartas-indice.json")
TYPES = os.path.join(ROOT, "web-ar-teste", "cartas-tipos.json")
BUILD = os.path.join(ROOT, "tools", "card-data", "build_art_index.js")


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "yu-gi-oh-ar/1.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def to_rgba_320(data):
    try:
        from PIL import Image
        import io
        return Image.open(io.BytesIO(data)).convert("RGBA").resize((320, 320), Image.LANCZOS).tobytes()
    except ImportError:
        import cv2, numpy as np
        im = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        if im is None:
            sys.exit("não consegui ler a imagem")
        return cv2.cvtColor(cv2.resize(im, (320, 320), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGBA).tobytes()


def main(argv):
    local, names, ctypes, codes = {}, {}, {}, []
    it = iter(argv)
    for a in it:
        if a in ("--img", "--name", "--type"):
            k, v = next(it).split("=", 1); {"--img": local, "--name": names, "--type": ctypes}[a][k] = v
        else:
            codes.append(a)
    if not codes:
        sys.exit(__doc__)
    for p in (INDEX, TYPES, BUILD):
        if not os.path.exists(p):
            sys.exit(f"não achei {p} (rode na raiz do repositório)")
    tmp = tempfile.mkdtemp(prefix="cartas_")
    lst, types = [], {}
    for code in codes:
        if code in local:
            name, ctype, img = names.get(code, f"Carta {code}"), ctypes.get(code), open(local[code], "rb").read()
        else:
            info = json.loads(get(API.format(code)))["data"][0]
            name, ctype, img = info["name"], info["type"], get(ART.format(code))
        open(os.path.join(tmp, f"{code}.rgba"), "wb").write(to_rgba_320(img))
        lst.append([code, code, name])
        if ctype:
            types[code] = ctype
        print(f"{code}: {name} ({ctype or 'tipo desconhecido'})")
    json.dump(lst, open(os.path.join(tmp, "list.json"), "w"))
    out = os.path.join(tmp, "novas.json")
    subprocess.run(["node", BUILD, tmp, out], check=True)
    new = json.load(open(out))["cards"]
    idx = json.load(open(INDEX, encoding="utf-8"))
    keep = [c for c in idx["cards"] if str(c["passcode"]) not in codes]
    for c in new:                                   # mesmo formato das entradas existentes (número: o app compara com ===)
        c["art"], c["passcode"] = int(c["art"]), int(c["passcode"])
    idx["cards"] = keep + new
    json.dump(idx, open(INDEX, "w", encoding="utf-8"), separators=(",", ":"))
    t = json.load(open(TYPES, encoding="utf-8"))
    t.update(types)
    json.dump(t, open(TYPES, "w", encoding="utf-8", newline="\n"), ensure_ascii=False, indent=0, sort_keys=True)
    print(f"índice: {len(idx['cards'])} artes ({len(new)} novas/atualizadas)")


if __name__ == "__main__":
    main(sys.argv[1:])
