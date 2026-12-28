/**
 * «Mis baterías»: lista, crear (desde plantilla SportMaps o desde cero) y
 * activar / archivar. Todo por bateria_guardar_definicion (admin).
 */
import { useState } from 'react';
import { Archive, CheckCircle2, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { EmptyNote } from '@/components/parent/v2/hijos/parts';
import * as cfg from '@/lib/bateria/configuracion';
import { copiarPlantilla, PLANTILLAS, type PlantillaBateria } from '@/lib/bateria/plantillas';
import type { Bateria } from '@/lib/bateria/types';
import { DEPORTES, ETIQUETA_ESTADO_BATERIA, nombreDeporte, payloadDesdeBateria, pruebaNueva } from './configuracionModel';
import { ListaErrores } from './partes';

type Origen = PlantillaBateria['id'] | 'cero';

function NuevaBateriaDialog({ schoolId, abierto, onCerrar, onCreada }: {
  schoolId: string; abierto: boolean; onCerrar: () => void; onCreada: (id: string) => void;
}) {
  const [origen, setOrigen] = useState<Origen>('voleibol_tecnico_fisico');
  const [nombre, setNombre] = useState('');
  const [deporte, setDeporte] = useState('voleibol');
  const [errores, setErrores] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);

  function elegir(o: Origen) {
    setOrigen(o);
    const p = PLANTILLAS.find((x) => x.id === o);
    if (p) setDeporte(p.payload.sport_key);
  }

  async function crear() {
    const payload: cfg.DefinicionPayload = origen === 'cero'
      ? { nombre: nombre.trim(), sport_key: deporte, estado: 'borrador', pruebas: [pruebaNueva('fisica', [])] }
      : copiarPlantilla(origen, { nombre: nombre.trim() || undefined, sport_key: deporte });
    const e = cfg.validarDefinicion(payload);
    setErrores(e);
    if (e.length) return;
    setGuardando(true);
    try {
      const r = await cfg.guardarDefinicion(schoolId, payload);
      toast.success('Batería creada como borrador. Revisa las pruebas y actívala cuando esté lista.');
      onCreada(r.id);
      setNombre('');
    } catch (err) {
      setErrores([cfg.mensajeDeError(err)]);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Dialog open={abierto} onOpenChange={(v) => { if (!v) onCerrar(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nueva batería</DialogTitle>
          <DialogDescription>Parte de una plantilla SportMaps y ajústala, o ármala desde cero.</DialogDescription>
        </DialogHeader>
        <RadioGroup value={origen} onValueChange={(v) => elegir(v as Origen)} className="gap-2">
          {[...PLANTILLAS.map((p) => ({ id: p.id as Origen, nombre: p.nombre, texto: p.descripcion })),
            { id: 'cero' as Origen, nombre: 'Desde cero', texto: 'Empiezas con una prueba física y agregas las tuyas.' }].map((o) => (
            <Label
              key={o.id}
              htmlFor={`origen-${o.id}`}
              className={cn('flex cursor-pointer items-start gap-3 rounded-xl border p-3 font-normal', origen === o.id && 'border-primary bg-primary/5')}
            >
              <RadioGroupItem id={`origen-${o.id}`} value={o.id} className="mt-1" />
              <span className="space-y-0.5">
                <span className="block font-medium">{o.nombre}</span>
                <span className="block text-sm text-muted-foreground">{o.texto}</span>
              </span>
            </Label>
          ))}
        </RadioGroup>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="nueva-nombre">Nombre</Label>
            <Input
              id="nueva-nombre"
              value={nombre}
              placeholder={PLANTILLAS.find((p) => p.id === origen)?.payload.nombre ?? 'Evaluación técnica y física'}
              onChange={(e) => setNombre(e.target.value)}
              maxLength={120}
            />
          </div>
          <div className="space-y-1">
            <Label>Deporte</Label>
            <Select value={deporte} onValueChange={setDeporte}>
              <SelectTrigger aria-label="Deporte"><SelectValue /></SelectTrigger>
              <SelectContent>
                {DEPORTES.map((d) => <SelectItem key={d.clave} value={d.clave}>{d.nombre}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        <ListaErrores errores={errores} />
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>Cancelar</Button>
          <Button onClick={() => void crear()} disabled={guardando}>
            {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Crear borrador
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SeccionBaterias({ schoolId, baterias, seleccionada, onSeleccionar, esAdmin, onCambio }: {
  schoolId: string; baterias: Bateria[]; seleccionada: string | null; onSeleccionar: (id: string) => void;
  esAdmin: boolean; onCambio: () => void;
}) {
  const [nueva, setNueva] = useState(false);
  const [confirmar, setConfirmar] = useState<{ b: Bateria; estado: Bateria['estado'] } | null>(null);
  const [trabajando, setTrabajando] = useState(false);

  async function cambiarEstado(b: Bateria, estado: Bateria['estado']) {
    setTrabajando(true);
    try {
      const pruebas = await cfg.listarTodasLasPruebas(b.id);
      await cfg.guardarDefinicion(schoolId, payloadDesdeBateria(b, pruebas, estado));
      toast.success(estado === 'activa' ? 'Batería activa: ya se pueden abrir jornadas.' : estado === 'archivada' ? 'Batería archivada.' : 'Listo.');
      onCambio();
    } catch (e) {
      toast.error(cfg.mensajeDeError(e));
    } finally {
      setTrabajando(false);
      setConfirmar(null);
    }
  }

  const otraActiva = confirmar
    ? baterias.find((x) => x.id !== confirmar.b.id && x.estado === 'activa' && x.sport_key === confirmar.b.sport_key)
    : undefined;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Solo una batería activa por deporte. Las jornadas se abren sobre la activa.</p>
        {esAdmin && (
          <Button onClick={() => setNueva(true)} className="gap-1">
            <Plus className="h-4 w-4" aria-hidden="true" /> Nueva batería
          </Button>
        )}
      </div>

      {baterias.length === 0 ? (
        <EmptyNote>
          <p className="font-medium text-foreground">Todavía no tienes baterías.</p>
          <p className="mt-1">Crea una desde una plantilla SportMaps o desde cero.</p>
        </EmptyNote>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {baterias.map((b) => (
            <li key={b.id}>
              <div
                className={cn(
                  'flex h-full flex-col gap-3 rounded-2xl border bg-card p-4',
                  seleccionada === b.id && 'border-primary ring-1 ring-primary',
                )}
              >
                <button type="button" className="space-y-1 text-left" onClick={() => onSeleccionar(b.id)}>
                  <span className="flex items-center gap-2">
                    <span className="font-semibold">{b.nombre}</span>
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-xs font-medium',
                        b.estado === 'activa' ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {ETIQUETA_ESTADO_BATERIA[b.estado]}
                    </span>
                  </span>
                  <span className="block text-sm text-muted-foreground">
                    {nombreDeporte(b.sport_key)} · versión {b.version}
                  </span>
                </button>
                <div className="mt-auto flex flex-wrap gap-2">
                  <Button size="sm" variant={seleccionada === b.id ? 'default' : 'outline'} onClick={() => onSeleccionar(b.id)}>
                    {seleccionada === b.id ? 'Editando' : 'Ver y editar'}
                  </Button>
                  {esAdmin && b.estado !== 'activa' && (
                    <Button size="sm" variant="outline" className="gap-1" disabled={trabajando} onClick={() => setConfirmar({ b, estado: 'activa' })}>
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Activar
                    </Button>
                  )}
                  {esAdmin && b.estado !== 'archivada' && (
                    <Button size="sm" variant="ghost" className="gap-1" disabled={trabajando} onClick={() => setConfirmar({ b, estado: 'archivada' })}>
                      <Archive className="h-4 w-4" aria-hidden="true" /> Archivar
                    </Button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <NuevaBateriaDialog
        schoolId={schoolId}
        abierto={nueva}
        onCerrar={() => setNueva(false)}
        onCreada={(id) => { setNueva(false); onCambio(); onSeleccionar(id); }}
      />

      <AlertDialog open={!!confirmar} onOpenChange={(v) => { if (!v) setConfirmar(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmar?.estado === 'activa' ? '¿Activar esta batería?' : '¿Archivar esta batería?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmar?.estado === 'activa'
                ? otraActiva
                  ? `«${otraActiva.nombre}» deja de estar activa y queda archivada. Sus resultados no se pierden.`
                  : 'Los entrenadores podrán anotar en las jornadas que abras sobre ella.'
                : 'No se podrán abrir jornadas nuevas con ella. Los resultados que ya tiene se conservan.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={trabajando} onClick={() => confirmar && void cambiarEstado(confirmar.b, confirmar.estado)}>
              {confirmar?.estado === 'activa' ? 'Activar' : 'Archivar'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
