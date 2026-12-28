/**
 * Importar el Excel de la batería (spec §9). Ruta prevista: /pruebas/:jornadaId/importar
 * (solo metodólogo y admin; el permiso real lo valida cada RPC).
 *
 * Subir → leer en el navegador → emparejar cada fila con un deportista o aspirante → prueba de
 * cruce contra el Excel → «Importar». Nada se escribe hasta confirmar todo. El archivo no se
 * guarda en ningún lado (trae datos de menores).
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle2, FileSpreadsheet, Loader2, RefreshCw, Sparkles, Upload } from 'lucide-react';
import { LeerPlanillaDialog } from '@/components/bateria/ia/LeerPlanillaDialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import {
  completarDatos, guardarLote, guardarObservacion, listarAspirantes, listarBaremos, listarEvaluados,
  listarJornadas, listarPruebas, listarResultados, mensajeDeError, obtenerBateriaActiva, obtenerJornada, registrarAspirante,
} from '@/lib/bateria/api';
import type { Aspirante, Baremo, Bateria, Evaluado, Jornada, Prueba, Resultado } from '@/lib/bateria/types';
import {
  cruce, emparejar, leerExcelBateria, PlantillaInvalidaError, validarCapturas,
  type Diferencia, type LecturaExcel, type ProblemaCelda, type Propuesta,
} from '@/lib/bateria/importarExcel';
import { pct } from '@/lib/bateria/calculo';
import {
  ejecutarImportacion, ESTADO_INICIAL, type Decision, type DepsImportacion, type EstadoImportacion,
} from './ejecutarImportacion';

interface Contexto {
  jornada: Jornada;
  bateria: Bateria;
  pruebas: Prueba[];
  baremos: Baremo[];
  evaluados: Evaluado[];
  aspirantes: Aspirante[];
  resultados: Resultado[];
  /** Convocatorias abiertas de la escuela (misma batería), cuando esta jornada no lo es: un solo
   *  Excel puede traer deportistas y aspirantes, y cada aspirante se guarda en su convocatoria. */
  convocatorias: Jornada[];
  /** id del aspirante → convocatoria donde está (solo los de las otras jornadas). */
  convocatoriaDe: Map<string, Jornada>;
}

const DEPS: DepsImportacion = {
  registrarAspirante, completarDatos, guardarLote, listarResultados, guardarObservacion, mensajeDeError,
};

const MOTIVO_OMITIDA: Record<string, string> = {
  prueba_no_aplica: 'no le toca por su posición',
  falta_posicion: 'falta la posición en el Excel',
  prueba_desconocida: 'la prueba no está en la batería',
  solo_observacion: 'solo tenía observación, sin números',
};

const claveSujeto = (e: Pick<Evaluado, 'subject_type' | 'subject_id'>) => `${e.subject_type}:${e.subject_id}`;
const etiqueta = (e: Evaluado) => `${e.nombre}${e.team_name ? ` (${e.team_name})` : ''}`;
const decisionDe = (e: Evaluado, convocatoriaDe?: Map<string, Jornada>): Decision => {
  const conv = e.subject_type === 'aspirante' ? convocatoriaDe?.get(e.subject_id) : undefined;
  return {
    tipo: 'existente', subject_type: e.subject_type, subject_id: e.subject_id, team_id: e.team_id, nombre: e.nombre,
    ...(conv ? { jornada_id: conv.id } : {}),
  };
};
const aspiranteEnConvocatoria = (a: Aspirante, conv: Jornada): Evaluado => ({
  subject_type: 'aspirante', subject_id: a.id, nombre: a.nombre, avatar_url: null,
  team_id: null, team_name: `Aspirante · ${conv.nombre}`, fecha_nacimiento: a.fecha_nacimiento,
});

function numero(v: number | null, esPct: boolean): string {
  if (v === null) return 'vacío';
  return esPct ? pct(v) : String(Math.round(v * 100) / 100).replace('.', ',');
}

