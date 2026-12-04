/**
 * Detalle de un deportista en la revisión: todas sus mediciones, la observación
 * de cada prueba, la «Observación general» (solo en borrador), Cerrar y Reabrir.
 *
 * Cerrar va con la `version` del resultado: si alguien lo cambió mientras se
 * veía (version_conflict), se recarga y se avisa. Reabrir es del metodólogo o
 * del admin, con motivo (R6).
 */
import { useEffect, useState } from 'react';
import { Loader2, Lock, LockOpen } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import * as api from '@/lib/bateria/api';
import { pct } from '@/lib/bateria/calculo';
import type { Medicion, Prueba } from '@/lib/bateria/types';
import { BateriaInforme } from '../informe/BateriaInforme';
import { NivelBadge } from '../informe/NivelBadge';
import { BorradorObservacionIA } from '../ia/AnalizarConIA';
import { aplicaAPosicion, formatearFecha, formatearValor } from '../informe/informeModel';
import { ETIQUETA_ESTADO, type FilaResumen } from './revisionModel';
import type { RolBateria } from './useRevisionData';

function valoresCapturados(p: Prueba, m: Medicion | undefined): string {
  if (!m) return '';
  return p.campos
    .filter((c) => typeof m.valores?.[c.clave] === 'number')
    .map((c) => `${c.etiqueta ?? c.clave}: ${String(m.valores[c.clave]).replace('.', ',')}`)
    .join(' · ');
}

