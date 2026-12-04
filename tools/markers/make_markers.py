"""Gera o PDF de marcadores para imprimir: ArUco DICT_4X4_50, ids 0..N-1, lado 60 mm (borda preta externa), margem
branca de 12 mm, 6 por folha A4. Imprimir em 100% (sem "ajustar à página"); o lado medido com régua deve dar 60 mm.
Uso: python3 make_markers.py SAIDA.pdf [--n 12] [--mm 60]"""
import argparse, cv2, numpy as np
from PIL import Image, ImageDraw, ImageFont
ap = argparse.ArgumentParser(); ap.add_argument('out'); ap.add_argument('--n', type=int, default=12); ap.add_argument('--mm', type=float, default=60)
a = ap.parse_args(); DPI = 300; mm = lambda v: int(round(v * DPI / 25.4))
d = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
try: font = ImageFont.truetype('DejaVuSans.ttf', mm(3.5))
except OSError: font = ImageFont.load_default()
pages = []; per = 6; cellW, cellH = 95, 88
for p0 in range(0, a.n, per):
    page = Image.new('L', (mm(210), mm(297)), 255); dr = ImageDraw.Draw(page)
    dr.text((mm(12), mm(8)), f'Marcadores ArUco DICT_4X4_50 · lado {a.mm:g} mm · imprimir em 100% · confira com régua', fill=0, font=font)
    for k, i in enumerate(range(p0, min(a.n, p0 + per))):
        col, row = k % 2, k // 2
        x, y = 10 + col * cellW + (cellW - a.mm) / 2, 22 + row * cellH + 8
        m = cv2.aruco.generateImageMarker(d, i, 6 * 50)                 # 6 células (borda + 4×4)
        m = cv2.resize(m, (mm(a.mm), mm(a.mm)), interpolation=cv2.INTER_NEAREST)
        page.paste(Image.fromarray(m), (mm(x), mm(y)))
        q = 12; dr.rectangle([mm(x - q), mm(y - q), mm(x + a.mm + q), mm(y + a.mm + q)], outline=170, width=2)   # linha de corte
        dr.text((mm(x - q + 1), mm(y + a.mm + q - 5.5)), f'id {i}', fill=90, font=font)
    pages.append(page)
pages[0].save(a.out, save_all=True, append_images=pages[1:], resolution=DPI)
pages[0].save(a.out.replace('.pdf', '-p1.png'))
print('ok', a.out, len(pages), 'folhas')
