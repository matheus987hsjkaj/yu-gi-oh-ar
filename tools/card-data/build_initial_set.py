"""Gera data/cards/initial_set.json e docs/fase1/08-tabela-cartas.md a partir de data/raw/cards/.
Armazena SOMENTE metadados (sem texto de efeito nem imagens). Uso: python3 tools/card-data/build_initial_set.py"""
import json, datetime, pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
groups = [l.rstrip("\n").split("\t") for l in open(ROOT / "tools/card-data/selection.tsv", encoding="utf-8")]
cards, rows = [], []
for i, (group, name) in enumerate(groups, 1):
    c = json.load(open(ROOT / f"data/raw/cards/{i:03d}.json", encoding="utf-8"))["data"][0]
    if c["name"] != name:
        raise SystemExit(f"Nome divergente: esperado {name!r}, API retornou {c['name']!r}")
    ft = c.get("frameType") or ""
    lv = c.get("level")
    rec = {
        "passcode": c["id"], "name": c["name"], "group": group, "type": c["type"], "frame_type": ft,
        "race": c.get("race"), "attribute": c.get("attribute"), "archetype": c.get("archetype"),
        "level": None if "xyz" in ft else lv, "rank": lv if "xyz" in ft else None,
        "link_rating": c.get("linkval"), "pendulum_scale": c.get("scale"),
        "atk": c.get("atk"), "def": c.get("def"),
        "art_ids": [im["id"] for im in c.get("card_images", [])],
    }
    cards.append(rec)
    lvl = (f"Rank {rec['rank']}" if rec["rank"] else f"Link-{rec['link_rating']}" if rec["link_rating"]
           else f"Nível {lv}" if lv else "—")
    na = lambda v: "—" if v is None else v
    rows.append(f"| {group} | {c['id']} | {c['name']} | {c['type']} | {c.get('attribute') or '—'} | "
                f"{c.get('race')} | {lvl} | {na(rec['atk'])}/{na(rec['def'])} | {len(rec['art_ids'])} |")

today = datetime.date.today().isoformat()
out = {"source": "YGOPRODeck API v7 (db.ygoprodeck.com)", "retrieved": today,
       "note": "Somente metadados. Texto de efeito e imagens não são versionados.", "cards": cards}
(ROOT / "data/cards/initial_set.json").write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
(ROOT / "docs/fase1/08-tabela-cartas.generated.md").write_text(
    "| Grupo | Passcode | Nome | Tipo | Atributo | Tipo de monstro / subtipo | Nível/Rank/Link | ATK/DEF | Artes |\n"
    "|---|---|---|---|---|---|---|---|---|\n" + "\n".join(rows) + "\n", encoding="utf-8")
print(f"{len(cards)} cartas gravadas.")
