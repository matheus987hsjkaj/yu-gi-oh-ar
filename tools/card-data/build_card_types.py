"""Gera web-ar-teste/cartas-tipos.json ({passcode: tipo}) para as cartas do índice de artes.
Fontes: data/decks/*.json e data/cards/initial_set.json (campo "type"). Uso, na raiz do repo:
    python tools/card-data/build_card_types.py
"""
import glob, json, sys
idx = json.load(open("web-ar-teste/cartas-indice.json", encoding="utf-8"))["cards"]
types = {}
for f in ["data/cards/initial_set.json"] + sorted(glob.glob("data/decks/*.json")):
    for c in json.load(open(f, encoding="utf-8"))["cards"]:
        if c.get("type"):
            types[c["passcode"]] = c["type"]
out, missing = {}, []
for c in idx:
    if c["passcode"] in types: out[str(c["passcode"])] = types[c["passcode"]]
    elif c["name"] not in missing: missing.append(c["name"])
json.dump(out, open("web-ar-teste/cartas-tipos.json", "w", encoding="utf-8", newline="\n"), ensure_ascii=False, indent=0, sort_keys=True)
print(len(out), "cartas com tipo;", "sem tipo:", missing or "nenhuma")
sys.exit(1 if missing else 0)
