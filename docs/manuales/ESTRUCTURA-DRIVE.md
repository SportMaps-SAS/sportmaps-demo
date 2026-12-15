# Manuales de SportMaps en el Drive: estructura por perfil

Drive de **contacto@sportmaps.co** → Mi unidad → **Manuales y videos SportMaps**. Se reorganizó el 2026-12-02.

Antes era una carpeta plana con 36 archivos. Se reorganizó **moviendo** cada archivo, así que los enlaces que ya se habían compartido siguen funcionando.
Los PDF desactualizados se reemplazaron con **Gestionar versiones**: el enlace y el nombre son los mismos, la versión vieja queda en el historial del archivo y nadie recibe un enlace viejo.

```
Manuales y videos SportMaps
├── 01 · Escuela (dueño y administración)
│     cobros y pagos (guia-registro-pagos-manual.pdf, cobros-y-pagos.mp4)
│     recordatorios de cobro (guia-recordatorios-plantillas.pdf)
│     artículos y cobros sueltos (catalogo-articulos-y-torneos.pdf, catalogo-articulos-y-cobros-sueltos.mp4)
│     carnets (carnets.pdf; FALTA carnets.mp4)
│     constancias (constancias-escuela.pdf/.mp4)
│     registro de atletas y QR (Guia-SportMaps-Registro-Atletas-QR.pdf)
│     torneos internos (torneos-inscribir-atleta.pdf)
│     calendario por equipos (calendario-equipos-familias.pdf)
│     dotación (guia-uso-dotacion.pdf, dotacion.mp4)
│     tienda, contabilidad, facturación electrónica
├── 02 · Entrenadores
│     manual del entrenador (manual-entrenador-v2.pdf; FALTA manual-entrenador-v2.mp4)
│     tomar asistencia, asignar categoría, evaluación post-entrenamiento, mesociclo
│     pizarra táctica (pizarra-tactica.pdf, armar-jugada.mp4, animar-y-compartir.mp4; FALTA pizarra-tactica-v2.mp4)
├── 03 · Padres
│     manual del acudiente (manual-acudiente-v2.pdf; FALTA manual-acudiente-v2.mp4)
│     cómo pagan los padres, constancias (padres), evaluación post-entrenamiento (video del padre)
├── 04 · Deportistas
│     manual del deportista (manual-deportista-v2.pdf; FALTA manual-deportista-v2.mp4)
│     constancias (deportistas)
├── 05 · Por cliente    (cada archivo ya trae el cliente en el nombre: besser-, dreamers-, carmel, dynasty, monster)
└── 99 · Archivo (no compartir)
      carnets-digitales.pdf (reemplazado por carnets.pdf) · mensajes-cobro-whatsapp.pdf (propuesta interna)
```

Cada video va con su `.srt` (subtítulos) al lado.

## Pendiente

- **Cinco videos de más de 10 MB** no se pudieron subir desde Claude en Chrome (tiene un tope de 10 MB por subida). Hay que arrastrarlos a mano desde `docs/manuales/video/`:
  `carnets.mp4` → 01 · Escuela · `manual-entrenador-v2.mp4` y `pizarra-tactica-v2.mp4` → 02 · Entrenadores ·
  `manual-acudiente-v2.mp4` → 03 · Padres · `manual-deportista-v2.mp4` → 04 · Deportistas.
- **Registro de escuelas** (`registro-escuela.pdf` y sus dos videos): no se subió. Muestra el flujo de la fase 0, que se descartó el 2026-12-01, y hay que volver a grabarlo.
- Carnets, calendario y dotación también le sirven a entrenadores y padres. Si hace falta, se agrega un **acceso directo** (Mayús+Z en Drive) en esas carpetas, para no duplicar el archivo.

## Para la próxima actualización

- Un PDF o video que **ya existe** se reemplaza con clic derecho → Información del archivo → **Gestionar versiones** → Subir nueva versión.
  No se sube como archivo nuevo: así el enlace no cambia.
- `docs/manuales/_src/drive/armar.py` arma en el disco la misma estructura, por si se quiere subir completa en otro Drive.
