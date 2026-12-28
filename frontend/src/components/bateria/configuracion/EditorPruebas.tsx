/**
 * «Pruebas»: el editor de una batería. Se trabaja sobre un borrador local y se
 * guarda TODO junto con bateria_guardar_definicion (una transacción). Las pruebas
 * que se quitan se APAGAN (nunca se borran: pueden tener mediciones). Si la batería
 * ya tiene resultados y cambia el protocolo, la base sube la versión: se avisa antes.
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, Pencil, Plus, Power, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyNote } from '@/components/parent/v2/hijos/parts';
import * as cfg from '@/lib/bateria/configuracion';
import type { Bateria, GrupoPrueba, Posicion, Prueba } from '@/lib/bateria/types';
import {
  cambiaProtocolo, ETIQUETA_GRUPO, EXPLICACION_CALCULO, moverPrueba, pruebaAPayload, pruebaNueva,
} from './configuracionModel';
import { EditorPrueba } from './EditorPrueba';
import { Aviso, ListaErrores } from './partes';

function iniciales(pruebas: Prueba[]): cfg.PruebaPayload[] {
  return pruebas.filter((p) => p.activo).sort((a, b) => a.orden - b.orden).map(pruebaAPayload);
}

export function EditorPruebas({ schoolId, bateria, pruebas, posiciones, conResultados, soloLectura, onGuardado }: {
  schoolId: string; bateria: Bateria; pruebas: Prueba[]; posiciones: Posicion[]; conResultados: boolean;
  soloLectura: boolean; onGuardado: () => void;
}) {
  const [nombre, setNombre] = useState(bateria.nombre);
  const [lista, setLista] = useState<cfg.PruebaPayload[]>(() => iniciales(pruebas));
  const [editando, setEditando] = useState<number | null>(null);
  const [errores, setErrores] = useState<string[]>([]);
  const [confirmarVersion, setConfirmarVersion] = useState(false);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    setNombre(bateria.nombre);
    setLista(iniciales(pruebas));
    setErrores([]);
  }, [bateria, pruebas]);

  const guardadas = useMemo(() => new Set(pruebas.map((p) => p.clave)), [pruebas]);
  const apagadas = pruebas.filter((p) => !p.activo && !lista.some((l) => l.clave === p.clave));
  const sucio = nombre.trim() !== bateria.nombre || JSON.stringify(lista) !== JSON.stringify(iniciales(pruebas));
  const protocolo = useMemo(() => cambiaProtocolo(pruebas, lista), [pruebas, lista]);
  const nombrePosicion = (k: string) => posiciones.find((p) => p.position_key === k)?.nombre ?? k;

  function agregar(grupo: GrupoPrueba) {
    const nueva = { ...pruebaNueva(grupo, [...lista.map((p) => p.clave), ...pruebas.map((p) => p.clave)]), orden: lista.length + 1 };
    setLista([...lista, nueva]);
    setEditando(lista.length);
  }

  function apagar(i: number) {
    setLista(lista.filter((_, k) => k !== i).map((p, k) => ({ ...p, orden: k + 1 })));
  }

  function encender(p: Prueba) {
    setLista([...lista, { ...pruebaAPayload(p), activo: true, orden: lista.length + 1 }]);
  }

  async function guardar() {
    setConfirmarVersion(false);
    const payload: cfg.DefinicionPayload = {
      id: bateria.id, nombre: nombre.trim(), sport_key: bateria.sport_key,
      // Sin estado, la base lo pasaría a borrador: se manda el que tiene.
      estado: bateria.estado,
      pruebas: lista.map((p, k) => ({ ...p, orden: k + 1, activo: true })),
    };
    const e = cfg.validarDefinicion(payload);
    setErrores(e);
    if (e.length) return;
    setGuardando(true);
    try {
      const r = await cfg.guardarDefinicion(schoolId, payload);
      toast.success(r.version_subio ? `Guardado. La batería pasó a la versión ${r.version}.` : 'Pruebas guardadas.');
      onGuardado();
    } catch (err) {
      setErrores([cfg.mensajeDeError(err)]);
    } finally {
      setGuardando(false);
    }
  }

  const otras = editando === null ? [] : lista.filter((_, k) => k !== editando);

  return (
    <div className="space-y-4">
      {conResultados && (
        <Aviso tono="alerta" titulo="Esta batería ya tiene resultados">
          <p>Guardar cambios en las pruebas crea una versión nueva. Los resultados anteriores quedan con la versión con la que se tomaron.</p>
          <p className="text-muted-foreground">Cambiar el nombre, el orden o el instructivo no crea versión.</p>
        </Aviso>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[16rem] flex-1 space-y-1">
          <Label htmlFor="bat-nombre">Nombre de la batería</Label>
          <Input id="bat-nombre" value={nombre} maxLength={120} disabled={soloLectura} onChange={(e) => setNombre(e.target.value)} />
        </div>
        {!soloLectura && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="gap-1"><Plus className="h-4 w-4" aria-hidden="true" /> Agregar prueba</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => agregar('tecnica')}>Técnica (porcentaje)</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => agregar('fisica')}>Física (nivel por baremo)</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => agregar('medida')}>Medida (solo progreso)</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {lista.length === 0 ? (
        <EmptyNote><p>La batería no tiene pruebas encendidas. Agrega al menos una.</p></EmptyNote>
      ) : (
        <ol className="space-y-2">
          {lista.map((p, i) => (
            <li key={`${p.clave}-${i}`} className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-3">
              <span className="w-6 text-center text-sm tabular-nums text-muted-foreground">{i + 1}</span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="font-medium">
                  {p.nombre}
                  {!guardadas.has(p.clave) && <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">Nueva</span>}
                </p>
                <p className="text-sm text-muted-foreground">
                  {ETIQUETA_GRUPO[p.grupo]} · {EXPLICACION_CALCULO[p.calculo].titulo}
                  {p.total ? ` · ${p.total} intentos` : ''} · {p.campos.length} {p.campos.length === 1 ? 'dato' : 'datos'} · {p.unidad}
                  {' · '}{p.aplica_a?.length ? p.aplica_a.map(nombrePosicion).join(', ') : 'Todos'}
                </p>
              </div>
              <div className="flex items-center gap-1">
                {!soloLectura && (
                  <>
                    <Button size="icon" variant="ghost" aria-label={`Subir ${p.nombre}`} disabled={i === 0} onClick={() => setLista(moverPrueba(lista, i, -1))}>
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button size="icon" variant="ghost" aria-label={`Bajar ${p.nombre}`} disabled={i === lista.length - 1} onClick={() => setLista(moverPrueba(lista, i, 1))}>
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </>
                )}
                <Button size="sm" variant="outline" className="gap-1" onClick={() => setEditando(i)}>
                  <Pencil className="h-4 w-4" aria-hidden="true" /> {soloLectura ? 'Ver' : 'Editar'}
                </Button>
                {!soloLectura && (
                  <Button size="sm" variant="ghost" className="gap-1" onClick={() => apagar(i)} aria-label={`Apagar ${p.nombre}`}>
                    <Power className="h-4 w-4" aria-hidden="true" /> Apagar
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}

      {apagadas.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-muted-foreground">Apagadas (no se anotan; sus resultados se conservan)</p>
          <ul className="flex flex-wrap gap-2">
            {apagadas.map((p) => (
              <li key={p.id} className="flex items-center gap-2 rounded-full border px-3 py-1 text-sm">
                {p.nombre}
                {!soloLectura && (
                  <Button size="sm" variant="ghost" className="h-7 gap-1 px-2" onClick={() => encender(p)}>
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Encender
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <ListaErrores errores={errores} />

      {!soloLectura && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={!sucio || guardando} onClick={() => { setLista(iniciales(pruebas)); setNombre(bateria.nombre); setErrores([]); }}>
            Descartar cambios
          </Button>
          <Button
            disabled={!sucio || guardando}
            onClick={() => (conResultados && protocolo ? setConfirmarVersion(true) : void guardar())}
          >
            {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Guardar pruebas
          </Button>
        </div>
      )}

      <EditorPrueba
        prueba={editando === null ? null : lista[editando] ?? null}
        otras={otras}
        posiciones={posiciones}
        claveEditable={editando !== null && !!lista[editando] && !guardadas.has(lista[editando].clave)}
        soloLectura={soloLectura}
        onCerrar={() => setEditando(null)}
        onListo={(p) => {
          setLista(lista.map((x, k) => (k === editando ? p : x)));
          setEditando(null);
        }}
      />

      <AlertDialog open={confirmarVersion} onOpenChange={setConfirmarVersion}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Crear una versión nueva?</AlertDialogTitle>
            <AlertDialogDescription>
              Esta batería ya tiene resultados y cambiaste cómo se anota o se calcula una prueba (o agregaste o apagaste
              alguna). Al guardar sube a la versión {bateria.version + 1}. Lo ya anotado no cambia.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void guardar()}>Guardar y crear versión</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
