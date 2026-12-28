# Arma en el disco la carpeta «SportMaps · Manuales» por perfil, lista para subirla entera al Drive
# (Drive conserva la estructura al subir una carpeta). Estructura: docs/manuales/ESTRUCTURA-DRIVE.md.
#
#   python docs/manuales/_src/drive/armar.py [destino]      (por defecto D:\Users\Equipo\SportMaps-Manuales)
#
# Copia, no mueve: el repo y OneDrive quedan igual. Un manual que sirve a varios perfiles se copia en
# cada uno (Drive no deja subir accesos directos).
import os, shutil, sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
A = os.path.join(REPO, 'docs', 'manuales', 'academias')
V = os.path.join(REPO, 'docs', 'manuales', 'video')
# Los PDF de los manuales V2 solo están en OneDrive.
OD = r'D:\Users\Equipo\OneDrive - Universidad de San Buenaventura - Bogota\Documents\SportMaps\documentos guias'
DEST = sys.argv[1] if len(sys.argv) > 1 else r'D:\Users\Equipo\SportMaps-Manuales'
RAIZ = os.path.join(DEST, 'SportMaps · Manuales')

def a(n): return os.path.join(A, n)
def v(n): return os.path.join(V, n)
def od(n): return os.path.join(OD, n)
def con_srt(mp4): return [mp4, mp4[:-4] + '.srt'] if os.path.exists(mp4[:-4] + '.srt') else [mp4]

CARNETS = [a('carnets.pdf'), *con_srt(v('carnets.mp4'))]
CALENDARIO = [a('calendario-equipos-familias.pdf')]
DOTACION = [a('guia-uso-dotacion.pdf'), *con_srt(v('dotacion.mp4'))]

ESTRUCTURA = {
    '01 · Escuela (dueño y administración)': {
        'Cobros y pagos': [a('guia-registro-pagos-manual.pdf'), *con_srt(v('cobros-y-pagos.mp4'))],
        'Recordatorios y plantillas de cobro': [a('guia-recordatorios-plantillas.pdf')],
        'Artículos y cobros sueltos': [a('catalogo-articulos-y-torneos.pdf'), *con_srt(v('catalogo-articulos-y-cobros-sueltos.mp4'))],
        'Carnets': CARNETS,
        'Constancias': [a('constancias-escuela.pdf'), *con_srt(v('constancias-escuela.mp4'))],
        'Registro de atletas y QR': [a('Guia-SportMaps-Registro-Atletas-QR.pdf')],
        'Torneos internos': [a('torneos-inscribir-atleta.pdf')],
        'Calendario por equipos': CALENDARIO,
        'Dotación e inventario': DOTACION,
        'Tienda escolar': [a('manual-tienda.pdf')],
        'Contabilidad': [a('manual-contabilidad.pdf')],
        'Facturación electrónica': [a('manual-facturacion-electronica.pdf')],
    },
    '02 · Entrenadores': {
        'Manual del entrenador': [od('manual-entrenador-v2.pdf'), *con_srt(v('manual-entrenador-v2.mp4'))],
        'Tomar asistencia': [a('tomar-asistencia.pdf'), *con_srt(v('tomar-asistencia.mp4'))],
        'Asignar deportistas a categorías': [a('guia-entrenadores-asignar-categoria.pdf'), *con_srt(v('asignar-categoria.mp4'))],
        'Evaluación post-entrenamiento': [a('evaluacion-post-entrenamiento.pdf'), v('evaluacion-post-entrenamiento-entrenador.mp4')],
        'Mesociclo del mes': [a('mesociclo-mes-siguiente.pdf')],
        'Pizarra táctica': [a('pizarra-tactica.pdf'), v('pizarra-tactica-v2.mp4'),
                            *con_srt(v('pizarra-tactica-armar-jugada.mp4')), *con_srt(v('pizarra-tactica-animar-y-compartir.mp4'))],
        'Carnets': CARNETS,
        'Calendario por equipos': CALENDARIO,
        'Dotación e inventario': DOTACION,
    },
    '03 · Padres': {
        'Manual del acudiente': [od('manual-acudiente-v2.pdf'), *con_srt(v('manual-acudiente-v2.mp4'))],
        'Cómo pagan los padres': [a('pagos-de-padres.pdf'), *con_srt(v('pagos-de-padres.mp4'))],
        'Constancias': [a('constancias-padres.pdf'), *con_srt(v('constancias-padres.mp4'))],
        'Evaluación post-entrenamiento': [v('evaluacion-post-entrenamiento-padre.mp4')],
        'Carnets': CARNETS,
        'Calendario por equipos': CALENDARIO,
    },
    '04 · Deportistas': {
        'Manual del deportista': [od('manual-deportista-v2.pdf'), *con_srt(v('manual-deportista-v2.mp4'))],
        'Constancias': [a('constancias-deportistas.pdf'), *con_srt(v('constancias-deportistas.mp4'))],
    },
    '05 · Por cliente': {
        'Besser': [a('besser-inscripcion-qr.pdf'), a('informe-mensual-besser.pdf'), a('whatsapp-familias-besser.pdf')],
        'Carmel': [a('entrenador-carmel.pdf')],
        'Dreamers': [a('dreamers-administracion.pdf'), a('dreamers-familias.pdf'), a('dreamers-adaptacion-completa.pdf')],
        'Dynasty': [a('whatsapp-familias-dynasty.pdf')],
        'Monster': [a('whatsapp-familias-monster.pdf')],
    },
    '99 · Archivo (versiones viejas, no compartir)': {
        '': [a('carnets-digitales.pdf'), od('manual-acudiente-v2.antes-2026-11-09.pdf'), v('pizarra-tactica.mp4')],
    },
}

if os.path.exists(RAIZ):
    shutil.rmtree(RAIZ)
faltan, n, total = [], 0, 0
for perfil, manuales in ESTRUCTURA.items():
    for manual, archivos in manuales.items():
        carpeta = os.path.join(RAIZ, perfil, manual) if manual else os.path.join(RAIZ, perfil)
        os.makedirs(carpeta, exist_ok=True)
        for f in archivos:
            if not os.path.exists(f):
                faltan.append(f); continue
            shutil.copy2(f, carpeta); n += 1; total += os.path.getsize(f)
print(f'{n} archivos, {total / 1e6:.0f} MB en {RAIZ}')
for f in faltan:
    print('FALTA', f)
sys.exit(1 if faltan else 0)
