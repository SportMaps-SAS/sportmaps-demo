/**
 * «Baremo»: rango MEDIO por edad y sexo, por prueba (spec §4.4). Muestra la fuente
 * y la marca «Ajustado por SportMaps»; abajo, los ajustes R1–R8 de la batería.
 * Cargar: «Pegar desde Excel» (bateria_cargar_baremo, reemplazo completo, admin).
 */
import { useState } from 'react';
import { ClipboardPaste, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { EmptyNote, Section } from '@/components/parent/v2/hijos/parts';
import * as cfg from '@/lib/bateria/configuracion';
import type { Baremo, Bateria, Prueba } from '@/lib/bateria/types';
import { baremoPorEdad, fuentesDe, textoTramo } from './configuracionModel';
import { PegarBaremoDialog } from './PegarBaremoDialog';
import { SoloLectura } from './partes';

function Rango({ b }: { b: Baremo | null }) {
  if (!b) return <span className="text-muted-foreground">Sin baremo</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="tabular-nums">{Number(b.medio_min)}–{Number(b.medio_max)}</span>
      {b.ajustado_por_sportmaps && <MarcaSportmaps nota={b.nota} />}
    </span>
  );
}

function MarcaSportmaps({ nota }: { nota: string | null }) {
  return (
    <span title={nota ?? undefined} className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
      Ajustado por SportMaps
    </span>
  );
}

