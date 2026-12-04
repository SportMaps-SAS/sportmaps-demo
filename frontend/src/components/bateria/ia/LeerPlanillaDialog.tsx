/**
 * Leer resultados desde una planilla o una foto de la hoja de cancha (spec §9b.2).
 *
 * Subir → «Leer con IA» → las filas leídas se convierten al formato de lectura del
 * importador del Excel (LecturaExcel) y se entregan con `onLeida`: así se reutiliza su
 * pantalla de emparejamiento y confirmación. Nada se escribe aquí.
 *
 * Si el archivo es el Excel de la batería (plantilla conocida), el BFF responde
 * usar_parser: se lee sin IA desde «Importar Excel» (no se gasta nada).
 */
import { useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import type { Baremo, Bateria, Prueba } from '@/lib/bateria/types';
import {
  ACCEPT_PLANILLA, lecturaDesdeFilasIa, leerPlanilla,
  type DocumentoSubido, type LecturaIa, type ResultadoIa,
} from '@/lib/bateria/ia';
import { SubirDocumentos } from './SubirDocumentos';
import { AvisoIa, CupoIa } from './AnalizarConIA';
import { useCupoIa } from './useCupoIa';

export interface LecturaPlanillaIa extends LecturaIa {
  nombreArchivo: string;
}

export interface LeerPlanillaDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schoolId: string;
  jornadaId: string;
  temporada: number;
  fechaEvaluacion?: string | null;
  /** Con la batería, se ignoran pruebas y campos que no existen y la prueba de cruce da 0. */
  pruebas?: Prueba[];
  baremos?: Baremo[];
  bateria?: Pick<Bateria, 'corte_alto' | 'corte_bajo' | 'formula_fisico'>;
  /** Filas leídas, en el formato del importador: van al emparejamiento y la confirmación. */
  onLeida: (r: LecturaPlanillaIa) => void;
  /** Es el Excel de la batería: llevar a «Importar Excel» (parser sin IA). */
  onUsarParser?: () => void;
}

type Paso = 'subir' | 'leyendo' | 'parser';

export function LeerPlanillaDialog({
  open, onOpenChange, schoolId, jornadaId, temporada, fechaEvaluacion, pruebas, baremos, bateria, onLeida, onUsarParser,
}: LeerPlanillaDialogProps) {
  const { balance, actualizar } = useCupoIa();
  const [paso, setPaso] = useState<Paso>('subir');
  const [fallo, setFallo] = useState<Exclude<ResultadoIa<never>, { kind: 'ok' }> | null>(null);

  function cerrar(v: boolean) {
    if (paso === 'leyendo') return;
    if (!v) { setPaso('subir'); setFallo(null); }
    onOpenChange(v);
  }

  async function leer(docs: DocumentoSubido[]) {
    const doc = docs[0];
    if (!doc) return;
    setPaso('leyendo');
    setFallo(null);
    const r = await leerPlanilla(jornadaId, doc.id);
    if (r.kind !== 'ok') {
      setFallo(r);
      if (r.kind === 'needs_more') actualizar(r.balance);
      setPaso('subir');
      return;
    }
    actualizar(r.data.balance);
    if (r.data.usar_parser) { setPaso('parser'); return; }
    const lectura = lecturaDesdeFilasIa(r.data.filas ?? [], { temporada, fechaEvaluacion, pruebas, baremos, bateria });
    if (!lectura.lectura.filas.length) {
      setFallo({ kind: 'error', message: 'La IA no encontró resultados legibles en el archivo. Prueba con una foto más nítida y derecha.' });
      setPaso('subir');
      return;
    }
    onLeida({ ...lectura, nombreArchivo: doc.nombre });
    setPaso('subir');
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={cerrar}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-violet-600" aria-hidden="true" /> Leer una planilla o una foto
          </DialogTitle>
          <DialogDescription>
            Sube la foto de la hoja de cancha o tu propia planilla. La IA saca la tabla de deportistas y valores; después
            confirmas a cada uno, como al importar el Excel. Nada se guarda sin confirmar.
          </DialogDescription>
        </DialogHeader>

        {paso === 'subir' && (
          <div className="space-y-3">
            <SubirDocumentos
              schoolId={schoolId} jornadaId={jornadaId} max={1} accept={ACCEPT_PLANILLA}
              tipos={['foto', 'planilla']} textoBoton="Leer con IA" onSubidos={(d) => void leer(d)}
            />
            <p className="text-xs text-muted-foreground">
              Lo que la IA lea con letra dudosa sale resaltado para que lo compares con la hoja. La foto se guarda 90 días
              en el espacio privado de la escuela y después se borra.
            </p>
            <CupoIa balance={balance} />
            {fallo && <AvisoIa resultado={fallo} balance={balance} />}
          </div>
        )}

        {paso === 'leyendo' && (
          <div className="flex flex-col items-center gap-2 py-6 text-sm text-muted-foreground" aria-live="polite">
            <Loader2 className="h-6 w-6 animate-spin" />
            Leyendo la planilla… puede tardar un minuto.
          </div>
        )}

        {paso === 'parser' && (
          <Alert>
            <CheckCircle2 className="h-4 w-4" />
            <AlertTitle>Es el Excel de la batería</AlertTitle>
            <AlertDescription>
              Ese formato lo leemos sin IA y sin gastar tu cupo. Súbelo en «Importar Excel» de la jornada.
            </AlertDescription>
          </Alert>
        )}

        {paso === 'parser' && (
          <DialogFooter>
            <Button variant="ghost" onClick={() => cerrar(false)}>Cerrar</Button>
            {onUsarParser && (
              <Button className="gap-2" onClick={() => { cerrar(false); onUsarParser(); }}>
                <FileSpreadsheet className="h-4 w-4" /> Ir a «Importar Excel»
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default LeerPlanillaDialog;
