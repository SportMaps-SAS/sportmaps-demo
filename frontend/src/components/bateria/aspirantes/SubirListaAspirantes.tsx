/**
 * «Subir lista (Excel)»: la escuela trae su lista de aspirantes en un .xlsx. Se lee
 * EN EL NAVEGADOR (no se guarda el archivo), se muestra la previa con lo que no se
 * entendió por fila, y al confirmar se crean en una sola llamada
 * (bateria_registrar_aspirantes_lote). Lo que ya estaba no se duplica.
 * Autocontenido: lo montan la revisión (pestaña Aspirantes) y la cancha.
 */
import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { esErrorDeRed, mensajeDeError, registrarAspirantesLote } from '@/lib/bateria/api';
import {
  ListaInvalidaError, MAX_FILAS_LISTA, leerListaAspirantes, resumenLote,
  type CampoLista, type LecturaLista, type ProblemaFila,
} from '@/lib/bateria/listaAspirantes';
import type { Jornada, Posicion } from '@/lib/bateria/types';

interface Props {
  jornada: Pick<Jornada, 'id' | 'tipo' | 'estado'>;
  posiciones: Posicion[];
  onListo?: () => void | Promise<void>;
}

const ETIQUETA_CAMPO: Record<CampoLista, string> = {
  nombre: 'Nombre', apellidos: 'Apellidos', fecha: 'Fecha de nacimiento', anio: 'Año de nacimiento',
  sexo: 'Sexo', telefono: 'Celular', documento: 'Documento', posicion: 'Posición',
};

function Problemas({ titulo, lista, tono }: { titulo: string; lista: ProblemaFila[]; tono: 'error' | 'aviso' }) {
  if (!lista.length) return null;
  return (
    <details className="rounded-xl border p-3 text-sm" open={tono === 'error'}>
      <summary className={`cursor-pointer font-medium ${tono === 'error' ? 'text-destructive' : ''}`}>
        {titulo} ({lista.length})
      </summary>
      <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">
        {lista.map((p, i) => <li key={`${p.fila}-${i}`}>Fila {p.fila}: {p.motivo}</li>)}
      </ul>
    </details>
  );
}

export function SubirListaAspirantes({ jornada, posiciones, onListo }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [lectura, setLectura] = useState<LecturaLista | null>(null);
  const [archivo, setArchivo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<{ texto: string; errores: ProblemaFila[] } | null>(null);

  if (jornada.tipo !== 'convocatoria' || jornada.estado !== 'abierta') return null;

  const limpiar = () => {
    setLectura(null);
    setArchivo(null);
    setError(null);
    if (input.current) input.current.value = '';
  };

  const elegir = async (file: File | undefined) => {
    if (!file) return;
    setHecho(null);
    setError(null);
    setLectura(null);
    if (!/\.xlsx$/i.test(file.name)) {
      setError('Elige un archivo de Excel .xlsx. Si es .xls o .csv, ábrelo y guárdalo como .xlsx.');
      return;
    }
    setLeyendo(true);
    try {
      setLectura(await leerListaAspirantes(file, posiciones));
      setArchivo(file.name);
    } catch (e) {
      setError(e instanceof ListaInvalidaError ? e.message : 'No se pudo leer el archivo. Revisa que sea un Excel .xlsx.');
    } finally {
      setLeyendo(false);
    }
  };

  const subir = async () => {
    if (!lectura?.filas.length) return;
    setEnviando(true);
    setError(null);
    try {
      const r = await registrarAspirantesLote(jornada.id, lectura.filas);
      setHecho({ texto: resumenLote(r), errores: r.errores ?? [] });
      limpiar();
      await onListo?.();
    } catch (e) {
      setError(esErrorDeRed(e)
        ? 'Sin conexión. Inténtalo cuando vuelva la señal.'
        : mensajeDeError(e).replace('No se pudo guardar', 'No se pudo subir la lista'));
    } finally {
      setEnviando(false);
    }
  };

  const demasiadas = (lectura?.filas.length ?? 0) > MAX_FILAS_LISTA;

  return (
    <div className="space-y-3">
      <input
        ref={input}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="sr-only"
        aria-label="Archivo de Excel con la lista de aspirantes"
        onChange={(e) => { void elegir(e.target.files?.[0]); }}
      />
      {!lectura && (
        <Button
          type="button" variant="outline" className="min-h-touch w-full gap-2 sm:w-auto"
          disabled={leyendo} onClick={() => input.current?.click()}
        >
          {leyendo
            ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            : <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />}
          {leyendo ? 'Leyendo el archivo…' : 'Subir lista de aspirantes (Excel)'}
        </Button>
      )}

      {lectura && (
        <div className="space-y-3 rounded-2xl border bg-card p-4">
          <div>
            <p className="font-semibold">
              {lectura.filas.length === 1 ? '1 aspirante listo' : `${lectura.filas.length} aspirantes listos`} para subir
            </p>
            <p className="text-xs text-muted-foreground">
              {archivo} · columnas que entendimos:{' '}
              {(Object.keys(lectura.columnas) as CampoLista[]).map((c) => ETIQUETA_CAMPO[c]).join(', ')}
            </p>
          </div>

          {demasiadas && (
            <p className="flex items-start gap-2 text-sm text-destructive" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              Son más de {MAX_FILAS_LISTA}. Divide el archivo y súbelo por partes.
            </p>
          )}

          {lectura.filas.length > 0 && (
            <ul className="max-h-64 divide-y overflow-y-auto rounded-xl border text-sm">
              {lectura.filas.map((f) => (
                <li key={f.fila} className="px-3 py-2">
                  <span className="font-medium">{f.nombre}</span>
                  <span className="block text-xs text-muted-foreground">
                    {[
                      f.fecha_nacimiento ?? (f.anio ? `Año ${f.anio}` : null),
                      f.sexo === 'F' ? 'Femenino' : f.sexo === 'M' ? 'Masculino' : null,
                      f.posicion_key ? posiciones.find((p) => p.position_key === f.posicion_key)?.nombre ?? f.posicion_key : null,
                      f.telefono,
                    ].filter(Boolean).join(' · ') || `Fila ${f.fila}`}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <Problemas titulo="No se van a subir" lista={lectura.errores} tono="error" />
          <Problemas titulo="Se suben sin ese dato" lista={lectura.avisos} tono="aviso" />

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              type="button" className="min-h-touch gap-2"
              disabled={enviando || !lectura.filas.length || demasiadas} onClick={subir}
            >
              {enviando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
              {lectura.filas.length === 1 ? 'Subir 1 aspirante' : `Subir ${lectura.filas.length} aspirantes`}
            </Button>
            <Button type="button" variant="ghost" className="min-h-touch" disabled={enviando} onClick={limpiar}>
              Cancelar
            </Button>
          </div>
        </div>
      )}

      <div aria-live="polite">
        {hecho && (
          <div className="space-y-2">
            <p className="flex items-start gap-2 text-sm">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>{hecho.texto}</span>
            </p>
            <Problemas titulo="No se subieron" lista={hecho.errores} tono="error" />
          </div>
        )}
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      </div>
    </div>
  );
}
