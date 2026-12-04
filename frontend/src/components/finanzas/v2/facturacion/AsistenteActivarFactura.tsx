/**
 * Asistente «Activar facturación electrónica»: un paso por pantalla, nada se guarda hasta el último
 * paso, y guarda con el MISMO endpoint que el diálogo actual (invoicingApi.saveProvider). Siempre
 * en modo pruebas. Las claves viven solo en el estado de este componente: no se registran ni se
 * muestran en mensajes de error.
 */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { invoicingApi, type InvoiceProviderRow, type OwnerType } from '@/lib/api/invoicing';
import {
  PASOS_ASISTENTE, TITULOS_PASO, construirBodyProvider, datosIniciales, validarPaso, validarTodo,
  type DatosAsistente, type ErroresAsistente,
} from '@/lib/finanzas/asistenteFactura';
import { PasoFacturador } from './PasoFacturador';
import { PasoClaves } from './PasoClaves';
import { PasoNumeracion } from './PasoNumeracion';
import { PasoEmpresa } from './PasoEmpresa';
import { PasoPrueba } from './PasoPrueba';

export interface AsistenteActivarFacturaProps {
  ownerType: OwnerType;
  ownerId: string;
  supported?: string[];
  /** Facturador ya guardado (las claves vacías significan «no las cambio»). */
  existente?: InvoiceProviderRow | null;
  onTerminado?: () => void;
  onCancelar?: () => void;
}

/** Mensaje para el dueño; nunca el cuerpo crudo de la respuesta (podría traer datos de la cuenta). */
function mensajeDeError(err: unknown): string {
  const status = (err as { status?: number } | null)?.status;
  if (status === 403) return 'No tienes permiso para configurar la facturación de esta escuela.';
  if (status === 400) return 'Revisa los datos: el servidor no aceptó alguno de ellos.';
  return 'No se pudo guardar. No se cambió nada; intenta de nuevo.';
}

export function AsistenteActivarFactura({ ownerType, ownerId, supported = ['factus'], existente = null, onTerminado, onCancelar }: AsistenteActivarFacturaProps) {
  const qc = useQueryClient();
  const [indice, setIndice] = useState(0);
  const [datos, setDatos] = useState<DatosAsistente>(() => datosIniciales(existente, supported));
  const [errores, setErrores] = useState<ErroresAsistente>({});
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null);
  const [guardado, setGuardado] = useState(false);

  const paso = PASOS_ASISTENTE[indice];
  const ultimo = indice === PASOS_ASISTENTE.length - 1;
  const op = { tieneExistente: !!existente, supported };

  const guardar = useMutation({
    mutationFn: () => invoicingApi.saveProvider(ownerType, ownerId, construirBodyProvider(datos, existente)),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['einv-providers', ownerType, ownerId] });
      setGuardado(true);
      onTerminado?.();
    },
    onError: (e) => setErrorGuardar(mensajeDeError(e)),
  });

  const cambiar = (parcial: Partial<DatosAsistente>) => {
    setDatos((d) => ({ ...d, ...parcial }));
    setErrores((e) => {
      const copia = { ...e };
      for (const k of Object.keys(parcial) as (keyof DatosAsistente)[]) delete copia[k];
      return copia;
    });
  };

  const siguiente = () => {
    const e = validarPaso(paso, datos, op);
    setErrores(e);
    if (Object.keys(e).length === 0) setIndice((i) => Math.min(i + 1, PASOS_ASISTENTE.length - 1));
  };

  const terminar = () => {
    setErrorGuardar(null);
    const r = validarTodo(datos, op);
    if (!r.ok) {
      setErrores(r.errores);
      setIndice(PASOS_ASISTENTE.indexOf(r.primerPaso!));
      return;
    }
    guardar.mutate();
  };

  if (guardado) {
    return (
      <section className="mx-auto max-w-md rounded-xl border bg-card p-5" aria-live="polite">
        <h2 className="text-lg font-semibold">Facturación electrónica lista en modo pruebas</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Ninguna factura sale a la DIAN de verdad todavía. Emite una factura de prueba desde la lista para comprobar tus claves.
        </p>
      </section>
    );
  }

  const info = TITULOS_PASO[paso];
  return (
    <section className="mx-auto flex max-w-md flex-col gap-4 rounded-xl border bg-card p-5" aria-label="Activar facturación electrónica">
      <header className="grid gap-2">
        <p className="text-sm text-muted-foreground">Paso {indice + 1} de {PASOS_ASISTENTE.length}</p>
        <div role="progressbar" aria-valuemin={1} aria-valuemax={PASOS_ASISTENTE.length} aria-valuenow={indice + 1} className="h-1.5 w-full overflow-hidden rounded bg-muted">
          <div className="h-full bg-primary transition-all" style={{ width: `${((indice + 1) / PASOS_ASISTENTE.length) * 100}%` }} />
        </div>
        <h2 className="text-lg font-semibold">{info.titulo}</h2>
        <p className="text-sm">{info.pregunta}</p>
      </header>

      {paso === 'facturador' && <PasoFacturador datos={datos} errores={errores} onCambio={cambiar} supported={supported} />}
      {paso === 'claves' && <PasoClaves datos={datos} errores={errores} onCambio={cambiar} tieneExistente={!!existente} />}
      {paso === 'numeracion' && <PasoNumeracion datos={datos} errores={errores} onCambio={cambiar} />}
      {paso === 'empresa' && <PasoEmpresa datos={datos} errores={errores} onCambio={cambiar} />}
      {paso === 'prueba' && <PasoPrueba datos={datos} />}

      {errorGuardar && <p role="alert" className="text-sm text-destructive">{errorGuardar}</p>}

      <footer className="flex flex-col-reverse gap-2 pb-[env(safe-area-inset-bottom)] sm:flex-row sm:justify-between">
        {indice > 0 ? (
          <Button type="button" variant="outline" className="h-touch min-w-touch" onClick={() => setIndice((i) => i - 1)} disabled={guardar.isPending}>
            Atrás
          </Button>
        ) : onCancelar ? (
          <Button type="button" variant="ghost" className="h-touch min-w-touch" onClick={onCancelar}>Cancelar</Button>
        ) : <span />}
        {ultimo ? (
          <Button type="button" className="h-touch min-w-touch" onClick={terminar} disabled={guardar.isPending}>
            {guardar.isPending ? 'Guardando…' : 'Guardar y empezar en modo pruebas'}
          </Button>
        ) : (
          <Button type="button" className="h-touch min-w-touch" onClick={siguiente}>Siguiente</Button>
        )}
      </footer>
    </section>
  );
}

export default AsistenteActivarFactura;
