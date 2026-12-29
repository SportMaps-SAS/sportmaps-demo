/**
 * «Plantilla de evaluación» (U4) — la administración define qué se califica en cada deporte y posición:
 * atributos (máx. 8 activos), su peso en la media, el tipo y lo que significa cada nivel.
 *
 * Si la escuela no ajustó nada se usa la plantilla de SportMaps; al guardar, la escuela tiene la suya
 * (y solo se usan sus filas). «Volver a la de SportMaps» borra las de la escuela para esa posición.
 * Lo ya firmado no cambia; los borradores se ajustan a la nueva plantilla al guardarse.
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, ChevronDown, Loader2, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { EmptyNote, InlineError, SectionSkeleton } from '@/components/parent/v2/hijos/parts';
import {
  atributoNuevo, fijosDelDeporte, MAX_ATRIBUTOS, MAX_DESCRIPCION, MAX_FIJOS, MAX_GUIA, MAX_NOMBRE, mensajeErrorPlantilla,
  NIVELES, payloadAjustar, plantillaCambio, POSICION_COMUN, TEXTO_NIVEL, TEXTO_TIPO, TIPOS_ATRIBUTO, validarPlantilla,
  type AtributoEditable, type TipoAtributo,
} from '@/lib/ficha/plantilla';
import {
  ajustarPlantilla, leerComunes, leerPlantilla, listarDeportes, listarPosicionesDeporte,
} from '@/lib/ficha/plantillaApi';

export function PlantillaFicha() {
  const { schoolId } = useSchoolContext();
  const qc = useQueryClient();
  const [sport, setSport] = useState('');
  const [position, setPosition] = useState('');

  const deportes = useQuery({
    queryKey: ['ficha-plantilla', 'deportes', schoolId],
    enabled: !!schoolId,
    queryFn: () => listarDeportes(schoolId as string),
  });
  useEffect(() => {
    const l = deportes.data ?? [];
    if (l.length && !l.some((d) => d.key === sport)) setSport(l[0].key);
  }, [deportes.data, sport]);

  const posiciones = useQuery({
    queryKey: ['ficha-plantilla', 'posiciones', schoolId, sport],
    enabled: !!schoolId && !!sport,
    queryFn: () => listarPosicionesDeporte(schoolId as string, sport),
  });
  const opciones = useMemo(
    () => [
      ...(posiciones.data ?? []).map((p) => ({ key: p.position_key, texto: `${p.nombre} (${p.sigla})` })),
      { key: POSICION_COMUN, texto: 'Comunes a todo el deporte' },
    ],
    [posiciones.data],
  );
  useEffect(() => {
    if (!sport || !posiciones.data) return;
    if (!opciones.some((o) => o.key === position)) setPosition(opciones[0]?.key ?? '');
  }, [sport, posiciones.data, opciones, position]);

  if (!schoolId || deportes.isLoading) return <SectionSkeleton rows={3} label="Cargando la plantilla" />;
  if (deportes.isError) return <InlineError message="No pudimos cargar los deportes." onRetry={() => void deportes.refetch()} />;
  if (!deportes.data?.length) return <EmptyNote>Todavía no hay deportes con ficha para configurar.</EmptyNote>;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Define qué se califica en cada deporte y posición. Si no cambias nada, tu escuela usa la plantilla de SportMaps.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor="plantilla-deporte">Deporte</label>
          <Select value={sport} onValueChange={(v) => { setSport(v); setPosition(''); }}>
            <SelectTrigger id="plantilla-deporte"><SelectValue placeholder="Elige el deporte" /></SelectTrigger>
            <SelectContent>{deportes.data.map((d) => <SelectItem key={d.key} value={d.key}>{d.nombre}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor="plantilla-posicion">Posición</label>
          <Select value={position} onValueChange={setPosition} disabled={!posiciones.data}>
            <SelectTrigger id="plantilla-posicion"><SelectValue placeholder="Elige la posición" /></SelectTrigger>
            <SelectContent>{opciones.map((o) => <SelectItem key={o.key} value={o.key}>{o.texto}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      {sport && position && (
        <EditorPlantilla
          key={`${sport}:${position}`}
          schoolId={schoolId}
          sport={sport}
          position={position}
          onGuardado={() => qc.invalidateQueries({ queryKey: ['ficha-plantilla'] })}
        />
      )}
    </div>
  );
}

function EditorPlantilla({ schoolId, sport, position, onGuardado }: {
  schoolId: string; sport: string; position: string; onGuardado: () => unknown;
}) {
  const esComun = position === POSICION_COMUN;
  const plantilla = useQuery({
    queryKey: ['ficha-plantilla', 'atributos', schoolId, sport, position],
    queryFn: () => leerPlantilla(schoolId, sport, position),
    staleTime: 0,
  });
  // Los fijos del deporte ocupan lugar en cada posición: hay que contarlos al validar.
  const comunes = useQuery({
    queryKey: ['ficha-plantilla', 'atributos', schoolId, sport, POSICION_COMUN],
    enabled: !esComun,
    queryFn: () => leerComunes(schoolId, sport),
  });

  const [lista, setLista] = useState<AtributoEditable[] | null>(null);
  const [original, setOriginal] = useState<AtributoEditable[]>([]);
  const [nuevo, setNuevo] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [confirmaVolver, setConfirmaVolver] = useState(false);

  useEffect(() => {
    if (plantilla.data && lista === null) {
      setLista(plantilla.data.atributos);
      setOriginal(plantilla.data.atributos);
    }
  }, [plantilla.data, lista]);

  if (plantilla.isLoading || (lista === null && !plantilla.isError)) return <SectionSkeleton rows={3} label="Cargando los atributos" />;
  if (plantilla.isError || !plantilla.data) return <InlineError message="No pudimos cargar los atributos." onRetry={() => void plantilla.refetch()} />;

  const delClub = plantilla.data.delClub;
  const fijos = esComun ? 0 : fijosDelDeporte(comunes.data?.atributos ?? []);
  const errores = validarPlantilla(lista ?? [], { esComun, fijosDelDeporte: fijos });
  const cambio = plantillaCambio(original, lista ?? [], esComun);
  const activos = (lista ?? []).filter((a) => a.activo).length;

  const poner = (i: number, parche: Partial<AtributoEditable>) =>
    setLista((l) => (l ?? []).map((a, j) => (j === i ? { ...a, ...parche } : a)));
  const mover = (i: number, d: -1 | 1) =>
    setLista((l) => {
      const a = [...(l ?? [])];
      const j = i + d;
      if (j < 0 || j >= a.length) return a;
      [a[i], a[j]] = [a[j], a[i]];
      return a;
    });
  const quitar = (i: number) => setLista((l) => (l ?? []).filter((_, j) => j !== i));
  const agregar = () => {
    const nombre = nuevo.trim();
    if (!nombre) return;
    setLista((l) => [...(l ?? []), atributoNuevo(nombre, (l ?? []).map((a) => a.attr_key))]);
    setNuevo('');
  };

  const guardar = async (vacio = false) => {
    setGuardando(true);
    try {
      await ajustarPlantilla(schoolId, sport, position, vacio ? [] : payloadAjustar(lista ?? [], esComun));
      toast.success(vacio ? 'Volviste a la plantilla de SportMaps.' : 'Plantilla guardada.');
      await onGuardado();
      const fresca = await plantilla.refetch();
      const atributos = fresca.data?.atributos ?? [];
      setLista(atributos);
      setOriginal(atributos);
    } catch (e) {
      toast.error(mensajeErrorPlantilla(e));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-card p-3 text-sm">
        <span>
          {delClub ? 'Tu escuela usa su propia plantilla aquí.' : 'Estás usando la plantilla de SportMaps. Al guardar, tu escuela tendrá la suya.'}
        </span>
        {delClub && (
          <Button variant="outline" size="sm" onClick={() => setConfirmaVolver(true)} disabled={guardando}>
            <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden="true" /> Volver a la de SportMaps
          </Button>
        )}
      </div>

      <p className="text-xs text-muted-foreground" data-testid="cupo">
        {esComun
          ? `Fijos (se califican siempre): ${(lista ?? []).filter((a) => a.activo && a.fijo_en_todas).length} de ${MAX_FIJOS}.`
          : `Activos: ${activos} de ${MAX_ATRIBUTOS}${fijos ? ` (y ${fijos} fijos del deporte que se suman)` : ''}.`}
        {' '}El peso dice cuánto cuenta en la media; con 0 se califica pero no cuenta.
      </p>

      {(lista ?? []).length === 0 && (
        <EmptyNote>
          {esComun
            ? 'No hay atributos comunes. Agrega, por ejemplo, «Actitud y disciplina» y márcalo como fijo.'
            : 'SportMaps aún no trae atributos para esta posición. Agrega los de tu escuela para poder calificar.'}
        </EmptyNote>
      )}

      <ul className="space-y-2">
        {(lista ?? []).map((a, i) => (
          <li key={a.attr_key} className={`rounded-2xl border bg-card p-3 ${a.activo ? '' : 'opacity-70'}`} data-testid="atributo">
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[10rem] flex-1 space-y-1">
                <label className="text-xs font-medium" htmlFor={`nom-${a.attr_key}`}>Nombre</label>
                <Input id={`nom-${a.attr_key}`} value={a.nombre} maxLength={MAX_NOMBRE + 10}
                  onChange={(e) => poner(i, { nombre: e.target.value })} />
              </div>
              <div className="w-32 space-y-1">
                <label className="text-xs font-medium" htmlFor={`tipo-${a.attr_key}`}>Tipo</label>
                <Select value={a.tipo} onValueChange={(v) => poner(i, { tipo: v as TipoAtributo })}>
                  <SelectTrigger id={`tipo-${a.attr_key}`}><SelectValue /></SelectTrigger>
                  <SelectContent>{TIPOS_ATRIBUTO.map((t) => <SelectItem key={t} value={t}>{TEXTO_TIPO[t]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="w-20 space-y-1">
                <label className="text-xs font-medium" htmlFor={`peso-${a.attr_key}`}>Peso</label>
                <Input id={`peso-${a.attr_key}`} type="number" min={0} max={10} step={0.5} value={a.peso}
                  onChange={(e) => poner(i, { peso: e.target.value === '' ? 0 : Number(e.target.value) })} />
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={a.activo} onCheckedChange={(v) => poner(i, { activo: v })} aria-label={`Activo: ${a.nombre}`} />
                Activo
              </label>
              {esComun && (
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={a.fijo_en_todas} onCheckedChange={(v) => poner(i, { fijo_en_todas: v })} aria-label={`Fijo: ${a.nombre}`} />
                  Se califica en todos los periodos
                </label>
              )}
              <span className="ml-auto flex items-center gap-1">
                <Button variant="ghost" size="icon" aria-label={`Subir ${a.nombre}`} disabled={i === 0} onClick={() => mover(i, -1)}>
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button variant="ghost" size="icon" aria-label={`Bajar ${a.nombre}`} disabled={i === (lista ?? []).length - 1} onClick={() => mover(i, 1)}>
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button variant="ghost" size="icon" aria-label={`Quitar ${a.nombre}`} onClick={() => quitar(i)}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </span>
            </div>

            <Collapsible className="mt-2">
              <CollapsibleTrigger className="flex items-center gap-1 text-sm font-medium text-primary">
                <ChevronDown className="h-4 w-4" aria-hidden="true" /> Qué significa cada nivel
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-2 space-y-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium" htmlFor={`desc-${a.attr_key}`}>Descripción (opcional)</label>
                  <Textarea id={`desc-${a.attr_key}`} rows={2} maxLength={MAX_DESCRIPCION} value={a.descripcion}
                    onChange={(e) => poner(i, { descripcion: e.target.value })} />
                </div>
                {NIVELES.map((n) => (
                  <div key={n} className="space-y-1">
                    <label className="text-xs font-medium" htmlFor={`${n}-${a.attr_key}`}>{TEXTO_NIVEL[n]}</label>
                    <Input id={`${n}-${a.attr_key}`} maxLength={MAX_GUIA} value={a.guia[n]}
                      placeholder="Qué se ve en un deportista en este nivel"
                      onChange={(e) => poner(i, { guia: { ...a.guia, [n]: e.target.value } })} />
                  </div>
                ))}
              </CollapsibleContent>
            </Collapsible>
          </li>
        ))}
      </ul>

      <div className="flex gap-2">
        <Input aria-label="Nombre del atributo nuevo" placeholder="Atributo nuevo (ej. Saque)" value={nuevo} maxLength={MAX_NOMBRE}
          onChange={(e) => setNuevo(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregar(); } }} />
        <Button variant="outline" onClick={agregar} disabled={!nuevo.trim() || (lista ?? []).length >= 16}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" /> Agregar
        </Button>
      </div>

      {errores.length > 0 && (
        <ul className="list-disc space-y-0.5 rounded-xl bg-amber-50 p-3 pl-6 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200" role="alert">
          {errores.map((e) => <li key={e}>{e}</li>)}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void guardar()} disabled={!cambio || errores.length > 0 || guardando || (lista ?? []).length === 0}>
          {guardando ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-1.5 h-4 w-4" aria-hidden="true" />}
          Guardar plantilla
        </Button>
        {cambio && <span className="text-xs text-muted-foreground">Tienes cambios sin guardar.</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        Lo que ya está firmado no cambia. Las evaluaciones en borrador se ajustan a la plantilla nueva la próxima vez que se guarden
        (la nota de un atributo que quites se pierde).
      </p>

      <AlertDialog open={confirmaVolver} onOpenChange={setConfirmaVolver}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Volver a la plantilla de SportMaps?</AlertDialogTitle>
            <AlertDialogDescription>
              Se borra lo que tu escuela personalizó para esta posición y se usan los atributos de SportMaps. Lo ya firmado no cambia.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Mejor no</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirmaVolver(false); void guardar(true); }}>Sí, volver</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
