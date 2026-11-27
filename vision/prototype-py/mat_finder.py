"""Etapa 0 do cadastro: achar o TAPETE inteiro na foto e "desentortar" para uma vista de cima.

Por que: nas fotos reais (2026-11-27), a perspectiva forte, o reflexo da luz e objetos em volta
(papelão com retângulos desenhados) fizeram o detector de zonas falhar. Achando antes o contorno
do tapete (um retângulo grande e escuro, bem contrastado com a mesa), a perspectiva some e o fundo
fica de fora; depois, as zonas são achadas na imagem retificada, com realce de contraste local.

Uso: python3 mat_finder.py <foto> [saida.png]
"""
import sys
import cv2
import numpy as np
from register_mat import register, draw


def find_mat_quad(img):
    """Quadrilátero do tapete (4 cantos, ordem: sup-esq, sup-dir, inf-dir, inf-esq) ou None."""
    h, w = img.shape[:2]
    best = None
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    for ch in (lab[..., 0], cv2.cvtColor(img, cv2.COLOR_BGR2HSV)[..., 2]):
        g = cv2.GaussianBlur(ch, (9, 9), 0)
        _, th = cv2.threshold(g, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)   # tapete = escuro
        th = cv2.morphologyEx(th, cv2.MORPH_CLOSE, np.ones((25, 25), np.uint8))       # fecha zonas claras/reflexo dentro
        th = cv2.morphologyEx(th, cv2.MORPH_OPEN, np.ones((9, 9), np.uint8))
        cnts, _ = cv2.findContours(th, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for c in sorted(cnts, key=cv2.contourArea, reverse=True)[:3]:
            a = cv2.contourArea(c)
            if a < 0.15 * h * w:
                continue
            hull = cv2.convexHull(c)
            for eps in (0.01, 0.02, 0.03, 0.05, 0.08):
                ap = cv2.approxPolyDP(hull, eps * cv2.arcLength(hull, True), True)
                if len(ap) == 4:
                    q = ap.reshape(4, 2).astype(np.float32)
                    fill = a / max(cv2.contourArea(q), 1)
                    if fill > 0.75 and (best is None or a > best[0]):
                        best = (a, q)
                    break
    if best is None:
        return None
    q = best[1]
    c = q.mean(0)
    ang = np.arctan2(q[:, 1] - c[1], q[:, 0] - c[0])
    q = q[np.argsort(ang)]                       # começa no canto superior-esquerdo (ângulo ~ -135°)
    return q


def rectify(img, q, long_side=1400):
    w1 = np.linalg.norm(q[1] - q[0]); w2 = np.linalg.norm(q[2] - q[3])
    h1 = np.linalg.norm(q[3] - q[0]); h2 = np.linalg.norm(q[2] - q[1])
    W, H = max(w1, w2), max(h1, h2)
    s = long_side / max(W, H); W, H = int(W * s), int(H * s)
    M = cv2.getPerspectiveTransform(q, np.float32([[0, 0], [W, 0], [W, H], [0, H]]))
    return cv2.warpPerspective(img, M, (W, H)), M


def enhance(img):
    """Realce de contraste local (CLAHE) na luminosidade: recupera zonas apagadas pelo reflexo."""
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    lab[..., 0] = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8)).apply(lab[..., 0])
    return cv2.cvtColor(lab, cv2.COLOR_LAB2BGR)


def register_photo(img):
    """Cadastro robusto: acha o tapete, retifica, realça, acha as zonas e devolve-as na foto original.
    Tenta as 4 rotações da vista retificada (o tapete pode estar girado na foto)."""
    q = find_mat_quad(img)
    if q is None:
        return {"ok": False, "error": "tapete não encontrado"}, None
    rect, M = rectify(img, q)
    rect_e = enhance(rect)
    best = None
    for k in range(4):
        r = np.ascontiguousarray(np.rot90(rect_e, k))
        res, zones = register(r)
        score = len(res.get("zones", {})) + (100 if res.get("kind") == "double" else 0) if res.get("ok") else -1
        if best is None or score > best[0]:
            best = (score, k, res, r, zones)
    score, k, res, r, zones = best
    if not res.get("ok"):
        return res, None
    # pontos: vista girada k vezes (np.rot90, anti-horário) -> retificada -> foto original.
    # Um passo: (x, y) na imagem girada vem de (W-1-y, x) na anterior, W = largura da anterior.
    Hr, Wr = rect.shape[:2]
    A = np.eye(3)
    for i in range(k):
        W_i = Wr if i % 2 == 0 else Hr
        A = A @ np.array([[0, -1, W_i - 1], [1, 0, 0], [0, 0, 1]], np.float64)
    T = np.linalg.inv(M) @ A
    out = {}
    for name, p in res["zones"].items():
        v = T @ np.array([p[0], p[1], 1.0]); out[name] = [float(v[0] / v[2]), float(v[1] / v[2])]
    res = dict(res); res["zones"] = out; res["mat_quad"] = q.tolist(); res["rotation"] = k
    return res, (r, zones)


if __name__ == "__main__":
    img = cv2.imread(sys.argv[1])
    sc = 1600 / max(img.shape[:2]); img = cv2.resize(img, None, fx=sc, fy=sc)
    res, dbg = register_photo(img)
    print({k: v for k, v in res.items() if k not in ("zones",)})
    if len(sys.argv) > 2:
        out = draw(img, res, np.zeros((0, 6), np.float32))
        q = res.get("mat_quad")
        if q is not None:
            cv2.polylines(out, [np.int32(q)], True, (255, 0, 255), 3)
        cv2.imwrite(sys.argv[2], out)
