"""Protótipo de IDENTIFICAÇÃO de carta por foto (Fase 2, M2.4 — primeira versão, método clássico).
1. Acha quadriláteros com proporção de carta/sleeve na foto.
2. Corrige a perspectiva (carta "de frente", 600x870).
3. Recorta a região da ilustração (posição padrão das cartas de monstro).
4. Compara com as artes de referência por pontos SIFT + RANSAC; vence quem tiver mais
   correspondências geometricamente consistentes ("inliers").
Uso: python3 identify_card.py <pasta_refs> <foto> [<foto> ...]
"""
import json, os, sys
import cv2
import numpy as np

W, H = 600, 870
ART = (0.10, 0.17, 0.90, 0.72)          # x0, y0, x1, y1 (fração), com folga para a borda do sleeve
sift = cv2.SIFT_create(nfeatures=1500)


def find_cards(img):
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    area_img = img.shape[0] * img.shape[1]
    quads = []
    edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 30, 90)
    edges = cv2.dilate(edges, np.ones((5, 5), np.uint8))
    cnts, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    for c in cnts:
        if cv2.contourArea(c) < 0.03 * area_img:
            continue
        hull = cv2.convexHull(c)
        ap = cv2.approxPolyDP(hull, 0.02 * cv2.arcLength(hull, True), True)
        rect = cv2.minAreaRect(hull)
        s, l = sorted(rect[1])
        if l == 0 or abs(s / l - 0.69) > 0.10:
            continue
        # aceita quadrilátero exato OU contorno "quase retângulo" (cantos arredondados do sleeve)
        if len(ap) == 4:
            quads.append((cv2.contourArea(ap), ap.reshape(4, 2).astype(np.float32)))
        elif cv2.contourArea(hull) / (s * l) > 0.90:
            quads.append((s * l, cv2.boxPoints(rect).astype(np.float32)))
    quads.sort(key=lambda q: -q[0])
    out = []
    for a, q in quads:                         # remove duplicatas (mesmo centro)
        if all(np.linalg.norm(q.mean(0) - o.mean(0)) > 0.2 * np.sqrt(a) for o in out):
            out.append(q)
    return out


def order_portrait(q):
    """Ordena os cantos (sup-esq, sup-dir, inf-dir, inf-esq) com o lado longo na vertical."""
    c = q.mean(0)
    ang = np.arctan2(q[:, 1] - c[1], q[:, 0] - c[0])
    q = q[np.argsort(ang)]                     # sentido horário a partir de ~ -180°
    # garantir que o primeiro lado (q0->q1) seja o CURTO (topo)
    if np.linalg.norm(q[1] - q[0]) > np.linalg.norm(q[2] - q[1]):
        q = np.roll(q, -1, axis=0)
    return q


def warp(img, q):
    M = cv2.getPerspectiveTransform(q, np.float32([[0, 0], [W, 0], [W, H], [0, H]]))
    return cv2.warpPerspective(img, M, (W, H))


def art_crop(card):
    x0, y0, x1, y1 = ART
    return card[int(y0 * H):int(y1 * H), int(x0 * W):int(x1 * W)]


def load_refs(folder):
    meta = json.load(open(os.path.join(folder, "refs.json")))
    refs = []
    for art_id, (pc, name) in meta.items():
        p = os.path.join(folder, f"{art_id}.jpg")
        im = cv2.imread(p, cv2.IMREAD_GRAYSCALE)
        if im is None:
            continue
        im = cv2.resize(im, (400, int(400 * im.shape[0] / im.shape[1])))
        kp, des = sift.detectAndCompute(im, None)
        refs.append({"art": art_id, "passcode": pc, "name": name, "kp": kp, "des": des})
    return refs


def match(query_gray, refs):
    kq, dq = sift.detectAndCompute(query_gray, None)
    bf = cv2.BFMatcher()
    scores = []
    for r in refs:
        if r["des"] is None or dq is None or len(r["des"]) < 2:
            scores.append(0); continue
        ms = bf.knnMatch(dq, r["des"], k=2)
        good = [m for m, n in (p for p in ms if len(p) == 2) if m.distance < 0.75 * n.distance]
        if len(good) < 6:
            scores.append(len(good) // 3); continue
        src = np.float32([kq[m.queryIdx].pt for m in good]); dst = np.float32([r["kp"][m.trainIdx].pt for m in good])
        Hm, mask = cv2.findHomography(src, dst, cv2.RANSAC, 6.0)
        scores.append(int(mask.sum()) if mask is not None else 0)
    return np.array(scores)


def identify_quad(img, q, refs):
    """Identifica a carta delimitada pelo quadrilátero q (4 cantos na imagem), em qualquer rotação.
    Devolve [(nome, passcode, pontos), ...] ordenado e a imagem da carta retificada."""
    q = order_portrait(np.float32(q))
    best = None
    for rot in (0, 2):
        card = warp(img, np.roll(q, rot, axis=0))
        g = cv2.cvtColor(art_crop(card), cv2.COLOR_BGR2GRAY)
        g = cv2.resize(g, (400, int(400 * g.shape[0] / g.shape[1])))
        sc = match(g, refs)
        if best is None or sc.max() > best[0].max():
            best = (sc, card)
    sc, card = best
    order = np.argsort(-sc)
    return [(refs[i]["name"], refs[i]["passcode"], int(sc[i])) for i in order[:3]], card


def identify_whole(img, refs, min_inliers=25):
    """Plano B: sem recortar a carta, procura cada arte de referência na foto inteira.
    Funciona com cartas sobrepostas/parcialmente cobertas; devolve todas acima do limiar."""
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    sc = match(g, refs)
    order = np.argsort(-sc)
    return [(refs[i]["name"], refs[i]["passcode"], int(sc[i])) for i in order[:6] if sc[i] >= min_inliers]


def identify(img, refs, debug_prefix=None):
    results = []
    for qi, q in enumerate(find_cards(img)):
        q = order_portrait(q)
        best = None
        for rot in (0, 2):                      # carta pode estar de cabeça para baixo
            card = warp(img, np.roll(q, rot, axis=0))
            g = cv2.cvtColor(art_crop(card), cv2.COLOR_BGR2GRAY)
            g = cv2.resize(g, (400, int(400 * g.shape[0] / g.shape[1])))
            sc = match(g, refs)
            if best is None or sc.max() > best[0].max():
                best = (sc, card)
        sc, card = best
        order = np.argsort(-sc)
        top = [(refs[i]["name"], refs[i]["passcode"], int(sc[i])) for i in order[:3]]
        results.append({"quad": q.tolist(), "top3": top, "margin": int(sc[order[0]] - sc[order[1]])})
        if debug_prefix:
            cv2.imwrite(f"{debug_prefix}_carta{qi}.jpg", card)
    return results


if __name__ == "__main__":
    refs = load_refs(sys.argv[1])
    print(f"{len(refs)} artes de referência carregadas")
    for f in sys.argv[2:]:
        img = cv2.imread(f)
        s = 1600 / max(img.shape[:2])
        if s < 1:
            img = cv2.resize(img, None, fx=s, fy=s)
        res = identify(img, refs, debug_prefix=os.environ.get("DEBUG_DIR", "") and os.path.join(os.environ["DEBUG_DIR"], os.path.basename(f)[:-4]))
        print(f"\n{os.path.basename(f)}: {len(res)} carta(s) encontradas")
        for r in res:
            print("   top3:", r["top3"], "| margem:", r["margin"])
        if not res or max(r["top3"][0][2] for r in res) < 40:
            print("   [plano B: foto inteira]", identify_whole(img, refs))
