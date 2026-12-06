"""Biblioteca de modelos 3D do site (web-ar-teste/modelos/ + lista.json). O app lê a lista; não precisa mexer no código.

Uso, na raiz do repositório:
    python tools/models/add_models.py "C:/pasta/com/glbs" [outro.glb ...] [--carta arquivo.glb=PASSCODE]
Para cada .glb: id = nome do arquivo sem "_v1"/" v2" (minúsculas, "_"), copia para web-ar-teste/modelos/<id>.glb e
liga à carta: 1º --carta, 2º a tabela CONHECIDOS abaixo, 3º o nome mais parecido do índice de cartas (mostra o palpite;
abaixo de 60% de semelhança fica sem carta e o app só liga pelo nome exato). Versões novas (mesmo id) substituem.
Depois: git add web-ar-teste/modelos && git commit && git push.
"""
import difflib, hashlib, json, os, re, shutil, sys

ROOT = os.getcwd()
DIR = os.path.join(ROOT, "web-ar-teste", "modelos")
LIST = os.path.join(DIR, "lista.json")
INDEX = os.path.join(ROOT, "web-ar-teste", "cartas-indice.json")
# arquivo (sem versão) -> (id, passcode). Ids iguais aos de modelos-config.js (tamanhos).
CONHECIDOS = {
    "abyss_shark": ("abyss_shark", 61496006), "bahamut": ("bahamut_shark", 440556), "big_jaws": ("big_jaws", 55697723),
    "cristal_shark": ("cristal_shark", 98881700), "drake_shark": ("drake_shark", 81096431), "hope_ray_lancer": ("hope_ray_lancer", 1269512),
    "hydrojato": ("hydrojato", 90315086), "kragen_spawn": ("kragen_spawn", 94942656), "nash_knight": ("nash_knight", 34876719),
    "number101_dark": ("number101_dark", 12744567), "number4_steal_kragen": ("number4_stealth_kragen", 67557908),
    "serra": ("buzzsaw_shark", 7150545), "shark_drake": ("shark_drake", 65676461), "shark_drake_leveiss": ("shark_drake_leveiss", 7628844),
    "silent_honor_ark": ("silent_honor_ark", 2419596), "variant_shark_lancer": ("valiant_shark_lancer", 23672629),
    "xyz_remora": ("xyz_remora", 43138260), "number4_stealth_kragen": ("number4_stealth_kragen", 67557908),
    "veiss_shark": ("veiss_shark", 613013), "spider_shark_n37": ("spider_shark_n37", 37279508), "spider_shark_s37": ("spider_shark_s37", 79625003),
    "cristalzero": ("cristalzero", 62070231), "zereot_mygratori": ("zereot_mygratori", 87640391), "cyxz_nash_knight": ("cxyz_nash_knight", 61374414), "cxyz_nash_knight": ("cxyz_nash_knight", 61374414),   # CXyz N.As.Ch. Knight (cartas-indice.json)
}


def stem(path):
    s = os.path.splitext(os.path.basename(path))[0].lower().strip()
    s = re.sub(r"[\s_-]v\d+$", "", s)
    return re.sub(r"[^a-z0-9]+", "_", s).strip("_")


def main(argv):
    forced, files = {}, []
    it = iter(argv)
    for a in it:
        if a == "--carta":
            k, v = next(it).split("=", 1); forced[stem(k)] = int(v)
        elif os.path.isdir(a):
            files += [os.path.join(a, f) for f in sorted(os.listdir(a)) if f.lower().endswith(".glb")]
        elif a.lower().endswith(".glb"):
            files.append(a)
    if not files:
        sys.exit(__doc__)
    os.makedirs(DIR, exist_ok=True)
    cards = json.load(open(INDEX, encoding="utf-8"))["cards"]
    names = {c["name"]: int(c["passcode"]) for c in cards}
    lst = json.load(open(LIST, encoding="utf-8")) if os.path.exists(LIST) else {"modelos": []}
    by_id = {m["id"]: m for m in lst["modelos"]}
    # versão mais nova de cada id (v2 > v1), pela ordem do nome
    chosen = {}
    for f in sorted(files, key=lambda p: os.path.basename(p).lower()):
        chosen[stem(f)] = f
    for st, f in chosen.items():
        mid, pc = CONHECIDOS.get(st, (st, None))
        if st in forced:
            pc = forced[st]
        how = "tabela" if st in CONHECIDOS else ""
        if pc is None and st not in CONHECIDOS:
            best = difflib.get_close_matches(st.replace("_", " "), [n.lower() for n in names], n=1, cutoff=0.6)
            if best:
                name = next(n for n in names if n.lower() == best[0]); pc = names[name]; how = f"palpite: {name}"
        if st in forced:
            how = "--carta"
        data = open(f, "rb").read()
        dst = os.path.join(DIR, mid + ".glb")
        shutil.copyfile(f, dst)
        card = next((n for n, p in names.items() if p == pc), None)
        by_id[mid] = {"id": mid, "arquivo": mid + ".glb", "passcode": pc, "carta": card, "bytes": len(data), "hash": hashlib.sha1(data).hexdigest()[:10]}
        print(f"{os.path.basename(f)} -> modelos/{mid}.glb  carta: {card or 'nenhuma (só pelo nome exato)'} {('(' + how + ')') if how else ''}")
    lst["modelos"] = sorted(by_id.values(), key=lambda m: m["id"])
    json.dump(lst, open(LIST, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"lista: {len(lst['modelos'])} modelos, {sum(m['bytes'] for m in lst['modelos']) / 1e6:.0f} MB")
    try:                                    # medidas para o AR nativo do app
        import native_metrics
        native_metrics.main()
    except ImportError:
        print("AVISO: instale o playwright e rode tools/models/native_metrics.py (o app nativo precisa de nativo.json)")


if __name__ == "__main__":
    main(sys.argv[1:])
