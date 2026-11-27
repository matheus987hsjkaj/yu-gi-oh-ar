"""Avalia o leitor do campo nas cenas sintéticas (gabarito por zona).
Uso: python3 eval_field.py <pasta_cenas> <pasta_refs_do_deck>"""
import glob, json, os, sys, time, collections
import cv2, numpy as np
import identify_card as ic
from field_reader import FieldReader

folder, refs_dir = sys.argv[1], sys.argv[2]
refs = ic.load_refs(refs_dir)
back = cv2.imread(os.path.join(folder, "card_back.png"))
TOP = cv2.imread(sys.argv[3]) if len(sys.argv) > 3 else None   # foto de cima do tapete (cadastro em 2 etapas)
st = collections.Counter(); errors = []
t_reg, t_read = [], []
for jf in sorted(glob.glob(os.path.join(folder, "scene???.json"))):
    gt = json.load(open(jf)); base = jf[:-5]
    t = time.perf_counter(); fr = FieldReader(cv2.imread(base + "_vazio.jpg"), refs, back, top_img=TOP); t_reg.append(time.perf_counter() - t)
    img = cv2.imread(base + ".jpg")
    t = time.perf_counter(); out = fr.read(img); t_read.append(time.perf_counter() - t)
    for k, o in out.items():
        g = gt.get(k, {"occupied": False})
        st["zonas"] += 1
        if o["occupied"] != g["occupied"]:
            st["ocupacao_errada"] += 1; errors.append((os.path.basename(base), k, "ocupação", g.get("name"), o.get("card"))); continue
        if not g["occupied"]:
            continue
        st["ocupadas"] += 1
        if o["position"] != g["position"]:
            st["posicao_errada"] += 1; errors.append((os.path.basename(base), k, "posição", g["position"], o["position"]))
        if o["face"] != g["face"]:
            st["face_errada"] += 1; errors.append((os.path.basename(base), k, "face", g["face"], o["face"])); continue
        if g["face"] == "UP":
            st["face_up"] += 1
            if o["card"] == g["name"]:
                st["id_certa"] += 1; st["id_certa_confiante"] += o["confident"]
            else:
                st["id_errada"] += 1; st["id_errada_confiante"] += o["confident"]
                errors.append((os.path.basename(base), k, "carta", g["name"], f'{o["card"]} ({o["score"]} vs {o["second_score"]})'))
print(dict(st))
print(f"cadastro: {np.median(t_reg):.1f}s | leitura do campo inteiro: {np.median(t_read):.1f}s (CPU do servidor, sem otimização)")
for e in errors[:30]: print("  ERRO", e)