export function SeccionBaremo({ bateria, pruebas, baremos, soloLectura, onGuardado }: {
  bateria: Bateria; pruebas: Prueba[]; baremos: Baremo[]; soloLectura: boolean; onGuardado: () => void;
}) {
  const activas = pruebas.filter((p) => p.activo);
  // Primero las físicas (las que se nivelan por baremo).
  const conBaremo = [...activas.filter((p) => p.grupo === 'fisica'), ...activas.filter((p) => p.grupo !== 'fisica')];
  const [clave, setClave] = useState<string | null>(conBaremo[0]?.clave ?? null);
  const [pegar, setPegar] = useState(false);
  const [quitar, setQuitar] = useState(false);
  const actual = conBaremo.find((p) => p.clave === clave) ?? conBaremo[0] ?? null;
  const filas = actual ? baremoPorEdad(baremos, actual.clave) : [];
  const fuentes = actual ? fuentesDe(baremos, actual.clave) : [];
  const notas = [...new Set(baremos.filter((b) => b.prueba_clave === actual?.clave && b.nota).map((b) => b.nota as string))];

  async function quitarBaremo() {
    if (!actual) return;
    try {
      await cfg.cargarBaremo(bateria.id, cfg.combinarBaremo(baremos, [], [actual.clave]));
      toast.success(`Se quitó el baremo de ${actual.nombre}: queda «Sin baremo» y solo se mira el progreso.`);
      onGuardado();
    } catch (e) {
      toast.error(cfg.mensajeDeError(e));
    } finally {
      setQuitar(false);
    }
  }

  return (
    <div className="space-y-5">
      {soloLectura && <SoloLectura />}
      <p className="max-w-3xl text-sm text-muted-foreground">
        El baremo dice qué es MEDIO para cada edad y sexo. Por debajo del mínimo es BAJO, entre el mínimo y el máximo
        (incluidos) es MEDIO y por encima es ALTO. Sin rango para esa edad sale «Sin baremo» y solo se mira el progreso.
      </p>

      {conBaremo.length === 0 ? (
        <EmptyNote><p>Esta batería no tiene pruebas encendidas.</p></EmptyNote>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[14rem]">
              <Select value={actual?.clave ?? ''} onValueChange={setClave}>
                <SelectTrigger aria-label="Prueba"><SelectValue placeholder="Elige la prueba" /></SelectTrigger>
                <SelectContent>
                  {conBaremo.map((p) => (
                    <SelectItem key={p.clave} value={p.clave}>
                      {p.nombre} {baremos.some((b) => b.prueba_clave === p.clave) ? '' : '· sin baremo'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {!soloLectura && (
              <>
                <Button className="gap-1" onClick={() => setPegar(true)}>
                  <ClipboardPaste className="h-4 w-4" aria-hidden="true" /> Pegar desde Excel
                </Button>
                {filas.length > 0 && (
                  <Button variant="ghost" className="gap-1" onClick={() => setQuitar(true)}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" /> Quitar el baremo de esta prueba
                  </Button>
                )}
              </>
            )}
          </div>

          {actual && actual.grupo !== 'fisica' && (
            <p className="text-sm text-muted-foreground">
              «{actual.nombre}» es {actual.grupo === 'tecnica' ? 'técnica: se califica con los cortes, no con baremo' : 'una medida: no lleva nivel'}.
            </p>
          )}

          {filas.length === 0 ? (
            <EmptyNote><p>{actual?.nombre} no tiene baremo todavía.</p></EmptyNote>
          ) : (
            <>
              {/* Pantalla ancha: tabla. */}
              <div className="hidden overflow-x-auto rounded-2xl border md:block">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 text-left">
                    <tr>
                      <th className="px-4 py-2 font-medium">Edad</th>
                      <th className="px-4 py-2 font-medium">MEDIO hombres</th>
                      <th className="px-4 py-2 font-medium">MEDIO mujeres</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filas.map((f) => (
                      <tr key={`${f.edad_min}-${f.edad_max}`} className="border-t">
                        <td className="px-4 py-2">{textoTramo(f.edad_min, f.edad_max)}</td>
                        <td className="px-4 py-2"><Rango b={f.M} /></td>
                        <td className="px-4 py-2"><Rango b={f.F} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {/* Celular: tarjetas. */}
              <ul className="space-y-2 md:hidden">
                {filas.map((f) => (
                  <li key={`${f.edad_min}-${f.edad_max}`} className="rounded-xl border p-3 text-sm">
                    <p className="font-medium">{textoTramo(f.edad_min, f.edad_max)}</p>
                    <p>Hombres: <Rango b={f.M} /></p>
                    <p>Mujeres: <Rango b={f.F} /></p>
                  </li>
                ))}
              </ul>
              <div className="space-y-1 text-sm">
                <p><span className="font-medium">Fuente:</span> {fuentes.join(' · ')}</p>
                {notas.map((n) => <p key={n} className="text-muted-foreground">{n}</p>)}
              </div>
            </>
          )}
        </>
      )}

      <Section title="Ajustes de SportMaps a esta batería">
        {bateria.ajustes_sportmaps?.length ? (
          <ul>
            {bateria.ajustes_sportmaps.map((a) => (
              <li key={a.clave} className="flex gap-3 border-t px-4 py-3 text-sm first:border-t-0">
                <span className={cn('h-fit rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary')}>{a.clave}</span>
                <span className="space-y-0.5">
                  <span className="block">{a.texto}</span>
                  <span className="block text-xs text-muted-foreground">Fuente: {a.fuente}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 pb-4 text-sm text-muted-foreground">Ninguno: todo lo de esta batería es del club.</p>
        )}
      </Section>

      {pegar && (
        <PegarBaremoDialog
          abierto
          bateriaId={bateria.id}
          pruebas={conBaremo}
          baremos={baremos}
          pruebaInicial={actual?.clave ?? null}
          onCerrar={() => setPegar(false)}
          onGuardado={() => { setPegar(false); onGuardado(); }}
        />
      )}

      <AlertDialog open={quitar} onOpenChange={setQuitar}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Quitar el baremo de {actual?.nombre}?</AlertDialogTitle>
            <AlertDialogDescription>
              La prueba queda «Sin baremo»: no da nivel ni cuenta en el % físico. Lo ya cerrado no cambia.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void quitarBaremo()}>Quitar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
