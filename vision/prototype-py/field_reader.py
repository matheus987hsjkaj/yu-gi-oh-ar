"""Leitor do campo (Fase 2 — protótipo integrado).

Fluxo:
  1. CADASTRO (uma vez, tapete vazio, câmera na posição de jogo): register_mat() acha as zonas.
     Para cada zona guardamos a "célula" (quadrilátero na imagem) e a imagem da célula vazia retificada.
  2. LEITURA (cada quadro): para cada zona, retifica a célula, compara com a célula vazia
     → ocupada? → contorno da carta → retrato (ATAQUE) ou paisagem (DEFESA)
     → verso? (VIRADA PARA BAIXO) → senão identifica a carta, buscando só nas cartas do deck.

Uso como biblioteca: FieldReader(img_vazio, refs, card_back).read(img_quadro)
"""
import cv2
import numpy as np
from register_mat import register
from mat_layout import ROLE_GRID
import identify_card as ic

CELL = 300            # lado curto da célula retificada (px)


def _fit_half_H(zones, side):
    """Homografia (coluna 0..6, fileira 0=perto do centro /1=perto do jogador) -> imagem, para uma metade."""
    src, dst = [], []
    for (c, r), role in ROLE_GRID.items():
        k = f"{side}_{role}"
        if k in zones:
            src.append([c, r]); dst.append(zones[k])
    H, _ = cv2.findHomography(np.float32(src), np.float32(dst), 0)
    return H