export function DetalleResultado({ fila, pruebas, mediciones, rol, schoolId, onCambio }: {
  fila: FilaResumen;
  pruebas: Prueba[];
  mediciones: Medicion[];
  rol: RolBateria;
  schoolId: string;
  onCambio: () => Promise<void>;
}) {
  const r = fila.resultado;
  const [obs, setObs] = useState(r?.observacion_general ?? '');
  const [motivo, setMotivo] = useState('');
  const [ocupado, setOcupado] = useState<null | 'obs' | 'cerrar' | 'reabrir'>(null);
  useEffect(() => { setObs(r?.observacion_general ?? ''); }, [r?.id, r?.observacion_general]);

  if (!r) {
    return (
      <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
        {fila.nombre} todavía no tiene ninguna prueba anotada en esta jornada. Se anota desde la cancha.
      </p>
    );
  }

  const propias = mediciones.filter((m) => m.resultado_id === r.id);
  const porClave = new Map(propias.map((m) => [m.prueba_clave, m]));
  const lista = pruebas
    .filter((p) => p.activo !== false && (porClave.has(p.clave) || aplicaAPosicion(p, r.posicion_key)))
    .sort((a, b) => a.orden - b.orden);
  const borrador = r.estado === 'borrador';
  const puedeReabrir = rol === 'admin' || rol === 'metodologo';
  const obsCambio = (obs.trim() || null) !== (r.observacion_general?.trim() || null);

  const conAviso = async (accion: () => Promise<unknown>, ok: string, tipo: 'obs' | 'cerrar' | 'reabrir') => {
    setOcupado(tipo);
    try {
      await accion();
      toast.success(ok);
      await onCambio();
      return true;
    } catch (e) {
      const texto = e instanceof Error ? e.message : String(e);
      if (texto.includes('version_conflict')) {
        toast.warning('Alguien cambió este resultado mientras lo veías. Ya lo recargamos: revísalo y vuelve a cerrar.');
        await onCambio();
      } else {
        toast.error(api.mensajeDeError(e));
      }
      return false;
    } finally {
      setOcupado(null);
    }
  };

  return (
    <Tabs defaultValue="pruebas">
      <TabsList className="w-full">
        <TabsTrigger value="pruebas" className="flex-1">Pruebas</TabsTrigger>
        <TabsTrigger value="informe" className="flex-1">Informe</TabsTrigger>
      </TabsList>

      <TabsContent value="pruebas" className="mt-4 space-y-4">
        <p className="text-sm text-muted-foreground">
          {[fila.categoria, fila.posicion, r.edad !== null ? `${r.edad} años` : null, fila.teamName].filter(Boolean).join(' · ')}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border p-3">
            <p className="text-xs text-muted-foreground">Técnico</p>
            <p className="text-xl font-bold tabular-nums">{pct(r.pct_tecnico)}</p>
            <NivelBadge nivel={r.calif_tecnico} />
          </div>
          <div className="rounded-xl border p-3">
            <p className="text-xs text-muted-foreground">Físico</p>
            <p className="text-xl font-bold tabular-nums">{pct(r.pct_fisico)}</p>
            <NivelBadge nivel={r.calif_fisico} />
          </div>
        </div>

        <ul className="divide-y rounded-xl border">
          {lista.map((p) => {
            const m = porClave.get(p.clave);
            const capt = valoresCapturados(p, m);
            return (
              <li key={p.clave} className="px-3 py-2">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className={m?.valor == null ? 'text-muted-foreground' : 'font-medium'}>{p.nombre}</span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="tabular-nums">{m?.valor == null ? 'Falta' : formatearValor(m.valor, p.unidad)}</span>
                    {m?.nivel && <NivelBadge nivel={m.nivel} />}
                  </span>
                </div>
                {capt && <p className="text-xs text-muted-foreground">{capt}</p>}
                {m?.derivado != null && (
                  <p className="text-xs text-muted-foreground">
                    {p.calculo === 'diferencia' ? `Tocó ${formatearValor(m.derivado, p.unidad)}` : `${formatearValor(m.derivado, p.unidad)} sobre la estatura`}
                  </p>
                )}
                {m?.observacion?.trim() && <p className="text-xs italic text-muted-foreground">«{m.observacion.trim()}»</p>}
              </li>
            );
          })}
        </ul>

        <div className="space-y-2">
          <label htmlFor="obs-general" className="text-sm font-semibold">Observación general</label>
          {borrador ? (
            <>
              <Textarea
                id="obs-general"
                value={obs}
                maxLength={1000}
                rows={4}
                onChange={(e) => setObs(e.target.value)}
                placeholder="Lo que la familia va a leer en el informe"
              />
              {/* Borrador con IA: solo se pega en el campo; se guarda cuando la persona guarda. */}
              <BorradorObservacionIA resultadoId={r.id} textoActual={obs} onUsar={setObs} disabled={!!ocupado} />
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{obs.length}/1000</span>
                <Button
                  size="sm" variant="outline" className="min-h-touch"
                  disabled={!obsCambio || !!ocupado}
                  onClick={() => conAviso(() => api.guardarObservacion(r.id, obs.trim() || null), 'Observación guardada', 'obs')}
                >
                  {ocupado === 'obs' && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}
                  Guardar observación
                </Button>
              </div>
            </>
          ) : (
            <p className="whitespace-pre-line rounded-xl bg-muted/50 p-3 text-sm">
              {r.observacion_general?.trim() || <span className="text-muted-foreground">Sin observación.</span>}
            </p>
          )}
        </div>

        <div className="space-y-2 rounded-xl border p-3">
          <p className="text-sm">
            Estado: <strong>{ETIQUETA_ESTADO[r.estado]}</strong>
            {r.estado === 'cerrado' && r.cerrado_en ? ` · ${formatearFecha(r.cerrado_en)}` : ''}
          </p>
          {borrador && (
            <>
              <p className="text-xs text-muted-foreground">
                Cerrar congela el resultado y lo deja visible para la familia. Para corregirlo después, el metodólogo o un admin lo reabre.
              </p>
              <Button
                className="min-h-touch w-full gap-2"
                disabled={!!ocupado || obsCambio || fila.conValor === 0}
                onClick={() => conAviso(() => api.cerrarResultado(r.id, r.version), `Resultado de ${fila.nombre} cerrado`, 'cerrar')}
              >
                {ocupado === 'cerrar' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Lock className="h-4 w-4" aria-hidden="true" />}
                Cerrar
              </Button>
              {obsCambio && <p className="text-xs text-muted-foreground">Guarda la observación antes de cerrar.</p>}
              {fila.conValor === 0 && <p className="text-xs text-muted-foreground">No se puede cerrar sin ninguna prueba anotada.</p>}
            </>
          )}
          {r.estado === 'cerrado' && puedeReabrir && (
            <>
              <label htmlFor="motivo" className="text-xs text-muted-foreground">Motivo para reabrir (queda en el historial)</label>
              <Textarea id="motivo" rows={2} maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
              <Button
                variant="outline" className="min-h-touch w-full gap-2"
                disabled={!!ocupado || motivo.trim().length < 3}
                onClick={async () => {
                  const ok = await conAviso(() => api.reabrirResultado(r.id, motivo.trim()), 'Resultado reabierto', 'reabrir');
                  if (ok) setMotivo('');
                }}
              >
                {ocupado === 'reabrir' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <LockOpen className="h-4 w-4" aria-hidden="true" />}
                Reabrir
              </Button>
            </>
          )}
          {r.estado === 'cerrado' && !puedeReabrir && (
            <p className="text-xs text-muted-foreground">Si hay que corregirlo, pídele al metodólogo o a un admin que lo reabra.</p>
          )}
        </div>
      </TabsContent>

      <TabsContent value="informe" className="mt-4">
        <BateriaInforme subjectType={r.subject_type} subjectId={r.subject_id} schoolId={schoolId} modo="staff" />
      </TabsContent>
    </Tabs>
  );
}
