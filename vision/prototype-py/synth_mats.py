"""Gera tapetes de duelo SINTÉTICOS com estilos variados e o gabarito (posição real de cada zona).
Objetivo: medir se o cadastro automático funciona sem depender de cor, arte ou estilo do tapete.

Uso: python3 synth_mats.py <pasta_saida> <quantidade> [semente]
Saída: matNNNN.jpg + matNNNN.json (gabarito: centro de cada zona em pixels, por papel)
"""
import json, math, os, random, sys
import cv2
import numpy as np
from mat_layout import ROLE_GRID, EMZ_COLS

STYLES = ["filled", "outline", "double", "rounded", "dashed", "corners"]


def rand_color(rng, avoid=None, min_dist=0):
    for _ in range(50):
        c = tuple(int(v) for v in rng.integers(0, 256, 3))
        if avoid is None or np.linalg.norm(np.array(c) - np.array(avoid)) >= min_dist:
            return c
    return c


def background(rng, w, h):
    base = np.array(rand_color(rng), np.float32)
    img = np.ones((h, w, 3), np.float32) * base
    # gradiente
    g = np.linspace(0, 1, w if rng.random() < 0.5 else h, dtype=np.float32)
    g = g[None, :, None] if g.size == w else g[:, None, None]
    img += (g - 0.5) * rng.uniform(-80, 80, 3).astype(np.float32)
    # textura (ruído borrado)
    noise = rng.normal(0, 1, (h // 8 + 1, w // 8 + 1, 3)).astype(np.float32)
    noise = cv2.resize(noise, (w, h), interpolation=cv2.INTER_CUBIC)
    img += noise * rng.uniform(0, 30)
    img = np.clip(img, 0, 255).astype(np.uint8)
    # "arte" de fundo: linhas, círculos, texto
    for _ in range(int(rng.integers(5, 40))):
        col = rand_color(rng)
        k = rng.random()
        p1 = (int(rng.integers(0, w)), int(rng.integers(0, h)))
        if k < 0.4:
            p2 = (int(rng.integers(0, w)), int(rng.integers(0, h)))
            cv2.line(img, p1, p2, col, int(rng.integers(1, 6)), cv2.LINE_AA)
        elif k < 0.7:
            cv2.circle(img, p1, int(rng.integers(5, 120)), col, int(rng.choice([-1, 2, 4])), cv2.LINE_AA)
        else:
            txt = "".join(chr(int(c)) for c in rng.integers(65, 91, int(rng.integers(3, 10))))
            cv2.putText(img, txt, p1, cv2.FONT_HERSHEY_SIMPLEX, float(rng.uniform(0.6, 2.5)), col, 2, cv2.LINE_AA)
    return img, tuple(int(v) for v in base)


def draw_zone(img, rng, style, cx, cy, zw, zh, fill, line, label):
    x0, y0, x1, y1 = int(cx - zw / 2), int(cy - zh / 2), int(cx + zw / 2), int(cy + zh / 2)
    t = int(rng.integers(2, 6))
    if style == "filled":
        cv2.rectangle(img, (x0, y0), (x1, y1), fill, -1)
    elif style == "outline":
        cv2.rectangle(img, (x0, y0), (x1, y1), line, t)
    elif style == "double":
        m = int(min(zw, zh) * 0.12)
        cv2.rectangle(img, (x0 - m, y0 - m), (x1 + m, y1 + m), line, -1)
        cv2.rectangle(img, (x0, y0), (x1, y1), fill, -1)
    elif style == "rounded":
        r = int(min(zw, zh) * 0.15)
        cv2.rectangle(img, (x0 + r, y0), (x1 - r, y1), fill, -1)
        cv2.rectangle(img, (x0, y0 + r), (x1, y1 - r), fill, -1)
        for px, py in ((x0 + r, y0 + r), (x1 - r, y0 + r), (x0 + r, y1 - r), (x1 - r, y1 - r)):
            cv2.circle(img, (px, py), r, fill, -1, cv2.LINE_AA)
    elif style == "dashed":
        dash = int(min(zw, zh) * 0.12)
        for (a, b) in (((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))):
            L = int(math.hypot(b[0] - a[0], b[1] - a[1]))
            for s in range(0, L, dash * 2):
                e = min(s + dash, L)
                p = (int(a[0] + (b[0] - a[0]) * s / L), int(a[1] + (b[1] - a[1]) * s / L))
                q = (int(a[0] + (b[0] - a[0]) * e / L), int(a[1] + (b[1] - a[1]) * e / L))
                cv2.line(img, p, q, line, t)
    elif style == "corners":   # só "cantoneiras" em L — caso difícil
        L = int(min(zw, zh) * 0.25)
        for (px, py, dx, dy) in ((x0, y0, 1, 1), (x1, y0, -1, 1), (x0, y1, 1, -1), (x1, y1, -1, -1)):
            cv2.line(img, (px, py), (px + dx * L, py), line, t)
            cv2.line(img, (px, py), (px, py + dy * L), line, t)
    if label:
        cv2.putText(img, label[:10], (x0 + 4, int(cy)), cv2.FONT_HERSHEY_SIMPLEX, 0.35, line, 1, cv2.LINE_AA)


def make_mat(rng, kind):
    """kind: 'double' (2 jogadores) ou 'single' (1 jogador)."""
    style = str(rng.choice(STYLES))
    scale = rng.uniform(1.1, 1.6)                      # px por mm
    zw = rng.uniform(60, 68) * scale                   # largura da zona (carta + margem)
    zh = zw / rng.uniform(0.66, 0.76)                  # proporção perto da de carta
    pitch_x = zw + rng.uniform(6, 22) * scale
    pitch_y = zh + rng.uniform(6, 22) * scale
    mid_gap = zh + rng.uniform(10, 40) * scale         # distância entre as duas metades (linha das EMZ)
    rows_y = {}  # (half, row) -> y
    if kind == "double":
        rows_y[("A", 0)] = mid_gap            # a linha das EMZ fica em y = 0
        rows_y[("A", 1)] = mid_gap + pitch_y
        rows_y[("B", 0)] = -mid_gap
        rows_y[("B", 1)] = -mid_gap - pitch_y
    else:
        rows_y[("A", 0)] = 0.0
        rows_y[("A", 1)] = pitch_y
    ys = list(rows_y.values())
    margin = rng.uniform(40, 120) * scale
    W = int(7 * pitch_x + 2 * margin)
    H = int(max(ys) - min(ys) + zh + 2 * margin + (pitch_y if kind == "single" else 0))
    oy = margin + zh / 2 - min(ys) + (pitch_y if kind == "single" else 0)
    ox = margin + pitch_x / 2
    img, bg = background(rng, W, H)
    fill = rand_color(rng, avoid=bg, min_dist=90)
    line = rand_color(rng, avoid=bg, min_dist=110)
    per_zone_colors = rng.random() < 0.5               # cada tipo de zona com cor diferente?
    labels = rng.random() < 0.6
    gt = {}
    for (half, row), y in rows_y.items():
        for col in range(7):
            role = ROLE_GRID[(col, row)]
            x_col = col if half == "A" else 6 - col     # metade B é espelhada (vista do outro lado)
            cx, cy = ox + x_col * pitch_x, oy + y
            f = rand_color(rng, avoid=bg, min_dist=90) if per_zone_colors else fill
            draw_zone(img, rng, style, cx, cy, zw, zh, f, line, role if labels else "")
            gt[f"{half}_{role}"] = [cx, cy]
    emz_drawn = rng.random() < 0.85
    if kind == "double":
        y_emz = oy + (rows_y[("A", 0)] + rows_y[("B", 0)]) / 2
    else:
        y_emz = oy + rows_y[("A", 0)] - pitch_y
    for i, col in enumerate(EMZ_COLS):
        cx = ox + col * pitch_x
        if emz_drawn:
            draw_zone(img, rng, style, cx, y_emz, zw, zh, fill, line, "EMZ" if labels else "")
        gt[f"EMZ_{'L' if i == 0 else 'R'}"] = [cx, y_emz]
    if kind == "double" and rng.random() < 0.5:        # banidas opcionais, deitadas, perto do GY
        for half, col in (("A", 6), ("B", 0)):
            draw_zone(img, rng, style, ox + col * pitch_x, y_emz, zh, zw, fill, line, "")
    meta = {"kind": kind, "style": style, "emz_drawn": emz_drawn, "zone_px": [zw, zh]}
    return img, gt, meta


def degrade(img, gt, rng):
    """Perspectiva leve (foto quase de cima), rotação, luz, desfoque, ruído, JPEG."""
    h, w = img.shape[:2]
    pad = int(0.08 * max(w, h))
    big = cv2.copyMakeBorder(img, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=rand_color(rng))
    H_, W_ = big.shape[:2]
    src = np.float32([[pad, pad], [pad + w, pad], [pad + w, pad + h], [pad, pad + h]])
    j = 0.05 * min(w, h)
    dst = src + rng.uniform(-j, j, (4, 2)).astype(np.float32)
    ang = math.radians(rng.uniform(-7, 7))
    c = np.float32([W_ / 2, H_ / 2])
    R = np.float32([[math.cos(ang), -math.sin(ang)], [math.sin(ang), math.cos(ang)]])
    dst = (dst - c) @ R.T + c
    M = cv2.getPerspectiveTransform(src, dst.astype(np.float32))
    out = cv2.warpPerspective(big, M, (W_, H_), borderMode=cv2.BORDER_REPLICATE)
    pts = np.float32([[v[0] + pad, v[1] + pad] for v in gt.values()]).reshape(-1, 1, 2)
    pts = cv2.perspectiveTransform(pts, M).reshape(-1, 2)
    gt2 = {k: [float(p[0]), float(p[1])] for k, p in zip(gt.keys(), pts)}
    # iluminação não uniforme
    gx = np.linspace(rng.uniform(0.6, 1.1), rng.uniform(0.9, 1.3), W_, dtype=np.float32)
    gy = np.linspace(rng.uniform(0.7, 1.1), rng.uniform(0.9, 1.2), H_, dtype=np.float32)
    out = np.clip(out.astype(np.float32) * (gy[:, None] * gx[None, :])[..., None], 0, 255).astype(np.uint8)
    s = rng.uniform(0, 1.3)
    if s > 0.3:
        out = cv2.GaussianBlur(out, (0, 0), s)
    out = np.clip(out + rng.normal(0, rng.uniform(0, 8), out.shape), 0, 255).astype(np.uint8)
    ok, enc = cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, int(rng.integers(60, 95))])
    return cv2.imdecode(enc, cv2.IMREAD_COLOR), gt2


def main():
    out_dir, n = sys.argv[1], int(sys.argv[2])
    seed = int(sys.argv[3]) if len(sys.argv) > 3 else 1234
    rng = np.random.default_rng(seed)
    os.makedirs(out_dir, exist_ok=True)
    for i in range(n):
        kind = "double" if rng.random() < 0.6 else "single"
        img, gt, meta = make_mat(rng, kind)
        img, gt = degrade(img, gt, rng)
        cv2.imwrite(os.path.join(out_dir, f"mat{i:04d}.jpg"), img)
        json.dump({"meta": meta, "zones": gt}, open(os.path.join(out_dir, f"mat{i:04d}.json"), "w"))
    print(f"{n} tapetes gerados em {out_dir}")


if __name__ == "__main__":
    main()
