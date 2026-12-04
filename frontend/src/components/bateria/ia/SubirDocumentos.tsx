/**
 * Subir documentos de la batería para la IA (spec §9b): manual, baremo, planilla o foto.
 * Hasta 5 archivos de 20 MB (PDF, Excel, Word o imagen), con barra de progreso.
 * Los archivos van al bucket privado de la escuela por el BFF; aquí no se guarda nada más.
 */
import { useState } from 'react';
import { AlertTriangle, FileText, Image as ImageIcon, Loader2, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Progress } from '@/components/ui/progress';
import {
  ACCEPT_DOCUMENTOS, MAX_ARCHIVOS, esImagen, subirDocumentos, tamanoLegible, tipoSugerido, validarArchivos,
  type DocumentoSubido, type ResultadoIa, type TipoDocumento,
} from '@/lib/bateria/ia';
import { AvisoIa } from './AnalizarConIA';

const ETIQUETA_TIPO: Record<TipoDocumento, string> = {
  manual: 'Manual',
  baremo: 'Baremo',
  planilla: 'Planilla',
  foto: 'Foto de la hoja',
  otro: 'Otro',
};

export interface SubirDocumentosProps {
  schoolId: string;
  bateriaId?: string | null;
  jornadaId?: string | null;
  /** Máximo de archivos (1 para leer una planilla). Por defecto 5. */
  max?: number;
  accept?: string;
  /** Tipos que se pueden elegir; el primero es el de por defecto si el archivo no sugiere otro. */
  tipos?: TipoDocumento[];
  textoBoton?: string;
  disabled?: boolean;
  onSubidos: (docs: DocumentoSubido[]) => void;
}

interface Elegido { file: File; tipo: TipoDocumento }

export function SubirDocumentos({
  schoolId, bateriaId, jornadaId, max = MAX_ARCHIVOS, accept = ACCEPT_DOCUMENTOS,
  tipos = ['manual', 'baremo', 'planilla', 'foto', 'otro'], textoBoton = 'Subir', disabled = false, onSubidos,
}: SubirDocumentosProps) {
  const [elegidos, setElegidos] = useState<Elegido[]>([]);
  const [rechazos, setRechazos] = useState<string[]>([]);
  const [progreso, setProgreso] = useState<number | null>(null);
  const [fallo, setFallo] = useState<Exclude<ResultadoIa<never>, { kind: 'ok' }> | null>(null);
  const subiendo = progreso !== null;

  function agregar(lista: FileList | null) {
    if (!lista?.length) return;
    const nuevos = [...lista];
    const { aceptados, rechazos: r } = validarArchivos(nuevos, elegidos.length);
    const tope = Math.max(0, max - elegidos.length);
    const entran = aceptados.slice(0, tope);
    const sobran = aceptados.slice(tope).map((i) => `«${nuevos[i].name}»: máximo ${max} ${max === 1 ? 'archivo' : 'archivos'}.`);
    setRechazos([...r, ...sobran]);
    setFallo(null);
    setElegidos((prev) => [
      ...prev,
      ...entran.map((i) => {
        const sug = tipoSugerido(nuevos[i]);
        return { file: nuevos[i], tipo: tipos.includes(sug) ? sug : tipos[0] };
      }),
    ]);
  }

  async function subir() {
    if (!elegidos.length) return;
    setFallo(null);
    setProgreso(0);
    const r = await subirDocumentos({ schoolId, bateriaId, jornadaId, archivos: elegidos, onProgreso: setProgreso });
    setProgreso(null);
    if (r.kind === 'ok') {
      setElegidos([]);
      onSubidos(r.data.documentos);
    } else {
      setFallo(r);
    }
  }

  const lleno = elegidos.length >= max;

  return (
    <div className="space-y-3" data-testid="subir-documentos">
      <label
        className={`flex min-h-touch cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed p-4 text-center text-sm hover:bg-muted/50 ${lleno || subiendo || disabled ? 'pointer-events-none opacity-50' : ''}`}
      >
        <Upload className="h-5 w-5" aria-hidden="true" />
        <span className="font-medium">{max === 1 ? 'Elegir el archivo' : 'Elegir archivos'}</span>
        <span className="text-xs text-muted-foreground">
          PDF, Excel, Word o fotos · {max === 1 ? 'uno solo' : `hasta ${max}`} · máximo 20 MB {max === 1 ? '' : 'cada uno'}
        </span>
        <input
          type="file"
          multiple={max > 1}
          accept={accept}
          className="sr-only"
          disabled={lleno || subiendo || disabled}
          aria-label="Elegir archivos"
          onChange={(e) => { agregar(e.target.files); e.target.value = ''; }}
        />
      </label>

      {rechazos.length > 0 && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4 text-sm">{rechazos.map((r, i) => <li key={i}>{r}</li>)}</ul>
          </AlertDescription>
        </Alert>
      )}

      {elegidos.length > 0 && (
        <ul className="divide-y rounded-md border">
          {elegidos.map((x, i) => (
            <li key={`${x.file.name}-${i}`} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              {esImagen(x.file)
                ? <ImageIcon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                : <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
              <span className="min-w-0 flex-1 truncate">{x.file.name}</span>
              <span className="text-xs text-muted-foreground">{tamanoLegible(x.file.size)}</span>
              {tipos.length > 1 && (
                <select
                  className="rounded-md border bg-background px-2 py-1 text-xs"
                  value={x.tipo}
                  disabled={subiendo}
                  aria-label={`Qué es «${x.file.name}»`}
                  onChange={(e) => {
                    const tipo = e.target.value as TipoDocumento;
                    setElegidos((prev) => prev.map((y, j) => (j === i ? { ...y, tipo } : y)));
                  }}
                >
                  {tipos.map((t) => <option key={t} value={t}>{ETIQUETA_TIPO[t]}</option>)}
                </select>
              )}
              <Button
                variant="ghost" size="icon" className="h-8 w-8" disabled={subiendo}
                aria-label={`Quitar «${x.file.name}»`}
                onClick={() => setElegidos((prev) => prev.filter((_, j) => j !== i))}
              >
                <X className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {subiendo && (
        <div className="space-y-1" aria-live="polite">
          <Progress value={progreso ?? 0} className="h-2" aria-label="Progreso de la subida" />
          <p className="text-xs text-muted-foreground">Subiendo… {progreso} %</p>
        </div>
      )}

      {fallo && <AvisoIa resultado={fallo} />}

      {elegidos.length > 0 && (
        <Button className="min-h-touch w-full" disabled={subiendo || disabled} onClick={() => void subir()}>
          {subiendo ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
          {subiendo ? 'Subiendo…' : textoBoton}
        </Button>
      )}
    </div>
  );
}

export default SubirDocumentos;
