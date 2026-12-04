import type { DatosAsistente } from '@/lib/finanzas/asistenteFactura';

/**
 * Paso 5. No existe un endpoint de «probar conexión» en el BFF (spec §1.5 FE4), así que este paso
 * es una GUÍA: al guardar queda en modo pruebas y no se emite nada real. Nunca muestra claves.
 */
export function PasoPrueba({ datos }: { datos: DatosAsistente }) {
  const filas: Array<[string, string]> = [
    ['Facturador', datos.provider === 'factus' ? 'Factus' : datos.provider],
    ['Consecutivo de facturas', datos.numberingRangeId || '—'],
    ['Consecutivo de correcciones', datos.creditNoteRangeId || 'Sin configurar'],
    ['Modo', 'Pruebas'],
  ];
  return (
    <div className="grid gap-4">
      <dl className="grid gap-2 rounded-lg border p-3 text-sm">
        {filas.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="rounded-lg border border-sky-500/40 bg-sky-500/5 p-3 text-sm">
        <p className="font-medium">Al guardar quedas en modo pruebas.</p>
        <p className="mt-1 text-muted-foreground">
          Ninguna factura sale a la DIAN de verdad. Todavía no podemos probar tus claves con un botón;
          para comprobarlas, emite una factura de prueba desde la lista de facturas. Pasar a producción es una acción aparte, con confirmación.
        </p>
      </div>
    </div>
  );
}
