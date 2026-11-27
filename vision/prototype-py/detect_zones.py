"""Protótipo exploratório (Fase 2, M2.1): encontra automaticamente os retângulos das zonas
num tapete a partir de uma imagem de referência vista de cima.
Uso: python3 detect_zones.py <imagem> <saida_overlay.png>
Estratégia: as zonas têm o tamanho/proporção de uma carta (59x86 mm → razão ~0,686).
Procura contornos quadriláteros com essa razão (em pé ou deitada) e agrupa duplicatas."""
import cv2, numpy as np, sys, json

CARD_RATIO = 59 / 86

def find_card_rects(im):
    gray = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
    cands = []
    # várias binarizações: robusto a molduras de cores diferentes
    for thr in (40, 60, 80, 100, 130, 160, 200):
        _, b = cv2.threshold(gray, thr, 255, cv2.THRESH_BINARY)
        for mask in (b, 255 - b):
            cnts, _ = cv2.findContours(mask, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
            for c in cnts:
                (cx, cy), (rw, rh), ang = cv2.minAreaRect(c)
                if rw * rh < 0.004 * im.shape[0] * im.shape[1]:
                    continue
                area_ratio = cv2.contourArea(c) / (rw * rh + 1e-6)
                if area_ratio < 0.85:      # precisa ser "cheio" como um retângulo
                    continue
                short, long_ = sorted((rw, rh))
                if abs(short / long_ - CARD_RATIO) > 0.08:
                    continue
                cands.append((cx, cy, rw, rh, ang, short * long_))
    # agrupar candidatos com o mesmo centro; manter o MAIOR (borda externa da zona)
    cands.sort(key=lambda r: -r[5])
    zones = []
    for c in cands:
        if all(np.hypot(c[0] - z[0], c[1] - z[1]) > 0.4 * min(z[2], z[3]) for z in zones):
            zones.append(c)
    return zones

if __name__ == "__main__":
    im = cv2.imread(sys.argv[1])
    zones = find_card_rects(im)
    out = im.copy()
    for i, (cx, cy, rw, rh, ang, _) in enumerate(sorted(zones, key=lambda z: (round(z[1] / 40), z[0]))):
        box = cv2.boxPoints(((cx, cy), (rw, rh), ang)).astype(int)
        orient = "retrato" if (rh > rw) == (abs(ang) < 45 or abs(ang) > 135 or ang == 90) else "paisagem"
        cv2.drawContours(out, [box], 0, (0, 255, 0), 2)
        cv2.putText(out, str(i), (int(cx) - 8, int(cy) + 6), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2)
        print(f"zona {i:2d}: centro=({cx:6.1f},{cy:6.1f}) tamanho=({rw:5.1f}x{rh:5.1f}) ang={ang:5.1f}")
    print("total de zonas encontradas:", len(zones))
    cv2.imwrite(sys.argv[2], out)
