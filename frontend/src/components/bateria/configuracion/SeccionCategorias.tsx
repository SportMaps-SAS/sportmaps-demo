/**
 * «Categorías por temporada» (spec §4.5, D6): por año de nacimiento, editables por
 * temporada. Avisa los solapes ANTES de guardar (bateria_cargar_categorias los
 * rechaza igual). Reemplazo completo de la temporada elegida.
 */
import { useEffect, useMemo, useState } from 'react';
import { Copy, Loader2, Plus, Trash2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { EmptyNote, InlineError, SectionSkeleton } from '@/components/parent/v2/hijos/parts';
import * as cfg from '@/lib/bateria/configuracion';
import { correrTemporada, filasDeTemporada, nombreDeporte, numeroDe, temporadasDe, textoAnios, textoDe } from './configuracionModel';
import { CLAVE } from './useConfiguracion';
import { Aviso, ListaErrores, SoloLectura } from './partes';

const NUEVA = '__nueva__';

export function SeccionCategorias({ schoolId, sportKey, soloLectura }: {
  schoolId: string; sportKey: string; soloLectura: boolean;
}) {
  const q = useQuery({
    queryKey: [CLAVE, 'categorias', schoolId, sportKey],
    queryFn: () => cfg.listarCategorias(schoolId, sportKey),
  });
  const cats = useMemo(() => q.data ?? [], [q.data]);
  const temporadas = useMemo(() => temporadasDe(cats), [cats]);
  const anioActual = new Date().getFullYear();
  const [temporada, setTemporada] = useState<number>(anioActual + 1);
  const [nuevaTemporada, setNuevaTemporada] = useState('');
  const [filas, setFilas] = useState<cfg.FilaCategoria[]>([]);
  const [errores, setErrores] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (temporadas.length && !temporadas.includes(temporada)) setTemporada(temporadas[0]);
    // Solo al cargar: elegir la temporada más nueva que exista.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [temporadas]);
  useEffect(() => {
    setFilas(filasDeTemporada(cats, temporada));
    setErrores([]);
  }, [cats, temporada]);

  const avisos = useMemo(() => cfg.solapesCategorias(filas), [filas]);
  const anterior = temporadas.find((t) => t < temporada);
  const set = (i: number, cambios: Partial<cfg.FilaCategoria>) => setFilas(filas.map((f, k) => (k === i ? { ...f, ...cambios } : f)));

  async function guardar() {
    const e = cfg.validarCategorias(filas);
    setErrores(e);
    if (e.length) return;
    setGuardando(true);
    try {
      const n = await cfg.cargarCategorias(schoolId, sportKey, temporada, filas);
      toast.success(`Temporada ${temporada} guardada (${n} categorías).`);
      await q.refetch();
    } catch (err) {
      setErrores([cfg.mensajeDeError(err)]);
    } finally {
      setGuardando(false);
    }
  }

  if (q.isLoading) return <SectionSkeleton label="Cargando categorías" />;
  if (q.isError) return <InlineError message={cfg.mensajeDeError(q.error)} onRetry={() => void q.refetch()} />;

  return (
    <div className="max-w-4xl space-y-4">
      {soloLectura && <SoloLectura />}
      <p className="text-sm text-muted-foreground">
        Categorías de {nombreDeporte(sportKey)} por año de nacimiento. La categoría de cada deportista se calcula con la
        temporada de la jornada. Deja «desde» vacío para «o antes» (Mayores) y «hasta» vacío para «o después» (la de los más pequeños).
      </p>

      <div className="flex flex-wrap items-end gap-2">
        <div className="w-44 space-y-1">
          <Label>Temporada</Label>
          <Select
            value={temporadas.includes(temporada) ? String(temporada) : NUEVA}
            onValueChange={(v) => { if (v !== NUEVA) setTemporada(Number(v)); }}
          >
            <SelectTrigger aria-label="Temporada"><SelectValue /></SelectTrigger>
            <SelectContent>
              {temporadas.map((t) => <SelectItem key={t} value={String(t)}>{t}</SelectItem>)}
              {!temporadas.includes(temporada) && <SelectItem value={NUEVA}>{temporada} (nueva)</SelectItem>}
            </SelectContent>
          </Select>
        </div>
        {!soloLectura && (
          <>
            <div className="flex items-end gap-2">
              <div className="w-28 space-y-1">
                <Label htmlFor="cat-nueva">Otra temporada</Label>
                <Input id="cat-nueva" inputMode="numeric" placeholder={String(anioActual + 1)} value={nuevaTemporada} onChange={(e) => setNuevaTemporada(e.target.value)} />
              </div>
              <Button
                variant="outline"
                disabled={!/^\d{4}$/.test(nuevaTemporada)}
                onClick={() => { setTemporada(Number(nuevaTemporada)); setNuevaTemporada(''); }}
              >
                Ir
              </Button>
            </div>
            {anterior !== undefined && filas.length === 0 && (
              <Button variant="outline" className="gap-1" onClick={() => setFilas(correrTemporada(filasDeTemporada(cats, anterior), temporada - anterior))}>
                <Copy className="h-4 w-4" aria-hidden="true" /> Copiar de {anterior} corriendo {temporada - anterior} {temporada - anterior === 1 ? 'año' : 'años'}
              </Button>
            )}
          </>
        )}
      </div>

      {filas.length === 0 ? (
        <EmptyNote><p>La temporada {temporada} no tiene categorías.</p></EmptyNote>
      ) : soloLectura ? (
        <ul className="divide-y rounded-2xl border">
          {filas.map((f, i) => (
            <li key={i} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
              <span className="font-medium">{f.nombre}</span>
              <span className="text-muted-foreground">{textoAnios(f)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="space-y-2">
          {filas.map((f, i) => (
            <li key={i} className="grid grid-cols-2 gap-2 rounded-xl border p-2 sm:grid-cols-[1.2fr_6rem_6rem_2fr_auto]">
              <Input aria-label="Nombre" placeholder="U13" value={f.nombre} maxLength={40} onChange={(e) => set(i, { nombre: e.target.value })} />
              <Input aria-label="Nacidos desde" placeholder="Desde" inputMode="numeric" value={textoDe(f.anio_desde)} onChange={(e) => set(i, { anio_desde: numeroDe(e.target.value) })} />
              <Input aria-label="Nacidos hasta" placeholder="Hasta" inputMode="numeric" value={textoDe(f.anio_hasta)} onChange={(e) => set(i, { anio_hasta: numeroDe(e.target.value) })} />
              <Input aria-label="Fuente" placeholder="Fuente (opcional)" value={f.fuente ?? ''} maxLength={400} onChange={(e) => set(i, { fuente: e.target.value })} />
              <Button size="icon" variant="ghost" aria-label={`Quitar ${f.nombre || 'categoría'}`} onClick={() => setFilas(filas.filter((_, k) => k !== i))}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {!soloLectura && avisos.length > 0 && (
        <Aviso tono="alerta" titulo="Hay años que se cruzan">
          <ul className="list-disc pl-5">{avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>
        </Aviso>
      )}
      <ListaErrores errores={errores.filter((e) => !avisos.includes(e))} />

      {!soloLectura && (
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            variant="outline" className="gap-1" disabled={filas.length >= 30}
            onClick={() => setFilas([...filas, { nombre: '', anio_desde: null, anio_hasta: null, fuente: null }])}
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Categoría
          </Button>
          <Button disabled={guardando || avisos.length > 0} onClick={() => void guardar()}>
            {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Guardar temporada {temporada}
          </Button>
        </div>
      )}
    </div>
  );
}
