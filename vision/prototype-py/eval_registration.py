"""Avalia o cadastro automático contra o gabarito dos tapetes sintéticos.
Uma zona está CERTA se o centro previsto estiver a menos de 25% da largura da zona do centro real
E com o papel correto. Um tapete está CERTO se TODAS as suas zonas estiverem certas.
Uso: python3 eval_registration.py <pasta_com_matNNNN.jpg/json> [pasta_falhas]
"""
import glob, json, os, sys, collections, time
import cv2
import numpy as np
from register_mat import register, draw


def main():
    folder = sys.argv[1]
    fail_dir = sys.argv[2] if len(sys.argv) > 2 else None
    if fail_dir:
        os.makedirs(fail_dir, exist_ok=True)
    stats = collections.defaultdict(lambda: [0, 0])     # estilo -> [certos, total]
    zone_ok = zone_tot = 0
    errors = []
    times = []
    for jf in sorted(glob.glob(os.path.join(folder, "*.json"))):
        gt = json.load(open(jf)); img = cv2.imread(jf[:-5] + ".jpg")
        t = time.perf_counter(); res, zones = register(img); times.append(time.perf_counter() - t)
        zw = gt["meta"]["zone_px"][0]
        n_ok = 0
        for k, p in gt["zones"].items():
            q = res["zones"].get(k)
            if q is not None and np.hypot(p[0] - q[0], p[1] - q[1]) < 0.25 * zw * 1.0:
                n_ok += 1
            if q is not None:
                errors.append(np.hypot(p[0] - q[0], p[1] - q[1]) / zw)
        all_ok = n_ok == len(gt["zones"])
        key = f'{gt["meta"]["kind"]}/{gt["meta"]["style"]}'
        stats[key][0] += all_ok; stats[key][1] += 1
        zone_ok += n_ok; zone_tot += len(gt["zones"])
        if fail_dir and not all_ok:
            cv2.imwrite(os.path.join(fail_dir, os.path.basename(jf)[:-5] + ".jpg"), draw(img, res, zones))
    tot_ok = sum(v[0] for v in stats.values()); tot = sum(v[1] for v in stats.values())
    print(f"TAPETES 100% corretos: {tot_ok}/{tot} ({100 * tot_ok / tot:.1f}%)")
    print(f"ZONAS corretas: {zone_ok}/{zone_tot} ({100 * zone_ok / zone_tot:.1f}%)")
    if errors:
        e = np.array(errors)
        print(f"Erro do centro (fração da largura da zona), zonas com papel atribuído: mediana {np.median(e):.3f}, p95 {np.percentile(e, 95):.3f}")
    print(f"Tempo por tapete: mediana {1000 * np.median(times):.0f} ms (CPU deste servidor)")
    print("Por tipo/estilo (certos/total):")
    for k in sorted(stats):
        print(f"  {k:18s} {stats[k][0]:3d}/{stats[k][1]:3d}")


if __name__ == "__main__":
    main()
