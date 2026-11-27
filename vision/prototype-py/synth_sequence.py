"""Sequência simulada de jogo (câmera fixa no suporte) com MÃO passando, para testar o rastreamento.
Gera quadros + lista de eventos esperados. Uso:
  python3 synth_sequence.py <tapete> <cartas_full> <deck.json> <saida> [semente]"""
import json, math, os, sys
import cv2, numpy as np
from register_mat import register
from synth_field import card_back, dress, paste


def draw_hand(img, tip, from_dir, size, rng_seed):
    """Mão estilizada (palma + dedos + antebraço até a borda), cor de pele, com sombra suave."""
    rng = np.random.default_rng(rng_seed)
    skin = (int(rng.integers(90, 140)), int(rng.integers(130, 175)), int(rng.integers(180, 225)))
    d = np.array(from_dir, np.float32); d /= np.linalg.norm(d); n = np.array([-d[1], d[0]])
    palm = np.array(tip, np.float32) + d * size * 0.9
    over = img.copy()
    cv2.ellipse(over, tuple(palm.astype(int)), (int(size * 0.55), int(size * 0.65)),
                math.degrees(math.atan2(d[1], d[0])), 0, 360, skin, -1)
    for i in range(4):                                   # dedos
        base = palm - d * size * 0.45 + n * size * (-0.36 + 0.24 * i)
        end = base - d * size * (0.55 + 0.1 * (i in (1, 2)))
        cv2.line(over, tuple(base.astype(int)), tuple(end.astype(int)), skin, int(size * 0.17))
    arm_end = palm + d * 4000
    cv2.line(over, tuple(palm.astype(int)), tuple(arm_end.astype(int)), skin, int(size * 0.8))
    shadow = cv2.GaussianBlur((np.any(over != img, axis=2)).astype(np.float32), (0, 0), size * 0.15)
    out = img.astype(np.float32) * (1 - 0.25 * shadow[..., None])
    m = np.any(over != img, axis=2)
    out[m] = over[m]
    return out.astype(np.uint8)


def main():
    mat_p, cards_dir, deck_p, out_dir = sys.argv[1:5]
    seed = int(sys.argv[5]) if len(sys.argv) > 5 else 3
    rng = np.random.default_rng(seed); os.makedirs(out_dir, exist_ok=True)
    base = cv2.resize(cv2.imread(mat_p), None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC)
    res, _ = register(cv2.resize(base, None, fx=1 / 3, fy=1 / 3))
    Z = {k: np.array(v) * 3 for k, v in res["zones"].items()}; zl = res["zone_size_px"][1] * 3
    deck = {c["name"]: c for c in json.load(open(deck_p))["cards"]}
    card_img = lambda n: cv2.imread(os.path.join(cards_dir, f"{deck[n]['passcode']}.jpg"))
    back = card_back(400, 584)
    # ---- roteiro: (quadro, ação) ----
    field = {}               # zona -> dict(name, pos, face, img)
    script, expected = [], []
    f = 0
    def hold(n):
        nonlocal f
        for _ in range(n): script.append((f, None)); f += 1
    def act(zone, change, ev, hand_frames=5, from_dir=(0.2, 1)):
        nonlocal f
        for i in range(hand_frames):
            p = Z[zone] + np.array(from_dir) * zl * (1.2 - 1.2 * min(i, hand_frames - 1 - i) / max(1, (hand_frames - 1) / 2))
            script.append((f, ("hand", p, from_dir, change if i == hand_frames // 2 else None))); f += 1
        if ev: expected.append(ev)
    def put(zone, name, pos="ATK", face="UP"):
        im = back if face == "DOWN" else card_img(name)
        return ("put", zone, {"name": name, "pos": pos, "face": face, "img": dress(im, rng), "ang": rng.uniform(-3, 3)})
    hold(4)
    act("A_MONSTER_3", put("A_MONSTER_3", "Surfacing Big Jaws"), ("SUMMONED", "A_MONSTER_3", "Surfacing Big Jaws", "ATK"))
    hold(6)
    act("A_ST_2", put("A_ST_2", "Torpedo Takedown", face="DOWN"), ("SUMMONED", "A_ST_2", None, "ATK"))
    hold(6)
    act("A_MONSTER_3", ("rotate", "A_MONSTER_3"), ("POSITION_CHANGED", "A_MONSTER_3", "Surfacing Big Jaws", "DEF"))
    hold(6)
    # mão passa por cima de várias cartas SEM mudar nada (não pode gerar evento)
    for z in ("A_MONSTER_3", "A_ST_2", "A_MONSTER_4"):
        act(z, None, None, hand_frames=4, from_dir=(0.6, 1))
    hold(6)
    act("B_MONSTER_2", put("B_MONSTER_2", "Number C32: Shark Drake LeVeiss"), ("SUMMONED", "B_MONSTER_2", "Number C32: Shark Drake LeVeiss", "ATK"), from_dir=(0, -1))
    hold(6)
    act("A_ST_2", ("flip", "A_ST_2", "Torpedo Takedown"), ("FLIPPED_UP", "A_ST_2", "Torpedo Takedown", "ATK"))
    hold(6)
    act("A_MONSTER_3", ("remove", "A_MONSTER_3"), ("LEFT_FIELD", "A_MONSTER_3", None, None))
    hold(8)
    # ---- câmera fixa do jogador A ----
    H_, W_ = base.shape[:2]; t = 0.18
    src = np.float32([[0, 0], [W_, 0], [W_, H_], [0, H_]])
    dst = np.float32([[W_ * t, H_ * t * 0.6], [W_ * (1 - t), H_ * t * 0.6], [W_, H_], [0, H_]])
    M = cv2.getPerspectiveTransform(src, dst)
    def cam(im, light, jit):
        T = np.array([[1, 0, jit[0]], [0, 1, jit[1]], [0, 0, 1]], np.float32)   # vibração de ±1 px
        o = cv2.warpPerspective(im, T @ M, (W_, H_), borderValue=(40, 40, 40)).astype(np.float32) * light
        o = cv2.GaussianBlur(np.clip(o, 0, 255).astype(np.uint8), (0, 0), 0.9)
        o = np.clip(o + rng.normal(0, 3, o.shape), 0, 255).astype(np.uint8)
        return cv2.resize(o, (1920, int(1920 * H_ / W_)))
    cv2.imwrite(os.path.join(out_dir, "vazio.jpg"), cam(base, 1.0, (0, 0)))
    for fr, a in script:
        if a and a[3] is not None:
            ch = a[3]
            if ch[0] == "put": field[ch[1]] = ch[2]
            elif ch[0] == "rotate": field[ch[1]]["pos"] = "DEF"
            elif ch[0] == "flip":
                field[ch[1]]["face"] = "UP"; field[ch[1]]["img"] = dress(card_img(ch[2]), rng)
            elif ch[0] == "remove": field.pop(ch[1])
        scene = base.copy()
        for z, c in field.items():
            ang = (0 if z.startswith("A_") or z.startswith("EMZ") else 180) + (90 if c["pos"] == "DEF" else 0) + c["ang"]
            paste(scene, c["img"], Z[z], ang, zl * 0.93)
        if a:
            scene = draw_hand(scene, a[1], a[2], zl * 0.45, fr)
        img = cam(scene, rng.uniform(0.96, 1.04), rng.uniform(-1, 1, 2))
        cv2.imwrite(os.path.join(out_dir, f"f{fr:03d}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, 88])
    json.dump(expected, open(os.path.join(out_dir, "esperado.json"), "w"), ensure_ascii=False)
    print(f, "quadros;", len(expected), "eventos esperados")


if __name__ == "__main__":
    main()
