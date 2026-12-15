# Logos de SportMaps con fondo transparente para el video de marketing (2026-11-25).
# El repo no trae ningún logo transparente de cuerpo completo; estos se derivan de los que hay:
#   - bff/src/assets/sportmaps-logo.png (751x317, ícono + «SportMaps», fondo crema)
#   - frontend/public/icons/icon-512.png (512x512, ícono con esquinas negras)
# Uso: python logos_transparentes.py <raiz_repo> <carpeta_salida>
import sys, numpy as np, pymupdf

raiz, salida = sys.argv[1], sys.argv[2]

def leer(ruta):
    p = pymupdf.Pixmap(ruta)
    if p.alpha:
        p = pymupdf.Pixmap(p, 0)  # sin alfa
    return np.frombuffer(p.samples, dtype=np.uint8).reshape(p.height, p.width, 3).copy()

def guardar(rgba, ruta):
    h, w, _ = rgba.shape
    pymupdf.Pixmap(pymupdf.csRGB, w, h, rgba.tobytes(), True).save(ruta)

def caja_naranja(a):
    r, g, b = [a[..., i].astype(int) for i in range(3)]
    m = (r > 200) & (g > 110) & (g < 210) & (b < 110)
    ys, xs = np.where(m)
    return xs.min(), ys.min(), xs.max(), ys.max()

def mascara_redondeada(h, w, x0, y0, x1, y1, radio):
    yy, xx = np.mgrid[0:h, 0:w]
    dentro = (xx >= x0) & (xx <= x1) & (yy >= y0) & (yy <= y1)
    for cx, cy in ((x0 + radio, y0 + radio), (x1 - radio, y0 + radio), (x0 + radio, y1 - radio), (x1 - radio, y1 - radio)):
        esquina = ((xx < x0 + radio) | (xx > x1 - radio)) & ((yy < y0 + radio) | (yy > y1 - radio))
        cerca = (np.abs(xx - cx) <= radio) & (np.abs(yy - cy) <= radio)
        dentro &= ~(esquina & cerca & ((xx - cx) ** 2 + (yy - cy) ** 2 > radio ** 2))
    return dentro

# ── Logo completo (ícono + texto) ────────────────────────────────────────────
a = leer(f'{raiz}/bff/src/assets/sportmaps-logo.png')
h, w, _ = a.shape
x0, y0, x1, y1 = caja_naranja(a)
icono = mascara_redondeada(h, w, x0 + 2, y0 + 2, x1 - 2, y1 - 2, int((x1 - x0) * 0.16))  # 2 px adentro: sin filo del fondo
gris = a.mean(axis=2)
fondo = np.median(gris[:8, -60:])
alfa_texto = np.clip((fondo - gris) / (fondo - 25), 0, 1)
alfa = np.where(icono, 1.0, alfa_texto)
rgb = np.where(icono[..., None], a, np.full_like(a, 17))  # texto en negro limpio
rgba = np.dstack([rgb, (alfa * 255).astype(np.uint8)])
ys, xs = np.where(alfa > 0.02)
rgba = rgba[max(ys.min() - 4, 0):ys.max() + 5, max(xs.min() - 4, 0):xs.max() + 5]
guardar(rgba, f'{salida}/logo-sportmaps-completo-transparente.png')
# Versión para fondo oscuro: el texto en blanco.
blanco = rgba.copy(); m = blanco[..., 3] > 0
texto = m & (blanco[..., 0] == 17) & (blanco[..., 1] == 17) & (blanco[..., 2] == 17)
blanco[texto, :3] = 255
guardar(blanco, f'{salida}/logo-sportmaps-completo-transparente-texto-blanco.png')

# ── Ícono solo ───────────────────────────────────────────────────────────────
b = leer(f'{raiz}/frontend/public/icons/icon-512.png')
h, w, _ = b.shape
x0, y0, x1, y1 = caja_naranja(b)
mask = mascara_redondeada(h, w, x0, y0, x1, y1, int((x1 - x0) * 0.16))
rgba = np.dstack([b, (mask * 255).astype(np.uint8)])[y0:y1 + 1, x0:x1 + 1]
guardar(rgba, f'{salida}/logo-sportmaps-icono-transparente.png')
print('ok')