export default function ImportarExcelPage() {
  const { jornadaId } = useParams<{ jornadaId: string }>();
  const navigate = useNavigate();

  const [ctx, setCtx] = useState<Contexto | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null);
  const [nombreArchivo, setNombreArchivo] = useState<string | null>(null);
  const [lectura, setLectura] = useState<LecturaExcel | null>(null);
  const [propuestas, setPropuestas] = useState<Propuesta[]>([]);
  const [decisiones, setDecisiones] = useState<Record<number, Decision | null>>({});
  const [importando, setImportando] = useState(false);
  const [progreso, setProgreso] = useState<string | null>(null);
  const [estado, setEstado] = useState<EstadoImportacion | null>(null);
  // Lectura con IA (foto o planilla propia del club): reutiliza el mismo emparejamiento y confirmación.
  const [dialogoIa, setDialogoIa] = useState(false);
  const [lecturaDeIa, setLecturaDeIa] = useState(false);

  // ------------------------------------------------------------ carga de la jornada
  const cargar = useCallback(async () => {
    if (!jornadaId) return;
    setErrorCarga(null);
    try {
      const jornada = await obtenerJornada(jornadaId);
      if (!jornada) throw new Error('La jornada no existe o no tienes acceso.');
      const bateria = await obtenerBateriaActiva(jornada.school_id);
      if (!bateria) throw new Error('La batería de pruebas no está activa en esta escuela.');
      const [pruebas, baremos, evaluados, aspirantes, resultados, convocatorias] = await Promise.all([
        listarPruebas(jornada.bateria_id), listarBaremos(jornada.bateria_id), listarEvaluados(jornada),
        listarAspirantes(jornada.id), listarResultados(jornada.id),
        jornada.tipo === 'convocatoria'
          ? Promise.resolve([] as Jornada[])
          : listarJornadas(jornada.school_id).then((js) => js.filter((j) =>
            j.id !== jornada.id && j.tipo === 'convocatoria' && j.estado === 'abierta' && j.bateria_id === jornada.bateria_id)),
      ]);
      const convocatoriaDe = new Map<string, Jornada>();
      const deOtras = await Promise.all(convocatorias.map((c) => listarAspirantes(c.id)));
      deOtras.forEach((lista, i) => {
        for (const a of lista) if (!a.convertido_a) convocatoriaDe.set(a.id, convocatorias[i]);
      });
      const otrosAspirantes = deOtras.flat().filter((a) => convocatoriaDe.has(a.id));
      // Los aspirantes de las convocatorias entran como evaluados con el nombre de su convocatoria.
      const evaluadosConAspirantes = [
        ...evaluados,
        ...otrosAspirantes.map((a) => aspiranteEnConvocatoria(a, convocatoriaDe.get(a.id)!)),
      ];
      setCtx({ jornada, bateria, pruebas, baremos, evaluados: evaluadosConAspirantes, aspirantes, resultados, convocatorias, convocatoriaDe });
    } catch (e) {
      // Los mensajes propios empiezan en mayúscula; las claves de las RPC, en minúscula.
      setErrorCarga(e instanceof Error && /^[A-ZÁÉÍÓÚ]/.test(e.message) && !/fetch/i.test(e.message) ? e.message : mensajeDeError(e));
    }
  }, [jornadaId]);

  useEffect(() => { void cargar(); }, [cargar]);

  const esConvocatoria = ctx?.jornada.tipo === 'convocatoria';

  // ------------------------------------------------------------ leer el archivo
  async function alElegirArchivo(file: File | undefined) {
    if (!file || !ctx) return;
    setErrorArchivo(null);
    setLectura(null);
    setEstado(null);
    setNombreArchivo(file.name);
    setLeyendo(true);
    try {
      aplicarLectura(await leerExcelBateria(file), false);
    } catch (e) {
      setErrorArchivo(e instanceof PlantillaInvalidaError ? e.message : 'No se pudo leer el archivo. ¿Es el Excel de la batería (.xlsx)?');
    } finally {
      setLeyendo(false);
    }
  }

  /** Empareja una lectura (del Excel o de la IA) y deja las decisiones iniciales. */
  function aplicarLectura(l: LecturaExcel, deIa: boolean) {
    if (!ctx) return;
    const props = emparejar(l, ctx.evaluados, ctx.aspirantes);
    const iniciales: Record<number, Decision | null> = {};
    for (const p of props) {
      iniciales[p.fila.fila] = p.estado === 'coincide' && p.confianza === 'exacta' ? decisionDe(p.candidatos[0], ctx.convocatoriaDe) : null;
    }
    setLecturaDeIa(deIa);
    setLectura(l);
    setPropuestas(props);
    setDecisiones(iniciales);
  }

  // ------------------------------------------------------------ derivados
  const erroresCaptura: ProblemaCelda[] = useMemo(
    () => (lectura && ctx ? [...lectura.errores, ...validarCapturas(lectura, ctx.pruebas)] : []),
    [lectura, ctx],
  );
  const diferencias: Diferencia[] = useMemo(
    () => (lectura && ctx ? cruce(lectura, ctx.pruebas, ctx.baremos, ctx.bateria) : []),
    [lectura, ctx],
  );
  const pendientes = propuestas.filter((p) => !decisiones[p.fila.fila]).length;
  const repetidos = useMemo(() => {
    const cuenta = new Map<string, string[]>();
    for (const p of propuestas) {
      const d = decisiones[p.fila.fila];
      if (d?.tipo !== 'existente') continue;
      const k = `${d.subject_type}:${d.subject_id}`;
      cuenta.set(k, [...(cuenta.get(k) ?? []), p.fila.nombre]);
    }
    return [...cuenta.values()].filter((v) => v.length > 1);
  }, [propuestas, decisiones]);
  const aImportar = propuestas.filter((p) => {
    const d = decisiones[p.fila.fila];
    return d?.tipo === 'existente' || (d?.tipo === 'crear_aspirante' && (esConvocatoria || !!d.jornada_id));
  }).length;

  const jornadaCerrada = ctx?.jornada.estado === 'cerrada';
  const puedeImportar = !!lectura && !importando && !jornadaCerrada && pendientes === 0
    && erroresCaptura.length === 0 && repetidos.length === 0 && aImportar > 0;

  // ------------------------------------------------------------ importar
  async function importar(previo: EstadoImportacion = ESTADO_INICIAL) {
    if (!ctx || !lectura) return;
    setImportando(true);
    setProgreso('Empezando…');
    try {
      const decididas: Record<number, Decision> = {};
      for (const [k, v] of Object.entries(decisiones)) if (v) decididas[Number(k)] = v;
      const e = await ejecutarImportacion(
        { jornada: ctx.jornada, pruebas: ctx.pruebas, filas: lectura.filas, decisiones: decididas, resultados: ctx.resultados },
        DEPS, previo, setProgreso,
      );
      setEstado(e);
    } finally {
      setImportando(false);
      setProgreso(null);
    }
  }

  function reiniciar() {
    setLectura(null);
    setPropuestas([]);
    setDecisiones({});
    setEstado(null);
    setNombreArchivo(null);
    setErrorArchivo(null);
    void cargar();
  }

  // ------------------------------------------------------------ render
  if (errorCarga) {
    return (
      <div className="mx-auto max-w-3xl p-4">
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>No se pudo abrir la jornada</AlertTitle>
          <AlertDescription>{errorCarga}</AlertDescription>
        </Alert>
      </div>
    );
  }
  if (!ctx) {
    return (
      <div className="flex justify-center p-10 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 pb-24">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon" onClick={() => navigate(-1)} aria-label="Volver">
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div>
          <h1 className="text-lg font-semibold">Importar Excel</h1>
          <p className="text-sm text-muted-foreground">{ctx.jornada.nombre} · temporada {ctx.jornada.temporada}</p>
        </div>
      </div>

      {jornadaCerrada && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>La jornada está cerrada</AlertTitle>
          <AlertDescription>Para importar, primero hay que reabrirla.</AlertDescription>
        </Alert>
      )}
      {ctx.bateria.id !== ctx.jornada.bateria_id && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            La jornada se abrió con otra versión de la batería. El cruce usa los cortes de la batería activa.
          </AlertDescription>
        </Alert>
      )}

      {/* 1. Subir */}
      {!estado && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <FileSpreadsheet className="h-5 w-5" /> El Excel de la evaluación
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Sube «Evaluacion_Monsters_un_trimestre.xlsx» lleno. Se lee aquí, en tu navegador, y no se guarda en
              ningún lado. Nada se escribe hasta que confirmes.
            </p>
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed p-4 text-sm hover:bg-muted/50">
              {leyendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              <span>{nombreArchivo ?? 'Elegir archivo .xlsx'}</span>
              <input
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="sr-only"
                disabled={leyendo || importando}
                onChange={(e) => { void alElegirArchivo(e.target.files?.[0]); e.target.value = ''; }}
              />
            </label>
            {errorArchivo && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription>{errorArchivo}</AlertDescription>
              </Alert>
            )}
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={leyendo || importando}
              onClick={() => setDialogoIa(true)}
            >
              <Sparkles className="mr-2 h-4 w-4" /> ¿Otra planilla o una foto de la hoja? Léela con IA
            </Button>
            <LeerPlanillaDialog
              open={dialogoIa}
              onOpenChange={setDialogoIa}
              schoolId={ctx.jornada.school_id}
              jornadaId={ctx.jornada.id}
              temporada={ctx.jornada.temporada}
              pruebas={ctx.pruebas}
              baremos={ctx.baremos}
              bateria={ctx.bateria}
              onLeida={(r) => { setErrorArchivo(null); setEstado(null); setNombreArchivo(null); aplicarLectura(r.lectura, true); setDialogoIa(false); }}
              onUsarParser={() => setDialogoIa(false)}
            />
          </CardContent>
        </Card>
      )}

      {lectura && !estado && (
        <>
          {/* Avisos de lectura */}
          {(lectura.temporada !== ctx.jornada.temporada || lectura.avisos.length > 0) && (
            <Alert>
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Para revisar</AlertTitle>
              <AlertDescription>
                <ul className="list-disc space-y-1 pl-4 text-sm">
                  {lectura.temporada !== ctx.jornada.temporada && (
                    <li>El Excel dice temporada {lectura.temporada} y la jornada es de {ctx.jornada.temporada}. La categoría la calcula la jornada.</li>
                  )}
                  {lectura.avisos.map((a, i) => <li key={i}>{a.mensaje}</li>)}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          {erroresCaptura.length > 0 && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Hay que corregir el Excel antes de importar</AlertTitle>
              <AlertDescription>
                <ul className="list-disc space-y-1 pl-4 text-sm">
                  {erroresCaptura.map((a, i) => <li key={i}>{a.mensaje}</li>)}
                </ul>
                <p className="mt-2 text-sm">Corrígelo en el Excel y vuelve a subirlo.</p>
              </AlertDescription>
            </Alert>
          )}

          {/* 2. Cruce (solo con el Excel: la lectura con IA no trae columnas calculadas que cruzar) */}
          {!lecturaDeIa && <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Prueba de cruce</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              {diferencias.length === 0 ? (
                <p className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" /> 0 diferencias con tu Excel: la app calcula lo mismo.
                </p>
              ) : (
                <div className="space-y-2">
                  <p>
                    {diferencias.length} {diferencias.length === 1 ? 'diferencia' : 'diferencias'} entre lo que calcula tu Excel y lo
                    que calcula la app. Lo que se guarda es lo de la app; revisa si alguna fórmula del Excel cambió.
                  </p>
                  <ul className="divide-y rounded-md border">
                    {diferencias.map((d, i) => {
                      const esPct = !['alcance_sobre_estatura', 'salto_estatico', 'salto_carrera', 'salto_bloqueo'].includes(d.concepto);
                      return (
                        <li key={i} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                          <span>{d.nombre} · {d.etiqueta}</span>
                          <span className="text-muted-foreground">Excel {numero(d.excel, esPct)} · app {numero(d.app, esPct)}</span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>}

          {/* 3. Emparejamiento */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">¿Quién es quién? ({propuestas.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {!esConvocatoria && ctx.convocatorias.length > 0 && (
                <p className="text-sm text-muted-foreground">
                  Puedes mezclar deportistas y aspirantes en el mismo Excel: los deportistas quedan en esta jornada y cada
                  aspirante en su convocatoria. Quien no aparezca se puede crear como aspirante en la convocatoria que elijas.
                </p>
              )}
              {!esConvocatoria && ctx.convocatorias.length === 0 && propuestas.some((p) => p.estado === 'sin_coincidencia') && (
                <p className="text-sm text-muted-foreground">
                  Esta jornada no es una convocatoria: quien no está en la escuela no se puede crear como aspirante y se omite.
                </p>
              )}
              <ul className="divide-y rounded-md border">
                {propuestas.map((p) => (
                  <FilaPropuesta
                    key={p.fila.fila}
                    propuesta={p}
                    decision={decisiones[p.fila.fila] ?? null}
                    evaluados={ctx.evaluados}
                    esConvocatoria={esConvocatoria}
                    convocatorias={ctx.convocatorias}
                    convocatoriaDe={ctx.convocatoriaDe}
                    onDecidir={(d) => setDecisiones((prev) => ({ ...prev, [p.fila.fila]: d }))}
                  />
                ))}
              </ul>
              {repetidos.length > 0 && (
                <p className="text-sm text-destructive">
                  Dos filas apuntan a la misma persona: {repetidos.map((r) => r.join(' y ')).join('; ')}. Elige una sola.
                </p>
              )}
            </CardContent>
          </Card>

          <div className="sticky bottom-0 -mx-4 border-t bg-background/95 p-4 backdrop-blur">
            <Button className="w-full" disabled={!puedeImportar} onClick={() => void importar()}>
              {importando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {importando ? progreso ?? 'Importando…' : `Importar ${aImportar} ${aImportar === 1 ? 'deportista' : 'deportistas'}`}
            </Button>
            {!importando && pendientes > 0 && (
              <p className="mt-2 text-center text-xs text-muted-foreground">
                Falta confirmar {pendientes} {pendientes === 1 ? 'fila' : 'filas'}.
              </p>
            )}
          </div>
        </>
      )}

      {/* 4. Resultado */}
      {estado && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              {estado.terminado
                ? <><CheckCircle2 className="h-5 w-5 text-emerald-600" /> Importación terminada</>
                : <><AlertTriangle className="h-5 w-5 text-amber-600" /> La importación quedó a medias</>}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>
              Se guardaron {estado.guardadas} {estado.guardadas === 1 ? 'prueba' : 'pruebas'}
              {Object.keys(estado.aspirantesCreados).length > 0 && ` y se registraron ${Object.keys(estado.aspirantesCreados).length} aspirantes`}.
            </p>
            {!estado.terminado && (
              <p>
                Lo de arriba ya quedó guardado. Lo que falló se puede volver a intentar: no se duplica nada.
              </p>
            )}
            {estado.fallas.length > 0 && (
              <div>
                <p className="font-medium">Lo que falló</p>
                <ul className="list-disc space-y-1 pl-4">
                  {estado.fallas.map((f, i) => (
                    <li key={i}>
                      {f.paso === 'lote' ? `Prueba ${ctx.pruebas.find((p) => p.clave === f.clave)?.nombre ?? f.clave}` : f.clave}: {f.detalle}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {estado.avisos.length > 0 && (
              <div>
                <p className="font-medium">Avisos</p>
                <ul className="list-disc space-y-1 pl-4">{estado.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>
              </div>
            )}
            {estado.omitidas.length > 0 && (
              <div>
                <p className="font-medium">No se importó</p>
                <ul className="list-disc space-y-1 pl-4">
                  {estado.omitidas.map((o, i) => (
                    <li key={i}>
                      {o.nombre} · {ctx.pruebas.find((p) => p.clave === o.prueba_clave)?.nombre ?? o.prueba_clave}: {MOTIVO_OMITIDA[o.motivo]}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap gap-2 pt-2">
              {!estado.terminado && (
                <Button disabled={importando} onClick={() => void importar(estado)}>
                  {importando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                  {importando ? progreso ?? 'Reintentando…' : 'Volver a intentar'}
                </Button>
              )}
              <Button variant="outline" disabled={importando} onClick={reiniciar}>Importar otro archivo</Button>
              <Button variant="ghost" disabled={importando} onClick={() => navigate(-1)}>Volver a la jornada</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ------------------------------------------------------------ una fila del emparejamiento

function FilaPropuesta({
  propuesta, decision, evaluados, esConvocatoria, convocatorias, convocatoriaDe, onDecidir,
}: {
  propuesta: Propuesta;
  decision: Decision | null;
  evaluados: Evaluado[];
  esConvocatoria: boolean;
  convocatorias: Jornada[];
  convocatoriaDe: Map<string, Jornada>;
  onDecidir: (d: Decision | null) => void;
}) {
  const { fila, estado, confianza, candidatos } = propuesta;
  const [eligiendo, setEligiendo] = useState(false);
  const elegido = decision?.tipo === 'existente'
    ? evaluados.find((e) => claveSujeto(e) === `${decision.subject_type}:${decision.subject_id}`)
      ?? candidatos.find((e) => claveSujeto(e) === `${decision.subject_type}:${decision.subject_id}`)
    : null;
  const detalle = [fila.nacimiento, fila.posicionTexto].filter(Boolean).join(' · ');

  const opciones = useMemo(() => {
    // Primero los candidatos; luego todos, para elegir a mano.
    const vistos = new Set(candidatos.map(claveSujeto));
    return [...candidatos, ...evaluados.filter((e) => !vistos.has(claveSujeto(e)))];
  }, [candidatos, evaluados]);

  let resumen: ReactNode;
  if (decision?.tipo === 'existente') {
    resumen = <span>→ {elegido ? etiqueta(elegido) : decision.nombre} <CheckCircle2 className="inline h-4 w-4 text-emerald-600" /></span>;
  } else if (decision?.tipo === 'crear_aspirante') {
    const conv = decision.jornada_id ? convocatorias.find((c) => c.id === decision.jornada_id) : null;
    resumen = <span>→ Crear aspirante{conv ? ` en ${conv.nombre}` : ''} <CheckCircle2 className="inline h-4 w-4 text-emerald-600" /></span>;
  } else if (decision?.tipo === 'omitir') {
    resumen = <span className="text-muted-foreground">No se importa</span>;
  } else if (estado === 'coincide' && confianza === 'parecida') {
    resumen = <span>¿Es {etiqueta(candidatos[0])}{candidatos[0].fecha_nacimiento ? `, nacida/o el ${candidatos[0].fecha_nacimiento}` : ''}?</span>;
  } else if (estado === 'dos_posibles') {
    resumen = <span className="text-amber-700 dark:text-amber-400">Dos posibles → elegir</span>;
  } else {
    resumen = <span className="text-amber-700 dark:text-amber-400">
      Sin coincidencia{esConvocatoria || convocatorias.length > 0 ? ' → crear aspirante' : ''}
    </span>;
  }

  return (
    <li className="space-y-2 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">{fila.nombre}</p>
          {detalle && <p className="text-xs text-muted-foreground">Fila {fila.fila} · {detalle}</p>}
        </div>
        <div className="text-right">
          {resumen}
          {!decision && <Badge variant="outline" className="ml-2">Por confirmar</Badge>}
        </div>
      </div>

      {!decision && !eligiendo && (
        <div className="flex flex-wrap gap-2">
          {estado === 'coincide' && confianza === 'parecida' && (
            <Button size="sm" onClick={() => onDecidir(decisionDe(candidatos[0], convocatoriaDe))}>Sí, es</Button>
          )}
          {estado === 'dos_posibles' && candidatos.map((c) => (
            <Button key={claveSujeto(c)} size="sm" variant="secondary" onClick={() => onDecidir(decisionDe(c, convocatoriaDe))}>
              {etiqueta(c)}{c.fecha_nacimiento ? ` · ${c.fecha_nacimiento}` : ''}
            </Button>
          ))}
          {esConvocatoria && estado !== 'coincide' && (
            <Button size="sm" variant={estado === 'sin_coincidencia' ? 'default' : 'outline'} onClick={() => onDecidir({ tipo: 'crear_aspirante' })}>
              Crear aspirante
            </Button>
          )}
          {!esConvocatoria && estado !== 'coincide' && convocatorias.map((c) => (
            <Button
              key={c.id}
              size="sm"
              variant={estado === 'sin_coincidencia' ? 'default' : 'outline'}
              onClick={() => onDecidir({ tipo: 'crear_aspirante', jornada_id: c.id })}
            >
              Crear aspirante en {c.nombre}
            </Button>
          ))}
          <Button size="sm" variant="outline" onClick={() => setEligiendo(true)}>Elegir otro</Button>
          <Button size="sm" variant="ghost" onClick={() => onDecidir({ tipo: 'omitir' })}>No importar</Button>
        </div>
      )}

      {eligiendo && (
        <select
          className="w-full rounded-md border bg-background px-2 py-2 text-sm"
          defaultValue=""
          aria-label={`Elegir a quién corresponde ${fila.nombre}`}
          onChange={(e) => {
            const sel = opciones.find((o) => claveSujeto(o) === e.target.value);
            if (sel) onDecidir(decisionDe(sel, convocatoriaDe));
            setEligiendo(false);
          }}
        >
          <option value="" disabled>Elige a quién corresponde…</option>
          {opciones.map((o) => (
            <option key={claveSujeto(o)} value={claveSujeto(o)}>
              {etiqueta(o)}{o.fecha_nacimiento ? ` · ${o.fecha_nacimiento}` : ''}
            </option>
          ))}
        </select>
      )}

      {decision && (
        <button type="button" className="text-xs text-primary underline" onClick={() => { onDecidir(null); setEligiendo(false); }}>
          Cambiar
        </button>
      )}
    </li>
  );
}
