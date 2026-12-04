/**
 * Configurar una batería desde los documentos del club (spec §9b.1).
 * Ruta prevista: /pruebas/configuracion/desde-documentos (solo admin; el permiso real lo
 * valida bateria_guardar_definicion adentro).
 *
 * Subir → «Leer con IA» →
 *   - plantilla conocida (usar_parser): se lee sin IA, desde el importador;
 *   - si no: REVISIÓN de la batería tal como quedaría, con cada valor marcado «leído del
 *     documento», «propuesto por la IA» o «dudoso», y las dudas arriba. La persona corrige
 *     y confirma: «Guardar batería» → bateria_guardar_definicion + bateria_cargar_baremo +
 *     bateria_cargar_categorias. Nada se guarda sin confirmar.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, CheckCircle2, FileSpreadsheet, HelpCircle, Loader2, RefreshCw, Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import type { GrupoPrueba, TipoCalculo } from '@/lib/bateria/types';
import {
  configurarDesdeDocumentos, conValor, ETIQUETA_GRUPO, ETIQUETA_MARCA, explicarCalculo, GUARDADO_INICIAL,
  guardarPropuesta, marcaDe, mensajeErrorGuardar, NOMBRE_CALCULO, normalizarPropuesta, normalizarRuta, rutaDeMarca,
  TIPOS_CALCULO, UNIDADES, validarPropuesta,
  type DocumentoSubido, type EstadoGuardado, type MarcaIa, type PropuestaBateria, type ResultadoIa,
} from '@/lib/bateria/ia';
import { SubirDocumentos } from './SubirDocumentos';
import { AvisoIa, CupoIa } from './AnalizarConIA';
import { useCupoIa } from './useCupoIa';

const ROLES_ADMIN = new Set(['owner', 'admin', 'super_admin', 'school_admin', 'school']);

type MarcaVista = MarcaIa | 'corregido';

const ESTILO_MARCA: Record<MarcaVista, string> = {
  leido: 'border-emerald-300 text-emerald-800 dark:border-emerald-800 dark:text-emerald-300',
  propuesto: 'border-violet-300 text-violet-800 dark:border-violet-800 dark:text-violet-300',
  dudoso: 'border-amber-400 bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  corregido: 'border-sky-300 text-sky-800 dark:border-sky-800 dark:text-sky-300',
};
const TEXTO_MARCA: Record<MarcaVista, string> = { ...ETIQUETA_MARCA, corregido: 'Corregido por ti' };

/** Propuesta sin las pruebas que la persona quitó (ni su baremo). */
function propuestaFinal(p: PropuestaBateria, excluidas: Set<string>): PropuestaBateria {
  if (!excluidas.size) return p;
  return {
    ...p,
    definicion: { ...p.definicion, pruebas: p.definicion.pruebas.filter((x) => !excluidas.has(x.clave)) },
    baremo: p.baremo.filter((b) => !excluidas.has(b.prueba_clave)),
  };
}

const aNumero = (v: string): number | null => (v.trim() === '' ? null : Number(v.replace(',', '.')));

export default function ConfigurarDesdeDocumentosPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { schoolId, currentUserRole, isGlobalAdmin } = useSchoolContext();
  const esAdmin = isGlobalAdmin || (!!currentUserRole && ROLES_ADMIN.has(currentUserRole));
  const { balance, actualizar } = useCupoIa();

  const [docs, setDocs] = useState<DocumentoSubido[]>([]);
  const [leyendo, setLeyendo] = useState(false);
  const [fallo, setFallo] = useState<Exclude<ResultadoIa<never>, { kind: 'ok' }> | null>(null);
  const [usarParser, setUsarParser] = useState<string | null>(null);
  const [propuesta, setPropuesta] = useState<PropuestaBateria | null>(null);
  const [corregidos, setCorregidos] = useState<Set<string>>(new Set());
  const [excluidas, setExcluidas] = useState<Set<string>>(new Set());
  const [revisado, setRevisado] = useState(false);
  const [activar, setActivar] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [guardado, setGuardado] = useState<EstadoGuardado>(GUARDADO_INICIAL);
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null);
  const [listo, setListo] = useState(false);

  async function leerConIa() {
    if (!schoolId || !docs.length) return;
    setLeyendo(true);
    setFallo(null);
    setUsarParser(null);
    const r = await configurarDesdeDocumentos(schoolId, docs.map((d) => d.id));
    setLeyendo(false);
    if (r.kind !== 'ok') {
      setFallo(r);
      if (r.kind === 'needs_more') actualizar(r.balance);
      return;
    }
    actualizar(r.data.balance);
    if (r.data.usar_parser || !r.data.propuesta) {
      if (r.data.usar_parser) setUsarParser(r.data.mensaje?.trim() || 'Ese archivo se lee sin IA y sin gastar tu cupo, con el importador del Excel de la jornada.');
      else setFallo({ kind: 'error', message: 'La IA no pudo armar una batería con esos documentos. Prueba con el manual completo.' });
      return;
    }
    setPropuesta(normalizarPropuesta(r.data.propuesta));
    setCorregidos(new Set());
    setExcluidas(new Set());
    setRevisado(false);
    setGuardado(GUARDADO_INICIAL);
  }

  // Las marcas van en el vocabulario del BFF (por clave de prueba): rutaDeMarca traduce.
  const cambiar = (ruta: string, valor: unknown) => {
    if (!propuesta) return;
    const rm = rutaDeMarca(propuesta, ruta);
    setPropuesta((p) => (p ? conValor(p, ruta, valor) : p));
    setCorregidos((s) => new Set(s).add(rm));
    setErrorGuardar(null);
  };
  const marca = (ruta: string): MarcaVista => {
    if (!propuesta) return 'propuesto';
    const rm = rutaDeMarca(propuesta, ruta);
    return corregidos.has(rm) ? 'corregido' : marcaDe(propuesta.marcas, rm);
  };

  const final = useMemo(() => (propuesta ? propuestaFinal(propuesta, excluidas) : null), [propuesta, excluidas]);
  const problemas = useMemo(() => (final ? validarPropuesta(final) : []), [final]);
  const dudososPendientes = useMemo(() => {
    if (!propuesta) return 0;
    return Object.entries(propuesta.marcas).filter(([ruta, m]) => {
      if (m !== 'dudoso') return false;
      const r = normalizarRuta(ruta);
      // Lo de una prueba que se quitó no hace falta revisarlo.
      const clave = /^(?:pruebas|baremo)\.([^.]+)/.exec(r)?.[1];
      if (clave && excluidas.has(clave)) return false;
      // Corregido él mismo o algún hijo suyo («baremo.0» se revisa al tocar «baremo.0.medio_min»).
      return ![...corregidos].some((c) => c === r || c.startsWith(`${r}.`));
    }).length;
  }, [propuesta, corregidos, excluidas]);

  const puedeGuardar = !!final && !!schoolId && !guardando && problemas.length === 0 && (dudososPendientes === 0 || revisado);

  async function guardar() {
    if (!final || !schoolId) return;
    setGuardando(true);
    setErrorGuardar(null);
    const r = await guardarPropuesta(schoolId, final, { activar }, guardado);
    setGuardado(r.estado);
    setGuardando(false);
    if (r.error) setErrorGuardar(mensajeErrorGuardar(r.error));
    else setListo(true);
  }

  // ------------------------------------------------------------ render

  const encabezado = (
    <div className="flex items-center gap-2">
      <Button variant="ghost" size="icon" onClick={() => navigate(-1)} aria-label="Volver">
        <ArrowLeft className="h-5 w-5" />
      </Button>
      <div>
        <h1 className="text-lg font-semibold">Nueva batería desde tus documentos</h1>
        <p className="text-sm text-muted-foreground">La IA lee tu manual, planilla o baremo y te propone la batería.</p>
      </div>
    </div>
  );

  if (!schoolId || !esAdmin) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-4">
        {encabezado}
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            {!schoolId ? 'Elige primero la escuela.' : 'Configurar la batería lo hace un administrador de la escuela.'}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (listo && final) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-4">
        {encabezado}
        <Card>
          <CardContent className="space-y-3 pt-6 text-sm">
            <p className="flex items-center gap-2 text-base font-medium">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" /> Batería guardada
            </p>
            <p>
              «{final.definicion.nombre}» quedó {activar ? 'activa: ya se puede usar en cancha' : 'en borrador: actívala cuando la revises con tu equipo'},
              con {final.definicion.pruebas.length} {final.definicion.pruebas.length === 1 ? 'prueba' : 'pruebas'}
              {final.baremo.length ? ` y ${final.baremo.length} filas de baremo` : ''}.
            </p>
            <Button onClick={() => navigate('/pruebas')}>Ir a Pruebas</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 pb-28">
      {encabezado}

      {/* 1. Subir y leer */}
      {!propuesta && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">1. Sube tus documentos</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-muted-foreground">
              Tu manual (PDF o Word), tu planilla (Excel), tu baremo o una foto de la hoja en papel. Si es una plantilla que
              ya conocemos, la leemos sin IA. Nada se guarda en la batería hasta que lo confirmes.
            </p>
            {docs.length > 0 && (
              <ul className="divide-y rounded-md border">
                {docs.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="truncate">{d.nombre}</span>
                    <Badge variant="outline">{d.tipo}</Badge>
                  </li>
                ))}
              </ul>
            )}
            {docs.length < 5 && (
              <SubirDocumentos
                schoolId={schoolId} max={5 - docs.length} disabled={leyendo}
                textoBoton="Subir" onSubidos={(nuevos) => setDocs((prev) => [...prev, ...nuevos])}
              />
            )}
            <CupoIa balance={balance} />
            {fallo && <AvisoIa resultado={fallo} balance={balance} />}
            {usarParser && (
              <Alert>
                <FileSpreadsheet className="h-4 w-4" />
                <AlertTitle>Es una plantilla que conocemos</AlertTitle>
                <AlertDescription className="space-y-2">
                  <p>{usarParser}</p>
                  <Button
                    size="sm" variant="secondary"
                    onClick={() => navigate(params.get('jornada') ? `/pruebas/${params.get('jornada')}/importar` : '/pruebas')}
                  >
                    Ir al importador
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            <Button className="min-h-touch w-full gap-2" disabled={!docs.length || leyendo} onClick={() => void leerConIa()}>
              {leyendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {leyendo ? 'Leyendo tus documentos… puede tardar un par de minutos' : 'Leer con IA'}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* 2. Revisión */}
      {propuesta && (
        <>
          <Alert>
            <Sparkles className="h-4 w-4" />
            <AlertTitle>Así quedaría tu batería</AlertTitle>
            <AlertDescription className="space-y-2 text-sm">
              <p>Revisa cada valor. Cada uno dice de dónde salió:</p>
              <div className="flex flex-wrap gap-2">
                {(['leido', 'propuesto', 'dudoso', 'corregido'] as MarcaVista[]).map((m) => <MarcaBadge key={m} marca={m} />)}
              </div>
            </AlertDescription>
          </Alert>

          {propuesta.dudas.length > 0 && (
            <Card className="border-amber-400" data-testid="bateria-ia-dudas">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <HelpCircle className="h-5 w-5 text-amber-600" /> Dudas que encontró la IA ({propuesta.dudas.length})
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="list-disc space-y-2 pl-5 text-sm">
                  {propuesta.dudas.map((d, i) => (
                    <li key={i}>
                      {d.texto}
                      {d.fuente_en_documento && <span className="block text-xs text-muted-foreground">En el documento: {d.fuente_en_documento}</span>}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {/* Datos generales */}
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">La batería</CardTitle></CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-3">
              <Valor etiqueta="Nombre" marca={marca('definicion.nombre')} className="sm:col-span-3">
                <Input value={propuesta.definicion.nombre} maxLength={120} onChange={(e) => cambiar('definicion.nombre', e.target.value)} />
              </Valor>
              <Valor etiqueta="Alto desde (%)" marca={marca('definicion.corte_alto')}>
                <Input
                  type="number" inputMode="decimal" min={0} max={100}
                  value={propuesta.definicion.corte_alto !== undefined ? Math.round(propuesta.definicion.corte_alto * 100) : 75}
                  onChange={(e) => cambiar('definicion.corte_alto', (aNumero(e.target.value) ?? 75) / 100)}
                />
              </Valor>
              <Valor etiqueta="Bajo por debajo de (%)" marca={marca('definicion.corte_bajo')}>
                <Input
                  type="number" inputMode="decimal" min={0} max={100}
                  value={propuesta.definicion.corte_bajo !== undefined ? Math.round(propuesta.definicion.corte_bajo * 100) : 50}
                  onChange={(e) => cambiar('definicion.corte_bajo', (aNumero(e.target.value) ?? 50) / 100)}
                />
              </Valor>
              <Valor etiqueta="Deporte" marca={marca('definicion.sport_key')}>
                <Input value={propuesta.definicion.sport_key} maxLength={40} onChange={(e) => cambiar('definicion.sport_key', e.target.value.trim().toLowerCase())} />
              </Valor>
            </CardContent>
          </Card>

          {/* Pruebas */}
          <h2 className="pt-2 text-base font-semibold">Pruebas ({propuesta.definicion.pruebas.length - excluidas.size})</h2>
          {propuesta.definicion.pruebas.map((p, i) => {
            const base = `definicion.pruebas[${i}]`;
            const fuera = excluidas.has(p.clave);
            const filasBaremo = propuesta.baremo.map((b, j) => ({ b, j })).filter((x) => x.b.prueba_clave === p.clave)
              .sort((x, y) => String(x.b.sexo).localeCompare(String(y.b.sexo)) || x.b.edad_min - y.b.edad_min);
            const calculoValido = TIPOS_CALCULO.includes(p.calculo as TipoCalculo);
            return (
              <Card key={p.clave} className={cn(fuera && 'opacity-50')} data-testid="bateria-ia-prueba">
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <CardTitle className="text-base">{p.nombre || p.clave}</CardTitle>
                    <label className="flex items-center gap-2 text-sm">
                      <Switch
                        checked={!fuera}
                        onCheckedChange={(v) => setExcluidas((s) => { const n = new Set(s); if (v) n.delete(p.clave); else n.add(p.clave); return n; })}
                        aria-label={`Incluir «${p.nombre}»`}
                      />
                      {fuera ? 'No se incluye' : 'Incluida'}
                    </label>
                  </div>
                </CardHeader>
                {!fuera && (
                  <CardContent className="space-y-3 text-sm">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Valor etiqueta="Nombre" marca={marca(`${base}.nombre`)}>
                        <Input value={p.nombre} maxLength={80} onChange={(e) => cambiar(`${base}.nombre`, e.target.value)} />
                      </Valor>
                      <Valor etiqueta="Tipo" marca={marca(`${base}.grupo`)}>
                        <select
                          className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={p.grupo}
                          onChange={(e) => cambiar(`${base}.grupo`, e.target.value as GrupoPrueba)}
                        >
                          {(Object.keys(ETIQUETA_GRUPO) as GrupoPrueba[]).map((g) => <option key={g} value={g}>{ETIQUETA_GRUPO[g]}</option>)}
                        </select>
                      </Valor>
                      <Valor etiqueta="Cálculo" marca={marca(`${base}.calculo`)}>
                        <select
                          className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={calculoValido ? p.calculo : 'medida'}
                          onChange={(e) => cambiar(`${base}.calculo`, e.target.value)}
                        >
                          {TIPOS_CALCULO.map((c) => <option key={c} value={c}>{NOMBRE_CALCULO[c]}</option>)}
                        </select>
                      </Valor>
                      <Valor etiqueta="Unidad" marca={marca(`${base}.unidad`)}>
                        <select
                          className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={p.unidad}
                          onChange={(e) => cambiar(`${base}.unidad`, e.target.value)}
                        >
                          {UNIDADES.map((u) => <option key={u} value={u}>{u}</option>)}
                        </select>
                      </Valor>
                      {(p.calculo === 'aciertos' || p.calculo === 'calidad_ponderada') && (
                        <Valor etiqueta="Intentos (total)" marca={marca(`${base}.total`)}>
                          <Input type="number" inputMode="numeric" min={1} value={p.total ?? ''} onChange={(e) => cambiar(`${base}.total`, aNumero(e.target.value))} />
                        </Valor>
                      )}
                      {(p.calculo === 'diferencia' || p.calculo === 'medida') && (
                        <Valor etiqueta="Se resta de (prueba)" marca={marca(`${base}.reglas.ref`)}>
                          <select
                            className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={p.reglas?.ref ?? ''}
                            onChange={(e) => cambiar(`${base}.reglas.ref`, e.target.value || undefined)}
                          >
                            <option value="">{p.calculo === 'medida' ? 'Nada (se anota tal cual)' : 'Elige la prueba…'}</option>
                            {propuesta.definicion.pruebas.filter((o) => o.clave !== p.clave).map((o) => <option key={o.clave} value={o.clave}>{o.nombre}</option>)}
                          </select>
                        </Valor>
                      )}
                      <Valor etiqueta="Quiénes la hacen (vacío = todos)" marca={marca(`${base}.aplica_a`)}>
                        <Input
                          value={(p.aplica_a ?? []).join(', ')} placeholder="Todos"
                          onChange={(e) => {
                            const lista = e.target.value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
                            cambiar(`${base}.aplica_a`, lista.length ? lista : null);
                          }}
                        />
                      </Valor>
                    </div>

                    <p className={cn('rounded-md bg-muted/60 p-2 text-xs', !calculoValido && 'bg-amber-100 dark:bg-amber-950')}>
                      {calculoValido ? explicarCalculo(p) : 'La IA propuso un cálculo que no existe en SportMaps: queda como «Prueba sin cálculo automático: se anota el número».'}
                    </p>

                    {/* Campos */}
                    <div>
                      <p className="mb-1 font-medium">Qué se anota</p>
                      <ul className="space-y-2">
                        {p.campos.map((c, k) => (
                          <li key={`${c.clave}-${k}`} className="grid grid-cols-[1fr_5rem] gap-2 sm:grid-cols-[1fr_5rem_5rem]">
                            <Valor etiqueta={`Campo ${k + 1}`} marca={marca(`${base}.campos[${k}].etiqueta`)}>
                              <Input value={c.etiqueta ?? c.clave} maxLength={60} onChange={(e) => cambiar(`${base}.campos[${k}].etiqueta`, e.target.value)} />
                            </Valor>
                            <Valor etiqueta="Máx." marca={marca(`${base}.campos[${k}].max`)}>
                              <Input type="number" inputMode="numeric" value={c.max ?? ''} onChange={(e) => cambiar(`${base}.campos[${k}].max`, aNumero(e.target.value) ?? undefined)} />
                            </Valor>
                            {p.calculo === 'calidad_ponderada' && (
                              <Valor etiqueta="Vale" marca={marca(`${base}.campos[${k}].peso`)}>
                                <Input type="number" inputMode="decimal" step="0.1" value={c.peso ?? 1} onChange={(e) => cambiar(`${base}.campos[${k}].peso`, aNumero(e.target.value) ?? 1)} />
                              </Valor>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Baremo */}
                    {p.grupo !== 'tecnica' && (
                      <div>
                        <p className="mb-1 font-medium">Baremo (rango MEDIO por edad y sexo)</p>
                        {filasBaremo.length === 0 ? (
                          <p className="text-xs text-muted-foreground">Sin baremo · se mide su progreso, jornada a jornada.</p>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full min-w-[32rem] text-xs">
                              <thead>
                                <tr className="text-left text-muted-foreground">
                                  <th className="p-1">Sexo</th><th className="p-1">Edad</th><th className="p-1">Medio desde</th>
                                  <th className="p-1">hasta</th><th className="p-1">Fuente</th>
                                </tr>
                              </thead>
                              <tbody>
                                {filasBaremo.map(({ b, j }) => {
                                  const r = `baremo[${j}]`;
                                  return (
                                    <tr key={j} className="align-top">
                                      <td className="p-1">
                                        <Celda marca={marca(`${r}.sexo`)}>
                                          <select className="h-9 rounded-md border bg-background px-1" value={String(b.sexo)} onChange={(e) => cambiar(`${r}.sexo`, e.target.value)} aria-label="Sexo">
                                            <option value="F">F</option><option value="M">M</option>
                                          </select>
                                        </Celda>
                                      </td>
                                      <td className="p-1">
                                        <div className="flex items-center gap-1">
                                          <Celda marca={marca(`${r}.edad_min`)}>
                                            <Input className="h-9 w-14" type="number" value={b.edad_min} aria-label="Edad desde" onChange={(e) => cambiar(`${r}.edad_min`, aNumero(e.target.value) ?? 0)} />
                                          </Celda>
                                          –
                                          <Celda marca={marca(`${r}.edad_max`)}>
                                            <Input className="h-9 w-14" type="number" value={b.edad_max} aria-label="Edad hasta" onChange={(e) => cambiar(`${r}.edad_max`, aNumero(e.target.value) ?? 0)} />
                                          </Celda>
                                        </div>
                                      </td>
                                      <td className="p-1">
                                        <Celda marca={marca(`${r}.medio_min`)}>
                                          <Input className="h-9 w-20" type="number" inputMode="decimal" value={b.medio_min} aria-label="Medio desde" onChange={(e) => cambiar(`${r}.medio_min`, aNumero(e.target.value) ?? 0)} />
                                        </Celda>
                                      </td>
                                      <td className="p-1">
                                        <Celda marca={marca(`${r}.medio_max`)}>
                                          <Input className="h-9 w-20" type="number" inputMode="decimal" value={b.medio_max} aria-label="Medio hasta" onChange={(e) => cambiar(`${r}.medio_max`, aNumero(e.target.value) ?? 0)} />
                                        </Celda>
                                      </td>
                                      <td className="p-1">
                                        <Celda marca={marca(`${r}.fuente`)}>
                                          <Input className="h-9" value={b.fuente} maxLength={200} aria-label="Fuente" onChange={(e) => cambiar(`${r}.fuente`, e.target.value)} />
                                        </Celda>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </CardContent>
                )}
              </Card>
            );
          })}

          {/* Categorías */}
          {propuesta.categorias.length > 0 && (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Categorías</CardTitle></CardHeader>
              <CardContent className="space-y-4 text-sm">
                {propuesta.categorias.map((c, ci) => (
                  <div key={ci}>
                    <p className="mb-1 font-medium">Temporada {c.temporada}</p>
                    <ul className="space-y-2">
                      {c.filas.map((f, fi) => {
                        const r = `categorias[${ci}].filas[${fi}]`;
                        return (
                          <li key={fi} className="grid grid-cols-[1fr_5.5rem_5.5rem] gap-2">
                            <Valor etiqueta="Categoría" marca={marca(`${r}.nombre`)}>
                              <Input value={f.nombre} maxLength={40} onChange={(e) => cambiar(`${r}.nombre`, e.target.value)} />
                            </Valor>
                            <Valor etiqueta="Nacidos desde" marca={marca(`${r}.anio_desde`)}>
                              <Input type="number" inputMode="numeric" value={f.anio_desde ?? ''} onChange={(e) => cambiar(`${r}.anio_desde`, aNumero(e.target.value))} />
                            </Valor>
                            <Valor etiqueta="hasta" marca={marca(`${r}.anio_hasta`)}>
                              <Input type="number" inputMode="numeric" value={f.anio_hasta ?? ''} onChange={(e) => cambiar(`${r}.anio_hasta`, aNumero(e.target.value))} />
                            </Valor>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {problemas.length > 0 && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Antes de guardar, corrige esto</AlertTitle>
              <AlertDescription>
                <ul className="list-disc space-y-1 pl-4 text-sm">{problemas.map((p, i) => <li key={i}>{p}</li>)}</ul>
              </AlertDescription>
            </Alert>
          )}

          <Card>
            <CardContent className="space-y-3 pt-6 text-sm">
              {dudososPendientes > 0 && (
                <label className="flex items-start gap-2">
                  <Checkbox checked={revisado} onCheckedChange={(v) => setRevisado(v === true)} className="mt-0.5" />
                  <span>
                    Revisé los {dudososPendientes} {dudososPendientes === 1 ? 'valor dudoso' : 'valores dudosos'} (resaltados en amarillo)
                    y están bien así.
                  </span>
                </label>
              )}
              <label className="flex items-start gap-2">
                <Switch checked={activar} onCheckedChange={setActivar} aria-label="Activarla ya" />
                <span>
                  Activarla ya
                  <span className="block text-xs text-muted-foreground">
                    Si la escuela ya tiene una batería activa de este deporte, esa queda archivada. Si no, se guarda en borrador.
                  </span>
                </span>
              </label>
              {errorGuardar && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertDescription>
                    {errorGuardar}
                    {guardado.bateriaId && ' La batería ya quedó creada: corrige y vuelve a guardar, no se duplica.'}
                  </AlertDescription>
                </Alert>
              )}
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={guardando || !!guardado.bateriaId} onClick={() => { setPropuesta(null); setDocs([]); }}>
                  <RefreshCw className="mr-2 h-4 w-4" /> Empezar de nuevo
                </Button>
              </div>
            </CardContent>
          </Card>

          <div className="sticky bottom-0 -mx-4 border-t bg-background/95 p-4 backdrop-blur">
            <Button className="min-h-touch w-full" disabled={!puedeGuardar} onClick={() => void guardar()} data-testid="bateria-ia-guardar">
              {guardando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
              {guardando ? 'Guardando…' : 'Guardar batería'}
            </Button>
            {!guardando && dudososPendientes > 0 && !revisado && (
              <p className="mt-2 text-center text-xs text-muted-foreground">Revisa los valores dudosos para poder guardar.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------ piezas

function MarcaBadge({ marca }: { marca: MarcaVista }) {
  return <Badge variant="outline" className={cn('text-[10px] font-normal', ESTILO_MARCA[marca])}>{TEXTO_MARCA[marca]}</Badge>;
}

/** Un valor editable con su etiqueta y su marca; el dudoso va resaltado. */
function Valor({ etiqueta, marca, className, children }: { etiqueta: string; marca: MarcaVista; className?: string; children: ReactNode }) {
  return (
    <div
      className={cn('space-y-1 rounded-md', marca === 'dudoso' && 'bg-amber-50 p-1.5 ring-2 ring-amber-400 dark:bg-amber-950/40', className)}
      data-marca={marca}
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-xs font-medium text-muted-foreground">{etiqueta}</span>
        <MarcaBadge marca={marca} />
      </div>
      {children}
    </div>
  );
}

/** Celda de tabla: sin etiqueta, la marca como color y título. */
function Celda({ marca, children }: { marca: MarcaVista; children: ReactNode }) {
  return (
    <div
      className={cn('rounded-md', marca === 'dudoso' && 'ring-2 ring-amber-400', marca === 'leido' && 'ring-1 ring-emerald-300')}
      title={TEXTO_MARCA[marca]} data-marca={marca}
    >
      {children}
    </div>
  );
}
