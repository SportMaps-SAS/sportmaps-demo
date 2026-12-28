# Archivos ficticios para el video de carnets: escudo del club (PNG transparente, 600 px)
# y un certificado de seguro deportivo (PDF de una página). Uso: python generar_archivos.py <carpeta>
import sys, pymupdf
out = sys.argv[1]
d = pymupdf.open(); p = d.new_page(width=300, height=300)
escudo = [(40, 30), (260, 30), (260, 150), (150, 280), (40, 150)]
p.draw_polyline(escudo + [escudo[0]], color=(1, 0.8, 0.1), fill=(0.05, 0.25, 0.55), width=10, closePath=True)
p.draw_rect(pymupdf.Rect(40, 100, 260, 122), color=None, fill=(1, 0.8, 0.1))
p.insert_text((150 - pymupdf.get_text_length('CCD', 'hebo', 44) / 2, 86), 'CCD', fontsize=44, fontname='hebo', color=(1, 1, 1))
p.insert_textbox(pymupdf.Rect(40, 130, 260, 200), '2026', fontsize=30, fontname='hebo', color=(1, 1, 1), align=1)
p.get_pixmap(dpi=144, alpha=True).save(f'{out}/escudo-club-campestre.png')
s = pymupdf.open(); q = s.new_page()
q.insert_text((60, 90), 'Certificado de seguro deportivo', fontsize=20, fontname='hebo')
for i, t in enumerate(['Aseguradora: Seguros Demo S.A.', 'Asegurado: Tomás Herrera', 'Póliza: SD-2026-55821', 'Vigencia: 01/12/2026 al 30/11/2027', 'Documento de prueba (ficticio).']):
    q.insert_text((60, 140 + i * 26), t, fontsize=13)
s.save(f'{out}/seguro-deportivo-tomas.pdf')
print('ok')
