"""Cenas de teste do LEITOR DO CAMPO: tapete real + cartas reais do deck nas zonas, com gabarito.
Simula: sleeve, reflexo de luz, rotação leve, deslocamento, perspectiva da câmera do jogador A,
mudança de luz entre o cadastro (vazio) e o jogo, desfoque, ruído e JPEG.
Uso: python3 synth_field.py <tapete_vazio> <pasta_cartas_full> <deck.json> <saida> <n> [semente]
"""
import json, os, sys, math
import cv2
import numpy as np
from register_mat import register


def card_back(w, h):
    b = np.zeros((h, w, 3), np.uint8); b[:] = (25, 55, 110)                # marrom
    cv2.ellipse(b, (w // 2, h // 2), (int(w * 0.38), int(h * 0.30)), 0, 0, 360, (10, 10, 10), -1)
    for i in range(6):
        cv2.ellipse(b, (w // 2, h // 2), (int(w * (0.36 - 0.05 * i)), int(h * (0.28 - 0.04 * i))), 15 * i, 0, 300,
                    (40, 90, 160), max(1, w // 60))
    cv2.rectangle(b, (0, 0), (w - 1, h - 1), (15, 30, 60), max(2, w // 30))
    return b


def dress(card, rng):
    """Sleeve (borda azul translúcida) + reflexo (mancha clara)."""
    h, w = card.shape[:2]
    pad = int(0.035 * w)
    out = cv2.copyMakeBorder(card, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=(160, 70, 40))
    H, W = out.shape[:2]
    if rng.random() < 0.7:
        g = np.zeros((H, W), np.float32)
        cv2.ellipse(g, (int(rng.uniform(0.2, 0.8) * W), int(rng.uniform(0.2, 0.8) * H)),
                    (int(W * rng.uniform(0.15, 0.4)), int(H * rng.uniform(0.05, 0.15))), rng.uniform(0, 180), 0, 360, 1, -1)
        g = cv2.GaussianBlur(g, (0, 0), W * 0.06) * rng.uniform(0.15, 0.45)
        out = np.clip(out + g[..., None] * 255, 0, 255).astype(np.uint8)
    return out


def paste(dst, src, center, angle_deg, scale_to):
    """Cola src rotacionada em dst; scale_to = altura final (px) do lado longo original."""
    h, w = src.shape[:2]
    s = scale_to / h
    M = cv2.getRotationMatrix2D((w / 2, h / 2), angle_deg, s)
    M[0, 2] += center[0] - w / 2; M[1, 2] += center[1] - h / 2
    warped = cv2.warpAffine(src, M, (dst.shape[1], dst.shape[0]))
    mask = cv2.warpAffine(np.full((h, w), 255, np.uint8), M, (dst.shape[1], dst.shape[0]))
    dst[mask > 0] = warped[mask > 0]


def main():
    mat_p, cards_dir, deck_p, out_dir, n = sys.argv[1:6]
    n = int(n); rng = np.random.default_rng(int(sys.argv[6]) if len(sys.argv) > 6 else 5)
    os.makedirs(out_dir, exist_ok=True)
    base = cv2.imread(mat_p)
    base = cv2.resize(base, None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC)   # simula foto de alta resolução
    res, _ = register(cv2.resize(base, None, fx=1 / 3, fy=1 / 3))
    zones = {k: [v[0] * 3, v[1] * 3] for k, v in res["zones"].items()}
    zl = res["zone_size_px"][1] * 3                                   # lado longo da zona (px)
    deck = json.load(open(deck_p))["cards"]
    mons = [c for c in deck if "Monster" in c["type"] and "XYZ" not in c["type"]]
    xyz = [c for c in deck if "XYZ" in c["type"]]
    sts = [c for c in deck if "Spell" in c["type"] or "Trap" in c["type"]]
    imgs = {}
    def load(pc):
        if pc not in imgs:
            imgs[pc] = cv2.imread(os.path.join(cards_dir, f"{pc}.jpg"))
        return imgs[pc]
    back = card_back(400, 584)
    cv2.imwrite(os.path.join(out_dir, "card_back.png"), back)
    for i in range(n):
        scene = base.copy(); gt = {}
        keys = list(zones.keys())
        chosen = rng.choice(keys, size=int(rng.integers(6, 12)), replace=False)
        for k in chosen:
            role = k.split("_", 1)[1] if not k.startswith("EMZ") else "EMZ"
            if role.startswith("MONSTER") or role == "EMZ":
                c = (xyz if (role == "EMZ" or rng.random() < 0.3) else mons)[int(rng.integers(0, len(xyz if (role == "EMZ") else mons)))] if role != "EMZ" else xyz[int(rng.integers(0, len(xyz)))]
                pos = "DEF" if rng.random() < 0.3 else "ATK"
                down = pos == "DEF" and "XYZ" not in c["type"] and rng.random() < 0.5
            elif role.startswith("ST_") or role == "FIELD":
                c = sts[int(rng.integers(0, len(sts)))]; pos = "ATK"; down = rng.random() < 0.3
            else:
                continue                                              # deck/GY/extra: não testados aqui
            img = back if down else load(c["passcode"])
            face_angle = 0 if k.startswith("A_") or k.startswith("EMZ") else 180   # B vê do outro lado
            ang = face_angle + (90 if pos == "DEF" else 0) + rng.uniform(-4, 4)
            cx, cy = zones[k]; cx += rng.uniform(-0.04, 0.04) * zl; cy += rng.uniform(-0.04, 0.04) * zl
            paste(scene, dress(img, rng), (cx, cy), ang, zl * 0.93)
            gt[k] = {"occupied": True, "position": pos, "face": "DOWN" if down else "UP",
                     "passcode": None if down else c["passcode"], "name": None if down else c["name"]}
        # câmera do jogador A: perspectiva (topo mais estreito), rotação leve
        H_, W_ = scene.shape[:2]
        t = rng.uniform(0.08, 0.25); r = math.radians(rng.uniform(-4, 4))
        src = np.float32([[0, 0], [W_, 0], [W_, H_], [0, H_]])
        dst = np.float32([[W_ * t, H_ * t * 0.6], [W_ * (1 - t), H_ * t * 0.6], [W_, H_], [0, H_]])
        c0 = dst.mean(0); R = np.float32([[math.cos(r), -math.sin(r)], [math.sin(r), math.cos(r)]])
        dst = (dst - c0) @ R.T + c0
        M = cv2.getPerspectiveTransform(src, dst)
        def cam(im, light):
            o = cv2.warpPerspective(im, M, (W_, H_), borderValue=(40, 40, 40)).astype(np.float32) * light
            o = cv2.GaussianBlur(np.clip(o, 0, 255).astype(np.uint8), (0, 0), rng.uniform(0.5, 1.6))
            o = np.clip(o + rng.normal(0, 4, o.shape), 0, 255).astype(np.uint8)
            o = cv2.resize(o, (1920, int(1920 * H_ / W_)))              # resolução de celular
            ok, e = cv2.imencode(".jpg", o, [cv2.IMWRITE_JPEG_QUALITY, 85]); return cv2.imdecode(e, 1)
        cv2.imwrite(os.path.join(out_dir, f"scene{i:03d}_vazio.jpg"), cam(base, 1.0))
        cv2.imwrite(os.path.join(out_dir, f"scene{i:03d}.jpg"), cam(scene, rng.uniform(0.85, 1.15)))
        json.dump(gt, open(os.path.join(out_dir, f"scene{i:03d}.json"), "w"), ensure_ascii=False)
    print(n, "cenas geradas")


if __name__ == "__main__":
    main()
