/**
 * Precarga datos de factura electrónica desde un JSON de filas (el mismo
 * formato `FilaArchivo` del POST /api/v1/invoicing/precarga/school/:id).
 * Spec: docs/specs/factura-electronica-precarga-y-confirmacion.md
 *
 *   npx tsx scripts/factura-precargar-json.ts <school_id> <filas.json>            # simulación
 *   npx tsx scripts/factura-precargar-json.ts <school_id> <filas.json> --aplicar  # escribe 'por_confirmar'
 *   opcionales: --plazo=10  --sin-incluir-todos
 *
 * Sirve cuando los datos no salen de un Excel que la pantalla entienda (p. ej.
 * documentos leídos de fotos). El JSON NO se versiona: trae datos personales.
 * Nunca pisa a quien ya respondió (lo garantiza factura_pagador_precargar).
 */
import 'dotenv/config';
import * as fs from 'fs';
import { precargarDesdeArchivo, type FilaArchivo } from '../src/services/precarga-factura.service';

async function main() {
    const [schoolId, ruta] = process.argv.slice(2);
    if (!schoolId || !ruta) {
        console.error('Uso: npx tsx scripts/factura-precargar-json.ts <school_id> <filas.json> [--aplicar] [--plazo=10]');
        process.exit(1);
    }
    const aplicar = process.argv.includes('--aplicar');
    const plazo = Number((process.argv.find((a) => a.startsWith('--plazo=')) ?? '--plazo=10').split('=')[1]);
    const filas = JSON.parse(fs.readFileSync(ruta, 'utf8')) as FilaArchivo[];

    const r = await precargarDesdeArchivo({
        schoolId,
        filas,
        dryRun: !aplicar,
        plazoDias: plazo,
        incluirSinDatos: !process.argv.includes('--sin-incluir-todos'),
        origen: 'script:' + ruta.split(/[\\/]/).pop(),
    });
    // Sin datos personales en la salida: solo conteos y el número de fila.
    console.log(JSON.stringify({
        modo: aplicar ? 'APLICADO' : 'simulacion',
        filas: r.filas, casadas: r.casadas, sinCasar: r.sinCasar.length,
        filasSinCasar: r.sinCasar.map((s) => s.fila),
        pagadores: r.pagadores,
        completos: r.pagadoresConDatosCompletos,
        sinDatos: r.pagadoresSinDatos,
        resultado: r.resultado ?? null,
    }, null, 2));
}

main().catch((e) => { console.error(e?.message ?? e); process.exit(1); });
