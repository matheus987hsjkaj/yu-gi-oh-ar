"""Simulação para o rastreio por marcadores: renderiza uma mesa (plano, mm) com marcadores ArUco DICT_4X4_50 e uma
câmera pinhole (HFOV dado) andando em volta, com borrão de movimento, ruído, JPEG e oclusão por uma "mão".
Saída: OUT/NNN.gray (uint8 W×H) + OUT/meta.json (H verdadeira plano->pixel por quadro, layout dos marcadores).
Uso: python3 sim_render.py OUT [--n 300] [--w 960] [--hfov 96] [--size 60] [--seed 1] [--fast]"""
import argparse, json, os, numpy as np, cv2
ap = argparse.ArgumentParser(); ap.add_argument('out'); ap.add_argument('--n', type=int, default=300); ap.add_argument('--w', type=int, default=960)
ap.add_argument('--hfov', type=float, default=96); ap.add_argument('--size', type=float, default=60); ap.add_argument('--seed', type=int, default=1)
ap.add_argument('--fast', action='store_true', help='movimentos rápidos (mais borrão e saltos)')
a = ap.parse_args(); os.makedirs(a.out, exist_ok=True); rng = np.random.default_rng(a.seed)
W, H = a.w, a.w * 3 // 4; f = (W / 2) / np.tan(np.radians(a.hfov) / 2); K = np.array([[f, 0, W / 2], [0, f, H / 2], [0, 0, 1]])
# textura da mesa: 1000 × 800 mm a 2 px/mm; tapete escuro 600 × 350 com "casas" repetidas (como o tapete real)
PX = 2; TW, TH = 1000, 800; tex = np.full((TH * PX, TW * PX), 70, np.uint8)
tex = cv2.add(tex, rng.integers(0, 25, tex.shape, dtype=np.uint8))
MAT = (200, 230, 800, 580)
cv2.rectangle(tex, (MAT[0] * PX, MAT[1] * PX), (MAT[2] * PX, MAT[3] * PX), 35, -1)
for r in range(2):
    for c in range(7):
        x, y = MAT[0] + 20 + c * 82, MAT[1] + 40 + r * 150
        cv2.rectangle(tex, (x * PX, y * PX), ((x + 60) * PX, (y + 86) * PX), 150, 3)
        cv2.ellipse(tex, ((x + 30) * PX, (y + 43) * PX), (20 * PX, 30 * PX), 0, 0, 360, 110, 2)
d = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50); S = a.size; Q = 8   # Q = margem branca (mm)
pos = {0: (MAT[0] - S - 25, MAT[1] - S - 25), 1: (500 - S / 2, MAT[1] - S - 25), 2: (MAT[2] + 25, MAT[1] - S - 25),
       3: (MAT[2] + 25, 405 - S / 2), 4: (MAT[2] + 25, MAT[3] + 25), 5: (500 - S / 2, MAT[3] + 25), 6: (MAT[0] - S - 25, MAT[3] + 25), 7: (MAT[0] - S - 25, 405 - S / 2)}
for i, (x, y) in pos.items():
    x0, y0 = int((x - Q) * PX), int((y - Q) * PX); s = int((S + 2 * Q) * PX)
    tex[y0:y0 + s, x0:x0 + s] = 245
    m = cv2.aruco.generateImageMarker(d, i, int(S * PX)); tex[int(y * PX):int(y * PX) + m.shape[0], int(x * PX):int(x * PX) + m.shape[1]] = m
center = np.array([500.0, 405.0, 0.0])
def look(cam, tgt, roll):
    z = tgt - cam; z /= np.linalg.norm(z); up = np.array([0, -1.0, 0]) if abs(z[1]) < 0.95 else np.array([1.0, 0, 0])
    x = np.cross(z, up); x /= np.linalg.norm(x); y = np.cross(z, x)
    R = np.stack([x, y, z]); c, s = np.cos(roll), np.sin(roll); R = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]]) @ R
    return R, -R @ cam
def Hof(R, t):   # plano (mm, z=0 -> câmera olha de z negativo) -> pixel
    return K @ np.column_stack([R[:, 0], R[:, 1], t])
# trajetória: azimute, elevação, distância e alvo variando suavemente (+ saltos no modo rápido)
N = a.n; T = np.linspace(0, 1, N)
def smooth(k, lo, hi):
    v = np.cumsum(rng.normal(0, 1, N)); v = np.convolve(v, np.ones(k) / k, 'same'); v = (v - v.min()) / (np.ptp(v) + 1e-9); return lo + (hi - lo) * v
az = smooth(25, -0.9, 0.9); el = smooth(25, np.radians(35), np.radians(75)); dist = smooth(25, 350, 750)
tx = smooth(25, -120, 120); ty = smooth(25, -80, 80); roll = smooth(25, -0.25, 0.25)
meta = {'W': W, 'H': H, 'hfov': a.hfov, 'size': S, 'pos': {str(k): v for k, v in pos.items()}, 'mat': MAT, 'frames': []}
prevH = None
for i in range(N):
    tgt = center + np.array([tx[i], ty[i], 0])
    cam = tgt + dist[i] * np.array([np.sin(az[i]) * np.cos(el[i]), np.cos(az[i]) * np.cos(el[i]), -np.sin(el[i])])  # câmera acima (z<0)
    R, t = look(cam, tgt, roll[i]); Hp = Hof(R, t)
    # textura (pixel da textura -> mm) composta
    Hmm = np.diag([1 / PX, 1 / PX, 1.0]); Ht = Hp @ Hmm
    blur = 3 if a.fast else 2
    if prevH is not None and (a.fast or i % 7 == 0):   # borrão: média entre a pose anterior e a atual
        acc = np.zeros((H, W), np.float32)
        for s in np.linspace(0, 1, blur + 1):
            Hs = prevH + s * (Ht - prevH); acc += cv2.warpPerspective(tex, Hs, (W, H), flags=cv2.INTER_LINEAR, borderValue=60)
        img = (acc / (blur + 1)).astype(np.uint8)
    else:
        img = cv2.warpPerspective(tex, Ht, (W, H), flags=cv2.INTER_LINEAR, borderValue=60)
    prevH = Ht
    if 120 <= i < 160:   # mão: elipse cobrindo um pedaço da imagem
        cx_, cy_ = int(W * (0.2 + 0.6 * (i - 120) / 40)), int(H * 0.55)
        cv2.ellipse(img, (cx_, cy_), (int(W * 0.12), int(H * 0.35)), 20, 0, 360, 150, -1)
    img = np.clip(img.astype(np.int16) + rng.normal(0, 4, img.shape), 0, 255).astype(np.uint8)
    img = cv2.imdecode(cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 80])[1], 0)
    img.tofile(f'{a.out}/{i:03d}.gray')
    meta['frames'].append({'H': (Hp / Hp[2, 2]).ravel().tolist(), 'dist': float(dist[i]), 'el': float(np.degrees(el[i]))})
json.dump(meta, open(f'{a.out}/meta.json', 'w'))
cv2.imwrite(f'{a.out}/amostra.jpg', np.hstack([cv2.imdecode(np.fromfile(f'{a.out}/{k:03d}.gray', np.uint8).reshape(H, W), 0) if False else np.fromfile(f'{a.out}/{k:03d}.gray', np.uint8).reshape(H, W) for k in (0, 140, 250)]))
print('ok', N, 'quadros', W, 'x', H)