class FieldReader:
    @staticmethod
    def map_registration(top_img, view_img):
        """Cadastro em 2 etapas: as zonas são achadas numa foto DE CIMA (fácil) e levadas para a visão
        inclinada da câmera do jogo por correspondência de pontos da arte do tapete (SIFT + RANSAC).
        Devolve (zonas na visão, nº de correspondências consistentes)."""
        sc = min(1.0, 1280 / max(top_img.shape[:2]))
        small = cv2.resize(top_img, None, fx=sc, fy=sc) if sc < 1 else top_img
        res, _ = register(small)
        if not res.get("ok"):
            raise RuntimeError("cadastro da foto de cima falhou: " + res.get("error", "?"))
        sift = cv2.SIFT_create(nfeatures=6000)
        def prep(im):
            k = min(1.0, 1600 / max(im.shape[:2])); g = cv2.cvtColor(cv2.resize(im, None, fx=k, fy=k), cv2.COLOR_BGR2GRAY)
            kp, des = sift.detectAndCompute(g, None); return kp, des, k
        k1, d1, s1 = prep(top_img); k2, d2, s2 = prep(view_img)
        ms = cv2.BFMatcher().knnMatch(d1, d2, k=2)
        good = [m for m, n in (p for p in ms if len(p) == 2) if m.distance < 0.75 * n.distance]
        src = np.float32([k1[m.queryIdx].pt for m in good]) / s1; dst = np.float32([k2[m.trainIdx].pt for m in good]) / s2
        H, mask = cv2.findHomography(src, dst, cv2.RANSAC, 4.0)
        zones = {}
        for k, v in res["zones"].items():
            p = cv2.perspectiveTransform(np.float32([[[v[0] / sc, v[1] / sc]]]), H)[0, 0]
            zones[k] = [float(p[0]), float(p[1])]
        return {"ok": True, "kind": res["kind"], "zones": zones}, int(mask.sum())

    def __init__(self, empty_img, refs, card_back=None, top_img=None):
        self.refs = refs
        self.back = None
        if card_back is not None:
            self.back = cv2.resize(cv2.cvtColor(card_back, cv2.COLOR_BGR2HSV), (60, 87))
        if top_img is not None:                              # cadastro em 2 etapas (recomendado)
            res, self.n_matches = self.map_registration(top_img, empty_img)
        else:
            sc = min(1.0, 1280 / max(empty_img.shape[:2]))  # cadastro direto na visão da câmera
            small = cv2.resize(empty_img, None, fx=sc, fy=sc) if sc < 1 else empty_img
            res, _ = register(small)
            if res.get("ok"):
                res["zones"] = {k: [v[0] / sc, v[1] / sc] for k, v in res["zones"].items()}
        if not res.get("ok"):
            raise RuntimeError("cadastro do tapete falhou: " + res.get("error", "?"))
        self.kind = res["kind"]
        zones = res["zones"]
        self.cells, self.wide = {}, {}
        for side in (["A", "B"] if self.kind == "double" else ["A"]):
            H = _fit_half_H(zones, side)
            for (c, r), role in ROLE_GRID.items():
                self.cells[f"{side}_{role}"] = self._cell(H, c, r)
                self.wide[f"{side}_{role}"] = self._cell(H, c, r, hw=0.85)
        # EMZ: célula com o mesmo tamanho das vizinhas, centrada no ponto achado
        HA = _fit_half_H(zones, "A")
        for k in ("EMZ_L", "EMZ_R"):
            if k in zones:
                u = cv2.perspectiveTransform(np.float32([[zones[k]]]), np.linalg.inv(HA))[0, 0]
                self.cells[k] = self._cell(HA, u[0], u[1])
                self.wide[k] = self._cell(HA, u[0], u[1], hw=0.85)
        self.empty = {k: self._rectify(empty_img, cell) for k, cell in self.cells.items()}
        self.empty_wide = {k: self._rectify(empty_img, cell) for k, cell in self.wide.items()}

    @staticmethod
    def _cell(H, c, r, hw=0.5, hh=0.5):
        """Quadrilátero da célula (uma 'casa' da grade) e proporção física. hw/hh = meia largura/altura em casas."""
        q = np.float32([[c - hw, r - hh], [c + hw, r - hh], [c + hw, r + hh], [c - hw, r + hh]]).reshape(-1, 1, 2)
        q = cv2.perspectiveTransform(q, H).reshape(4, 2)
        w = (np.linalg.norm(q[1] - q[0]) + np.linalg.norm(q[2] - q[3])) / 2
        hgt = (np.linalg.norm(q[3] - q[0]) + np.linalg.norm(q[2] - q[1])) / 2
        return {"quad": q, "aspect": hgt / w}

    @staticmethod
    def _rect_size(cell):
        a = cell["aspect"]
        return (CELL, int(CELL * a)) if a >= 1 else (int(CELL / a), CELL)

    def _rectify(self, img, cell):
        W, H = self._rect_size(cell)
        M = cv2.getPerspectiveTransform(cell["quad"], np.float32([[0, 0], [W, 0], [W, H], [0, H]]))
        return cv2.warpPerspective(img, M, (W, H))

    @staticmethod
    def _diff_mask(cur, emp):
        """Máscara do que mudou em relação ao tapete vazio.
        Correção de luz: ganho por canal estimado só na BORDA da janela (onde normalmente há tapete,
        não carta) — usar a média da janela inteira distorce tudo quando uma carta entra."""
        a = cv2.GaussianBlur(cur, (5, 5), 0).astype(np.float32)
        b = cv2.GaussianBlur(emp, (5, 5), 0).astype(np.float32)
        h, w = a.shape[:2]; m = max(4, int(0.06 * min(h, w)))
        ring = np.zeros((h, w), bool); ring[:m] = ring[-m:] = True      # só cima/baixo: carta deitada encosta nas laterais
        gain = np.median(b[ring] + 1, axis=0) / np.median(a[ring] + 1, axis=0)
        a = np.clip(a * gain, 0, 255).astype(np.uint8)
        la = cv2.cvtColor(a, cv2.COLOR_BGR2LAB).astype(np.float32)
        lb = cv2.cvtColor(b.astype(np.uint8), cv2.COLOR_BGR2LAB).astype(np.float32)
        d = np.sqrt(0.5 * (la[..., 0] - lb[..., 0]) ** 2 + (la[..., 1] - lb[..., 1]) ** 2 + (la[..., 2] - lb[..., 2]) ** 2)
        mask = (d > 18).astype(np.uint8) * 255
        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
        return cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))

    def _quad_from_mask(self, mask, cell, center_only=True):
        Hr, Wr = mask.shape
        n, lab, stats, cent = cv2.connectedComponentsWithStats(mask)
        if n <= 1:
            return None, 0.0
        # componente que contém (ou está mais perto) do centro da janela
        ids = range(1, n)
        best = min(ids, key=lambda i: np.hypot(cent[i][0] - Wr / 2, cent[i][1] - Hr / 2) - 0.001 * stats[i, 4])
        comp = (lab == best).astype(np.uint8) * 255
        c = max(cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0], key=cv2.contourArea)
        rect = cv2.minAreaRect(c)
        box = cv2.boxPoints(rect).astype(np.float32)
        Minv = cv2.getPerspectiveTransform(np.float32([[0, 0], [Wr, 0], [Wr, Hr], [0, Hr]]), cell["quad"])
        quad = cv2.perspectiveTransform(box.reshape(-1, 1, 2), Minv).reshape(4, 2)
        return quad, stats[best, 4] / float(Wr * Hr)

    def read_zone(self, img, key):
        cell = self.cells[key]
        mask = self._diff_mask(self._rectify(img, cell), self.empty[key])
        Hr, Wr = mask.shape
        out = {"zone": key, "occupied": False}
        cnts, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not cnts:
            return out
        c = max(cnts, key=cv2.contourArea)
        if cv2.contourArea(c) < 0.18 * Wr * Hr:          # pouca mudança → vazia
            return out
        x, y, w, h = cv2.boundingRect(c)
        # Medido: em pé (ATAQUE) ocupa ~73% da altura e ~72% da largura da casa;
        # deitada (DEFESA) ~51% da altura e ~97% da largura (passa das laterais).
        position = "DEF" if (h / Hr) / max(w / Wr, 1e-3) < 0.75 else "ATK"
        if position == "DEF":
            wcell = self.wide[key]
            wmask = self._diff_mask(self._rectify(img, wcell), self.empty_wide[key])
            quad, _ = self._quad_from_mask(wmask, wcell)
        else:
            quad, _ = self._quad_from_mask(mask, cell)
        if quad is None:
            return out
        out.update({"occupied": True, "position": position, "quad": quad.tolist(), "h_ratio": round(h / Hr, 2)})
        top3, card = ic.identify_quad(img, quad, self.refs)
        back_sim = None
        if self.back is not None:
            hsv = cv2.resize(cv2.cvtColor(card, cv2.COLOR_BGR2HSV), (60, 87)).astype(np.float32)
            bk = self.back.astype(np.float32)
            back_sim = float(1 - np.mean(np.abs(hsv - bk)) / 128)
        s1, s2 = top3[0][2], top3[1][2]
        if s1 < 20 and back_sim is not None and back_sim > 0.6:
            out.update({"face": "DOWN", "card": None, "score": s1, "back_sim": back_sim})
        else:
            sure = s1 >= 25 and s1 >= 2 * max(s2, 1)
            out.update({"face": "UP", "card": top3[0][0], "passcode": top3[0][1], "score": s1,
                        "second": top3[1][0], "second_score": s2, "confident": bool(sure), "back_sim": back_sim})
        return out

    def read(self, img):
        return {k: self.read_zone(img, k) for k in self.cells}
