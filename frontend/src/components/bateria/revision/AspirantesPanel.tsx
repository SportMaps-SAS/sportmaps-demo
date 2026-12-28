/**
 * Aspirantes de una convocatoria (spec §4.6 y §7.2): su resultado, la DECISIÓN
 * (admitido / no admitido / lista de espera) con categoría y grupo sugeridos, y
 * «Admitir los seleccionados». Decidir y admitir es del metodólogo o del admin.
 *
 * Admitir crea al deportista SIN cuenta (o adopta el que ya existe) y le pasa
 * los resultados. La invitación a la familia y el cobro van por los flujos de
 * siempre: aquí no se crea ningún cobro.
 */
import { useEffect, useMemo, useState } from 'react';
import { Info, Loader2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import * as api from '@/lib/bateria/api';
import { pct } from '@/lib/bateria/calculo';
import type { DecisionAspirante, Jornada, Posicion } from '@/lib/bateria/types';
import { EmptyNote } from '@/components/parent/v2/hijos/parts';
import { NivelBadge } from '../informe/NivelBadge';
import { SubirListaAspirantes } from '../aspirantes/SubirListaAspirantes';
import { TraerInscritos } from '../aspirantes/TraerInscritos';
import { EnviarATodos, EnvioDeAspirante, useEnviosInforme } from '../aspirantes/EnviarInforme';
import { ETIQUETA_DECISION, admitibles, type FilaAspirante } from './revisionModel';
import type { RolBateria } from './useRevisionData';

const NINGUNO = '__ninguno__';
const DECISIONES: DecisionAspirante[] = ['pendiente', 'admitido', 'no_admitido', 'lista_espera'];

interface Borrador { decision: DecisionAspirante; categoria: string | null; teamId: string | null }

type ResultadoAdmision = { id: string; nombre: string; texto: string; ok: boolean };

export function AspirantesPanel({ lista, rol, categorias, equipos, onCambio, onVer, jornada, posiciones = [] }: {
  lista: FilaAspirante[];
  rol: RolBateria;
  categorias: string[];
  equipos: { id: string; name: string }[];
  onCambio: () => Promise<void>;
  onVer: (key: string) => void;
  /** Con la jornada (convocatoria abierta) aparecen «Traer inscritos» y «Subir lista». */
  jornada?: Jornada | null;
  posiciones?: Posicion[];
}) {
  const puede = rol === 'admin' || rol === 'metodologo';
  const [borradores, setBorradores] = useState<Record<string, Borrador>>({});
  const [guardando, setGuardando] = useState<string | null>(null);
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [admitiendo, setAdmitiendo] = useState<{ hechos: number; total: number } | null>(null);
  const [resultados, setResultados] = useState<ResultadoAdmision[]>([]);
  // Informe por WhatsApp a quien no tiene cuenta: lo envían el metodólogo o un admin.
  const envios = useEnviosInforme(jornada?.id ?? lista[0]?.aspirante.jornada_id, puede);

  const candidatos = useMemo(() => admitibles(lista), [lista]);
  // La selección solo guarda a quien todavía se puede admitir.
  useEffect(() => {
    setSeleccion((s) => new Set([...s].filter((id) => candidatos.some((c) => c.aspirante.id === id))));
  }, [candidatos]);

  const opcionesCategoria = useMemo(() => {
    const set = new Set(categorias);
    for (const x of lista) {
      if (x.fila?.categoria) set.add(x.fila.categoria);
      if (x.aspirante.categoria_asignada) set.add(x.aspirante.categoria_asignada);
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  }, [categorias, lista]);

  // Traer del bot y subir la lista: lo puede hacer el staff que anota (gate 'captura').
  const herramientas = jornada && jornada.tipo === 'convocatoria' && jornada.estado === 'abierta'
    && (rol === 'admin' || rol === 'metodologo' || rol === 'coach') ? (
      <div className="flex flex-col gap-3 rounded-xl border p-3">
        <TraerInscritos jornada={jornada} onListo={onCambio} />
        <SubirListaAspirantes jornada={jornada} posiciones={posiciones} onListo={onCambio} />
      </div>
    ) : null;

  if (!lista.length) {
    return (
      <div className="space-y-4">
        {herramientas}
        <EmptyNote>
          <p className="font-medium text-foreground">Esta convocatoria todavía no tiene aspirantes.</p>
          <p className="mt-1">Tráelos de la convocatoria del bot, sube la lista en Excel o regístralos desde la cancha.</p>
        </EmptyNote>
      </div>
    );
  }

  const valor = (x: FilaAspirante): Borrador => borradores[x.aspirante.id] ?? {
    decision: x.aspirante.decision,
    categoria: x.aspirante.categoria_asignada ?? x.fila?.categoria ?? null,
    teamId: x.aspirante.team_sugerido_id,
  };
  const cambiar = (id: string, cambio: Partial<Borrador>, base: Borrador) =>
    setBorradores((b) => ({ ...b, [id]: { ...base, ...cambio } }));
  const sucio = (x: FilaAspirante) => {
    const v = borradores[x.aspirante.id];
    if (!v) return false;
    return v.decision !== x.aspirante.decision
      || (v.categoria ?? null) !== (x.aspirante.categoria_asignada ?? null)
      || (v.teamId ?? null) !== (x.aspirante.team_sugerido_id ?? null);
  };

  const guardar = async (x: FilaAspirante) => {
    const v = valor(x);
    setGuardando(x.aspirante.id);
    try {
      await api.decidirAspirante(x.aspirante.id, v.decision, v.categoria, v.teamId);
      toast.success(`Decisión de ${x.aspirante.nombre}: ${ETIQUETA_DECISION[v.decision]}`);
      await onCambio();
      setBorradores((b) => { const n = { ...b }; delete n[x.aspirante.id]; return n; });
    } catch (e) {
      toast.error(api.mensajeDeError(e));
    } finally {
      setGuardando(null);
    }
  };

  const admitir = async () => {
    const elegidos = candidatos.filter((c) => seleccion.has(c.aspirante.id));
    if (!elegidos.length) return;
    setResultados([]);
    setAdmitiendo({ hechos: 0, total: elegidos.length });
    const salida: ResultadoAdmision[] = [];
    for (const [i, c] of elegidos.entries()) {
      try {
        const r = await api.admitirAspirante(c.aspirante.id);
        salida.push({
          id: c.aspirante.id, nombre: c.aspirante.nombre, ok: true,
          texto: r.ya_estaba ? 'Ya estaba' : r.nuevo === false ? 'Ya existía en el club: se usó ese deportista' : 'Creado',
        });
      } catch (e) {
        salida.push({ id: c.aspirante.id, nombre: c.aspirante.nombre, ok: false, texto: api.mensajeDeError(e) });
      }
      setAdmitiendo({ hechos: i + 1, total: elegidos.length });
    }
    setResultados(salida);
    setAdmitiendo(null);
    setSeleccion(new Set());
    await onCambio();
    const fallos = salida.filter((s) => !s.ok).length;
    if (fallos) toast.warning(`${salida.length - fallos} admitidos, ${fallos} con problema.`);
    else toast.success(`${salida.length} admitidos.`);
  };

  return (
    <div className="space-y-4">
      {herramientas}
      <div className="flex gap-2 rounded-xl border bg-muted/40 p-3 text-sm">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          <strong>Admitir</strong> crea al deportista en el club <strong>sin cuenta</strong> (o usa el que ya existe con el mismo
          documento o teléfono) y le pasa sus resultados. La <strong>invitación a la familia</strong> y el <strong>cobro</strong> de
          la inscripción van por los flujos de siempre: aquí no se cobra nada.
        </p>
      </div>

      {!puede && (
        <p className="text-sm text-muted-foreground">La decisión de los aspirantes la toman el metodólogo o un admin.</p>
      )}

      {puede && <EnviarATodos lista={lista} envios={envios} />}

      {puede && candidatos.length > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">
            {seleccion.size} de {candidatos.length} admitidos seleccionados
            <button
              type="button" className="ml-2 text-primary underline-offset-2 hover:underline"
              onClick={() => setSeleccion(new Set(candidatos.map((c) => c.aspirante.id)))}
            >
              Seleccionar todos
            </button>
          </p>
          <Button className="min-h-touch gap-2" disabled={!seleccion.size || !!admitiendo} onClick={admitir}>
            {admitiendo ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <UserPlus className="h-4 w-4" aria-hidden="true" />}
            Admitir los seleccionados
          </Button>
        </div>
      )}
      {admitiendo && (
        <div className="space-y-1" role="status">
          <Progress value={(admitiendo.hechos / admitiendo.total) * 100} />
          <p className="text-xs text-muted-foreground">Admitiendo {admitiendo.hechos} de {admitiendo.total}…</p>
        </div>
      )}
      {resultados.length > 0 && (
        <ul className="space-y-1 rounded-xl border p-3 text-sm">
          {resultados.map((r) => (
            <li key={r.id} className={r.ok ? '' : 'text-destructive'}>
              {r.nombre}: {r.texto}
            </li>
          ))}
        </ul>
      )}

      <ul className="space-y-3">
        {lista.map((x) => {
          const v = valor(x);
          const f = x.fila;
          const id = x.aspirante.id;
          const seleccionable = puede && x.admitido && !x.convertido;
          return (
            <li key={id} className="space-y-3 rounded-2xl border bg-card p-4">
              <div className="flex items-start gap-3">
                {seleccionable && (
                  <Checkbox
                    className="mt-1"
                    aria-label={`Seleccionar a ${x.aspirante.nombre}`}
                    checked={seleccion.has(id)}
                    onCheckedChange={(c) => setSeleccion((s) => {
                      const n = new Set(s);
                      if (c) n.add(id); else n.delete(id);
                      return n;
                    })}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <button type="button" className="text-left font-semibold hover:underline" onClick={() => f && onVer(f.key)} disabled={!f}>
                    {x.aspirante.nombre}
                  </button>
                  <p className="text-xs text-muted-foreground">
                    {[f?.categoria, f?.posicion ?? x.aspirante.posicion_key, x.convertido ? 'Ya es deportista del club' : null].filter(Boolean).join(' · ') || 'Sin datos todavía'}
                  </p>
                </div>
              </div>

              {f?.resultado ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <span className="flex items-center gap-1">Técnico <strong className="tabular-nums">{pct(f.pctTecnico)}</strong> <NivelBadge nivel={f.califTecnico} /></span>
                  <span className="flex items-center gap-1">Físico <strong className="tabular-nums">{pct(f.pctFisico)}</strong> <NivelBadge nivel={f.califFisico} /></span>
                  {f.faltan.length > 0 && <span className="text-xs text-muted-foreground">Faltan {f.faltan.length}</span>}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Sin pruebas anotadas.</p>
              )}

              {puede ? (
                <div className="grid gap-2 sm:grid-cols-3">
                  <Select value={v.decision} onValueChange={(d) => cambiar(id, { decision: d as DecisionAspirante }, v)} disabled={x.convertido}>
                    <SelectTrigger className="min-h-touch" aria-label="Decisión"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {DECISIONES.map((d) => <SelectItem key={d} value={d}>{ETIQUETA_DECISION[d]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Select value={v.categoria ?? NINGUNO} onValueChange={(c) => cambiar(id, { categoria: c === NINGUNO ? null : c }, v)}>
                    <SelectTrigger className="min-h-touch" aria-label="Categoría sugerida"><SelectValue placeholder="Categoría" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NINGUNO}>Sin categoría</SelectItem>
                      {opcionesCategoria.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Select value={v.teamId ?? NINGUNO} onValueChange={(t) => cambiar(id, { teamId: t === NINGUNO ? null : t }, v)}>
                    <SelectTrigger className="min-h-touch" aria-label="Grupo sugerido"><SelectValue placeholder="Grupo" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NINGUNO}>Sin grupo</SelectItem>
                      {equipos.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {sucio(x) && (
                    <Button className="min-h-touch sm:col-span-3" disabled={guardando === id} onClick={() => guardar(x)}>
                      {guardando === id && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}
                      Guardar decisión
                    </Button>
                  )}
                </div>
              ) : (
                <p className="text-sm">
                  Decisión: <strong>{ETIQUETA_DECISION[x.aspirante.decision]}</strong>
                  {x.aspirante.categoria_asignada ? ` · ${x.aspirante.categoria_asignada}` : ''}
                </p>
              )}

              {puede && <EnvioDeAspirante x={x} envios={envios} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
