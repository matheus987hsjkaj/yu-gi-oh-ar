"""Cadastro automático de um tapete a partir de UMA foto de cima (aproximadamente), sem usar cores.

Etapas:
 1. Candidatos: retângulos com proporção de carta, achados em várias "visões" da imagem
    (níveis de cinza, bordas, limiar adaptativo) — não depende de cor nem de estilo.
 2. Agrupamento: candidatos com o mesmo centro viram uma zona; só ficam zonas de tamanho típico.
 3. Grade: as zonas são organizadas em linhas e colunas. As 2 (tapete individual) ou 4 (tapete duplo)
    linhas com mais zonas são as "linhas principais" (7 zonas cada no padrão oficial).
 4. Perspectiva: para cada metade, uma homografia liga a grade ideal (coluna, linha) à imagem.
    Isso corrige a perspectiva e PREENCHE zonas que não foram detectadas.
 5. Papéis: atribuídos pela posição na grade oficial (mat_layout.py), nunca pela cor.

Uso: python3 register_mat.py <imagem> [saida_overlay.png]
"""
import collections, json, sys
import cv2
import numpy as np
from mat_layout import ROLE_GRID, EMZ_COLS, CARD_RATIO

RATIO_TOL = 0.11


# ---------------------------------------------------------------- 1. candidatos
def _views(img):
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    out = []
    for ch in (gray, lab[..., 1], lab[..., 2]):
        ch = cv2.GaussianBlur(ch, (3, 3), 0)
        for thr in (40, 70, 100, 130, 160, 190, 220):
            _, b = cv2.threshold(ch, thr, 255, cv2.THRESH_BINARY)
            out += [b, 255 - b]
        _, otsu = cv2.threshold(ch, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        out += [otsu, 255 - otsu]
        for bs in (31, 61):
            a = cv2.adaptiveThreshold(ch, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY, bs, -5)
            out += [a, cv2.adaptiveThreshold(ch, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, bs, 5)]
    edges = cv2.Canny(gray, 40, 120)
    for k in (3, 5, 9):   # fechar contornos tracejados/abertos
        out.append(cv2.morphologyEx(edges, cv2.MORPH_CLOSE, np.ones((k, k), np.uint8)))
    # Zonas desenhadas só com traços (tracejado) ou só com cantoneiras: "completar" os traços
    # na horizontal e na vertical, em várias escalas de zona (tamanho da zona ainda é desconhecido).
    # O fechamento é menor que a zona, então o interior da zona continua vazio e vira um retângulo.
    e = cv2.dilate(edges, np.ones((3, 3), np.uint8))
    mind = min(img.shape[:2])
    for f in (0.05, 0.065, 0.08, 0.10, 0.12):
        zw = f * mind
        kh = max(3, int(0.75 * zw)); kv = max(3, int(1.2 * zw))
        h = cv2.morphologyEx(e, cv2.MORPH_CLOSE, np.ones((1, kh), np.uint8))
        v = cv2.morphologyEx(e, cv2.MORPH_CLOSE, np.ones((kv, 1), np.uint8))
        out.append(h | v)
    return out


def find_candidates(img):
    H, W = img.shape[:2]
    amin, amax = 0.0015 * W * H, 0.06 * W * H
    cands = []
    for v in _views(img):
        cnts, _ = cv2.findContours(v, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        for c in cnts:
            if len(c) < 4:
                continue
            (cx, cy), (rw, rh), ang = cv2.minAreaRect(c)
            area = rw * rh
            if not (amin < area < amax):
                continue
            hull_area = cv2.contourArea(cv2.convexHull(c))
            if hull_area / (area + 1e-6) < 0.80:
                continue
            short, long_ = sorted((rw, rh))
            if abs(short / long_ - CARD_RATIO) > RATIO_TOL:
                continue
            th = np.radians(ang if rw >= rh else ang + 90.0)   # direção do lado LONGO
            cands.append((cx, cy, short, long_, np.cos(2 * th), np.sin(2 * th)))
    return np.array(cands, np.float32).reshape(-1, 6)


# ---------------------------------------------------------------- 2. agrupamento
def cluster_zones(cands):
    if len(cands) == 0:
        return np.zeros((0, 6), np.float32)
    # tamanho típico de zona = moda (mediana robusta) do lado curto
    order = np.argsort(-cands[:, 2])
    groups = []
    for i in order:
        x, y, s, l = cands[i][:4]
        for g in groups:
            if np.hypot(g["x"] - x, g["y"] - y) < 0.35 * g["s"]:
                g["m"].append(cands[i])
                break
        else:
            groups.append({"x": x, "y": y, "s": s, "m": [cands[i]]})
    zones = []
    for g in groups:
        m = np.array(g["m"])
        th = 0.5 * np.arctan2(np.mean(m[:, 5]), np.mean(m[:, 4]))     # média de ângulos (mod 180°)
        zones.append([np.median(m[:, 0]), np.median(m[:, 1]), np.median(m[:, 2]), np.median(m[:, 3]), len(m), th])
    zones = np.array(zones, np.float32)
    s_typ = np.median(zones[zones[:, 4] >= np.median(zones[:, 4]), 2])
    keep = (zones[:, 2] > 0.4 * s_typ) & (zones[:, 2] < 2.6 * s_typ)   # perspectiva: zonas perto da câmera são bem maiores
    return zones[keep]


# ---------------------------------------------------------------- 3. fileiras (independente de cor)
def _angdiff(a, b):
    d = (a - b) % np.pi
    return min(d, np.pi - d)


def find_rows(zones, min_count=3):
    """Acha fileiras de 7 zonas igualmente espaçadas. Propriedade usada (vale para qualquer tapete):
    numa fileira as zonas ficam lado a lado pelo LADO CURTO, ou seja, a direção da fileira é
    perpendicular ao lado longo das zonas."""
    xy = zones[:, :2]; th = zones[:, 5]
    s_typ = float(np.median(zones[:, 2]))
    n = len(xy)
    rows, used = [], np.zeros(n, bool)
    for _ in range(10):
        best = None
        for i in range(n):
            if used[i]:
                continue
            for j in range(n):
                if i == j or used[j]:
                    continue
                v = xy[j] - xy[i]; dist = np.linalg.norm(v)
                s_loc = 0.5 * (zones[i, 2] + zones[j, 2])            # tamanho LOCAL (perspectiva)
                if not (0.9 * s_loc < dist < 1.7 * s_loc):          # vizinhos imediatos na fileira
                    continue
                dirv = v / dist
                ang = np.arctan2(dirv[1], dirv[0])
                if _angdiff(ang, th[i] + np.pi / 2) > np.radians(20):  # lado curto -> lado curto
                    continue
                pitch = dist
                rel = xy - xy[i]
                t = rel @ dirv; off = rel @ np.array([-dirv[1], dirv[0]])
                k = np.round(t / pitch)
                ok = (~used) & (np.abs(off) < 0.25 * zones[i, 2]) & (np.abs(t / pitch - k) < 0.22)
                ok &= np.array([_angdiff(th[m], th[i]) < np.radians(20) for m in range(n)])
                if ok.sum() < min_count:
                    continue
                ks = k[ok].astype(int)
                # melhor janela de 7 posições consecutivas
                best_w = max(range(ks.min(), ks.max() + 1), key=lambda w0: ((ks >= w0) & (ks < w0 + 7)).sum())
                inw = ok.copy(); inw[ok] = (ks >= best_w) & (ks < best_w + 7)
                score = int(inw.sum())
                if best is None or score > best[0]:
                    best = (score, i, dirv, pitch, best_w, np.where(inw)[0], (k[inw] - best_w).astype(int))
        if best is None or best[0] < min_count:
            break
        score, i, dirv, pitch, w0, idx, slots = best
        used[idx] = True
        rows.append({"idx": idx, "slots": slots, "dir": dirv,
                     "center": xy[idx].mean(0), "count": score,
                     "l": float(np.median(zones[idx, 3]))})
    return rows


def pair_rows(rows, l_typ):
    """Agrupa fileiras em metades (2 fileiras paralelas e vizinhas)."""
    if len(rows) < 2:
        return []
    d0 = rows[0]["dir"]; nrm = np.array([-d0[1], d0[0]])
    # ordenar por posição perpendicular; orientar para "baixo" da imagem ser positivo
    if nrm[1] < 0:
        nrm = -nrm
    for r in rows:
        r["perp"] = float(r["center"] @ nrm)
    rows = sorted(rows, key=lambda r: r["perp"])
    # escolher o conjunto de pares (fileiras vizinhas, distância plausível) com MAIS zonas no total
    n = len(rows)
    def ok(i, j):
        g = rows[j]["perp"] - rows[i]["perp"]
        lp = 0.5 * (rows[i]["l"] + rows[j]["l"])          # tamanho LOCAL (perspectiva muda a escala)
        strong = max(rows[i]["count"], rows[j]["count"]) >= 5
        similar = max(rows[i]["l"], rows[j]["l"]) / min(rows[i]["l"], rows[j]["l"]) < 1.9
        return j == i + 1 and strong and similar and 1.0 * lp < g < 1.8 * lp
    best = {}
    def solve(i):
        if i >= n - 1:
            return (0, [])
        if i in best:
            return best[i]
        cand = solve(i + 1)
        if ok(i, i + 1):
            sc, pr = solve(i + 2)
            sc += rows[i]["count"] + rows[i + 1]["count"]
            if sc > cand[0]:
                cand = (sc, [(rows[i], rows[i + 1])] + pr)
        best[i] = cand
        return cand
    pairs = solve(0)[1]
    return pairs[-2:] if len(pairs) > 2 else pairs


def fit_half(zones, pair):
    """Homografia grade ideal (coluna, fileira) -> imagem para uma metade.
    Cada fileira já tem slots 0..6 (janela de 7 encontrada em find_rows). Aqui: (1) converte os slots
    para um eixo comum (a direção da 1ª fileira), (2) alinha as duas fileiras entre si pela posição
    estimada do slot 0, (3) ajusta a homografia com RANSAC."""
    d = pair[0]["dir"]
    ks, anchors, pitches = [], [], []
    for r in pair:
        k = r["slots"] if np.dot(r["dir"], d) > 0 else 6 - r["slots"]
        t = zones[r["idx"], :2] @ d
        o = np.argsort(k)
        dk, dt = np.diff(k[o]), np.diff(t[o])
        good = dk > 0
        pitch = float(np.median(dt[good] / dk[good])) if good.any() else None
        if not pitch:
            return None, None
        ks.append(k.astype(int)); pitches.append(pitch); anchors.append(float(np.median(t - k * pitch)))
    delta = int(np.round((anchors[1] - anchors[0]) / np.mean(pitches)))
    ks[1] = ks[1] + delta
    allk = np.concatenate(ks)
    if allk.max() - allk.min() > 6:
        return None, None
    lo = allk.min() if allk.max() - allk.min() == 6 else max(0, allk.max() - 6) if allk.min() < 0 or allk.max() > 6 else 0
    src, dst = [], []
    for rr, (r, k) in enumerate(zip(pair, ks)):
        for kk, i in zip(k - lo, r["idx"]):
            src.append([kk, rr]); dst.append(zones[i, :2])
    src = np.float32(src); dst = np.float32(dst)
    if len(src) < 6:
        return None, None
    H, _ = cv2.findHomography(src, dst, cv2.RANSAC, 0.2 * float(np.median(zones[:, 2])))
    return H, 0


def _cells_image(H, k0):
    """Centros na imagem das 14 células (2 fileiras x 7 colunas) de uma metade."""
    cells = {}
    for rr in (0, 1):
        for k in range(7):
            cells[(rr, k)] = cv2.perspectiveTransform(np.float32([[[k0 + k, rr]]]), H)[0, 0]
    return cells


def _assign_roles(cells, near, far):
    """near/far: índice (0/1) da fileira mais perto do centro da mesa e da mais perto do jogador.
    'Frente' do jogador = da fileira de trás para a da frente; a esquerda dele é a coluna 0
    (Field / Extra Deck). Funciona com o tapete em qualquer rotação na foto."""
    cn = np.mean([cells[(near, k)] for k in range(7)], 0)
    cf = np.mean([cells[(far, k)] for k in range(7)], 0)
    fwd = cn - cf
    right = np.array([-fwd[1], fwd[0]])                    # imagem com y para baixo
    order = sorted(range(7), key=lambda k: float((cells[(near, k)] + cells[(far, k)]) @ right))
    roles = {}
    for gc, k in enumerate(order):
        roles[ROLE_GRID[(gc, 0)]] = cells[(near, k)]
        roles[ROLE_GRID[(gc, 1)]] = cells[(far, k)]
    return roles


def register(img):
    cands = find_candidates(img)
    zones = cluster_zones(cands)
    result = {"n_candidates": int(len(cands)), "n_zones_detected": int(len(zones)), "zones": {}, "ok": False}
    if len(zones) < 10:
        result["error"] = "poucas zonas detectadas"
        return result, zones
    xy = zones[:, :2].astype(np.float32)
    s_typ, l_typ = float(np.median(zones[:, 2])), float(np.median(zones[:, 3]))
    halves = []
    rows = find_rows(zones)
    for pair in pair_rows(rows, l_typ):
        H, k0 = fit_half(zones, pair)
        if H is not None:
            halves.append(_cells_image(H, k0))
    result["n_rows"] = len(rows)
    if not halves:
        result["error"] = "grade 2x7 não encontrada"
        return result, zones
    def ctr(c, rr): return np.mean([c[(rr, k)] for k in range(7)], 0)
    def cen(c): return np.mean(list(c.values()), 0)
    kind = "double" if len(halves) >= 2 else "single"
    result["kind"] = kind
    roles = {}
    if kind == "double":
        h1, h2 = halves[-2], halves[-1]
        # jogador A = metade mais perto da parte de baixo da foto (quem segura a câmera)
        hA, hB = (h2, h1) if cen(h2)[1] >= cen(h1)[1] else (h1, h2)
        for name, h, other in (("A", hA, hB), ("B", hB, hA)):
            oc = cen(other)
            near = min((0, 1), key=lambda rr: np.linalg.norm(ctr(h, rr) - oc))
            roles[name] = _assign_roles(h, near, 1 - near)
    else:
        h = halves[0]
        # individual: lado com EMZ desenhadas = frente; senão, supõe o jogador embaixo da foto
        near = min((0, 1), key=lambda rr: ctr(h, rr)[1])
        roles["A"] = _assign_roles(h, near, 1 - near)
    for side, rr in roles.items():
        for role, p in rr.items():
            result["zones"][f"{side}_{role}"] = [float(p[0]), float(p[1])]
    A = roles["A"]
    for i, col in enumerate(EMZ_COLS):
        m = f"MONSTER_{col}"
        if kind == "double":
            p = (A[m] + roles["B"][f"MONSTER_{6 - col}"]) / 2
        else:
            st = f"ST_{col}"
            p = A[m] + (A[m] - A[st])
        d = np.linalg.norm(xy - p, axis=1)
        if d.min() < 0.5 * l_typ:
            p = xy[int(np.argmin(d))]
        result["zones"][f"EMZ_{'L' if i == 0 else 'R'}"] = [float(p[0]), float(p[1])]
    result["ok"] = True
    result["zone_size_px"] = [s_typ, l_typ]
    return result, zones


def draw(img, result, zones):
    out = img.copy()
    for z in zones:
        cv2.circle(out, (int(z[0]), int(z[1])), 4, (0, 0, 255), -1)
    for k, (x, y) in result.get("zones", {}).items():
        cv2.circle(out, (int(x), int(y)), 9, (0, 255, 0), 2)
        lab = k.replace("MONSTER_", "M").replace("ST_", "S").replace("_PENDULUM_L", "").replace("_PENDULUM_R", "")
        lab = lab.replace("EXTRA_DECK", "EX").replace("MAIN_DECK", "DK").replace("FIELD", "FLD")
        cv2.putText(out, lab, (int(x) - 22, int(y) - 12), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (0, 0, 0), 3, cv2.LINE_AA)
        cv2.putText(out, lab, (int(x) - 22, int(y) - 12), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (0, 255, 255), 1, cv2.LINE_AA)
    return out


if __name__ == "__main__":
    img = cv2.imread(sys.argv[1])
    res, zones = register(img)
    print(json.dumps({k: v for k, v in res.items() if k != "zones"}, ensure_ascii=False))
    if len(sys.argv) > 2:
        cv2.imwrite(sys.argv[2], draw(img, res, zones))
