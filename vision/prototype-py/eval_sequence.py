"""Avalia o rastreamento numa sequência simulada. Uso: python3 eval_sequence.py <pasta_seq> <refs_deck> <foto_de_cima> <verso.png>"""
import glob, json, os, sys, time
import cv2
import identify_card as ic
from field_reader import FieldReader
from tracker import DuelTracker

seq, refs_dir, top, back = sys.argv[1:5]
refs = ic.load_refs(refs_dir)
fr = FieldReader(cv2.imread(os.path.join(seq, "vazio.jpg")), refs, cv2.imread(back), top_img=cv2.imread(top))
tr = DuelTracker(fr)
got = []
t0 = time.perf_counter()
frames = sorted(glob.glob(os.path.join(seq, "f*.jpg")))
for f in frames:
    for e in tr.step(cv2.imread(f)):
        got.append(e)
        print(f"  quadro {e['frame']:3d}: {e['type']:16s} {e['zone']:18s} {e.get('card')} {e.get('position','')} {e.get('face','')}")
dt = (time.perf_counter() - t0) / len(frames)
exp = json.load(open(os.path.join(seq, "esperado.json")))
ok = 0; used = set()
for (typ, zone, card, pos) in exp:
    m = [i for i, e in enumerate(got) if i not in used and e["type"] == typ and e["zone"] == zone
         and (card is None or e.get("card") == card) and (pos is None or e.get("position") == pos)]
    if m: ok += 1; used.add(m[0])
    else: print("  FALTOU:", typ, zone, card, pos)
falsos = [e for i, e in enumerate(got) if i not in used]
print(f"\nEventos esperados encontrados: {ok}/{len(exp)} | eventos falsos: {len(falsos)}")
for e in falsos: print("  FALSO:", e)
print(f"Tempo médio por quadro: {dt:.2f}s | leituras de zona: {tr.stats['zone_reads']} | reaproveitadas: {tr.stats['zone_reuses']}")
