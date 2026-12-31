/**
 * «Compartir con un ojeador» (scouting). Solo para quien decide: el acudiente (o el deportista mayor
 * de edad). Si el club no tiene el módulo encendido, no pinta nada. El enlace se muestra UNA vez.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Eye, Loader2, Send, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Pill } from '@/components/parent/v2/hijos/parts';
import {
  esNoDisponible, esVistaDesactualizada, estadoEnlace, mensajeCrear, scoutingApi, SECCIONES, textoMotivo,
  type AperturaScouting, type DiasEnlace, type EnlaceCreado, type EnlaceScouting, type EstadoScouting, type SeccionScouting, type SujetoScouting, type VistaPreviaScouting,
} from '@/lib/scouting/scoutingApi';
import { FichaScoutingVista } from './FichaScoutingVista';

const VIGENCIAS: DiasEnlace[] = [7, 30, 90];
const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' });
const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const ACCION: Record<AperturaScouting['accion'], string> = { abrio: 'abrió la ficha', pdf: 'descargó el PDF', video: 'vio un video' };

export function CompartirConOjeador({ subjectType, subjectId }: { subjectType: SujetoScouting; subjectId: string }) {
  const [abierto, setAbierto] = useState(false);
  const estado = useQuery({
    queryKey: ['scouting-estado', subjectType, subjectId],
    queryFn: () => scoutingApi.estado(subjectType, subjectId),
    staleTime: 60_000,
    retry: false,
  });
  // Cargando, error (incluye 503) o módulo apagado para la escuela: la función no existe para la familia.
  if (!estado.data || !estado.data.habilitado) return null;
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => setAbierto(true)}>
        <Send className="h-4 w-4" aria-hidden="true" /> Compartir con un ojeador
      </Button>
      {abierto && (
        <DialogoCompartir
          subjectType={subjectType} subjectId={subjectId} estado={estado.data} onClose={() => setAbierto(false)}
        />
      )}
    </>
  );
}

function DialogoCompartir({ subjectType, subjectId, estado, onClose }: {
  subjectType: SujetoScouting; subjectId: string; estado: EstadoScouting; onClose: () => void;
}) {
  const qc = useQueryClient();
  const [secciones, setSecciones] = useState<SeccionScouting[]>(['progreso', 'posicion', 'fisico', 'contacto']);
  const [dias, setDias] = useState<DiasEnlace>(30);
  const [etiqueta, setEtiqueta] = useState('');
  const [creado, setCreado] = useState<EnlaceCreado | null>(null);
  const [previa, setPrevia] = useState(false);
  const [porRevocar, setPorRevocar] = useState<EnlaceScouting | null>(null);
  const [verAperturas, setVerAperturas] = useState<EnlaceScouting | null>(null);

  const refrescar = () => qc.invalidateQueries({ queryKey: ['scouting-estado', subjectType, subjectId] });

  // La vista previa es la que el acudiente aprueba: sus huellas viajan al crear el enlace.
  const [vp, setVp] = useState<VistaPreviaScouting | null>(null);
  const [autorizo, setAutorizo] = useState(false);
  const previaM = useMutation({
    mutationFn: () => scoutingApi.vistaPrevia(subjectType, subjectId, secciones),
    onSuccess: (r) => { setVp(r); setPrevia(true); },
    onError: (e) => { setVp(null); toast.error(esNoDisponible(e) ? textoMotivo('no_habilitado') : 'No pudimos armar la vista previa.'); },
  });

  const crear = useMutation({
    mutationFn: (v: VistaPreviaScouting) => scoutingApi.crearEnlace(subjectType, subjectId, {
      secciones, dias, ...(etiqueta.trim() ? { etiqueta: etiqueta.trim() } : {}),
      acepto: true, texto_sha256: v.texto_sha256, snapshot_sha256: v.snapshot_sha256,
    }),
    onSuccess: (r) => { setCreado(r); setVp(null); setAutorizo(false); setPrevia(false); void refrescar(); },
    onError: (e) => {
      toast.error(mensajeCrear(e));
      if (esVistaDesactualizada(e)) { setVp(null); setAutorizo(false); previaM.mutate(); }
    },
  });

  const revocar = useMutation({
    mutationFn: (id: string) => scoutingApi.revocar(id),
    onSuccess: () => { toast.success('Enlace revocado. Ya no abre.'); setPorRevocar(null); void refrescar(); },
    onError: () => { toast.error('No se pudo revocar. Inténtalo de nuevo.'); setPorRevocar(null); },
  });

  // Cambiar lo que se comparte invalida la vista previa y la autorización: hay que revisar de nuevo.
  const alternar = (k: SeccionScouting, on: boolean) => {
    setSecciones((s) => (on ? [...s, k] : s.filter((x) => x !== k)));
    setVp(null); setAutorizo(false); setPrevia(false);
  };

  const copiar = async (url: string) => {
    try { await navigator.clipboard.writeText(url); toast.success('Enlace copiado.'); }
    catch { toast.error('No se pudo copiar. Selecciónalo y cópialo a mano.'); }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Compartir con un ojeador</DialogTitle>
          <DialogDescription>Tú decides qué se comparte, con quién y por cuánto tiempo.</DialogDescription>
        </DialogHeader>

        {!estado.puede ? (
          <p className="rounded-xl bg-muted p-3 text-sm" role="note">{textoMotivo(estado.motivo)}</p>
        ) : creado ? (
          <div className="space-y-3" role="status">
            <p className="text-sm font-medium">Listo. Este es el enlace; solo lo verás ahora.</p>
            <div className="flex gap-2">
              <Input readOnly value={creado.url} aria-label="Enlace para el ojeador" onFocus={(e) => e.currentTarget.select()} />
              <Button type="button" onClick={() => void copiar(creado.url)} aria-label="Copiar enlace"><Copy className="h-4 w-4" aria-hidden="true" /></Button>
            </div>
            <p className="text-xs text-muted-foreground">Vence el {fecha(creado.expira_en)}. Envíalo por WhatsApp o correo. Si lo pierdes, revócalo y crea otro.</p>
            <Button type="button" variant="outline" onClick={() => setCreado(null)}>Entendido</Button>
          </div>
        ) : (
          <div className="space-y-5">
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">Qué se comparte</legend>
              {SECCIONES.map((s) => (
                <div key={s.key} className="flex items-start gap-2">
                  <Checkbox id={`sec-${s.key}`} checked={secciones.includes(s.key)} onCheckedChange={(v) => alternar(s.key, v === true)} />
                  <Label htmlFor={`sec-${s.key}`} className="space-y-0.5 font-normal">
                    <span className="block font-medium">{s.titulo}</span>
                    <span className="block text-xs text-muted-foreground">{s.ayuda}</span>
                  </Label>
                </div>
              ))}
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">Cuánto tiempo estará abierto</legend>
              <div className="flex gap-2" role="radiogroup" aria-label="Vigencia del enlace">
                {VIGENCIAS.map((v) => (
                  <Button key={v} type="button" size="sm" variant={dias === v ? 'default' : 'outline'} role="radio" aria-checked={dias === v} onClick={() => setDias(v)}>
                    {v} días
                  </Button>
                ))}
              </div>
            </fieldset>

            <div className="space-y-1.5">
              <Label htmlFor="scouting-etiqueta">Para quién es (opcional)</Label>
              <Input id="scouting-etiqueta" value={etiqueta} maxLength={80} placeholder="Club X" onChange={(e) => setEtiqueta(e.target.value)} />
            </div>

            <div className="space-y-2">
              <Button type="button" variant="outline" size="sm" className="gap-2" disabled={secciones.length === 0 || previaM.isPending} onClick={() => previaM.mutate()}>
                {previaM.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                {vp ? 'Actualizar la vista previa' : 'Ver lo que verá el ojeador'}
              </Button>
              {!vp && <p className="text-xs text-muted-foreground">Para crear el enlace primero revisa la vista previa.</p>}
              {previa && vp && (
                <div className="rounded-xl border p-3">
                  <FichaScoutingVista snapshot={vp.snapshot} />
                </div>
              )}
            </div>

            <div className="flex gap-2 rounded-xl bg-muted/60 p-3 text-xs" role="note">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <p>
                Compartes solo lo que marcaste, como una foto de hoy: si algo cambia, no se actualiza. El contacto que se muestra es el del club, nunca el tuyo.
                Quien abra el enlace escribe su nombre y organización y acepta no redistribuirlo, pero no verificamos su identidad: es lo que él declara.
                Tú verás cuántas veces se abrió y qué nombre dejó. Puedes revocarlo en cualquier momento y deja de abrir al instante.
              </p>
            </div>

            <div className="flex items-start gap-2">
              <Checkbox id="scouting-autorizo" checked={autorizo} disabled={!vp} onCheckedChange={(v) => setAutorizo(v === true)} />
              <Label htmlFor="scouting-autorizo" className="text-sm font-normal leading-snug">
                Autorizo compartir esta información del deportista con quien reciba el enlace, tal como la vi en la vista previa.
              </Label>
            </div>

            <Button type="button" className="w-full gap-2" disabled={!vp || !autorizo || secciones.length === 0 || crear.isPending} onClick={() => vp && crear.mutate(vp)}>
              {crear.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Crear enlace
            </Button>
          </div>
        )}

        {estado.enlaces.length > 0 && (
          <section className="space-y-2 border-t pt-4" aria-label="Enlaces creados">
            <h3 className="text-sm font-semibold">Tus enlaces</h3>
            <ul className="space-y-2">
              {estado.enlaces.map((e) => {
                const st = estadoEnlace(e);
                return (
                  <li key={e.id} className="rounded-xl border p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 flex-1 truncate font-medium">{e.etiqueta || 'Sin etiqueta'}</span>
                      <Pill tone={st === 'vigente' ? 'good' : 'neutral'}>{st === 'vigente' ? 'Vigente' : st === 'vencido' ? 'Vencido' : 'Revocado'}</Pill>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Creado {fecha(e.created_at)} · vence {fecha(e.expira_en)} · {e.aperturas === 1 ? '1 apertura' : `${e.aperturas} aperturas`}
                      {e.ultima_apertura ? ` · última ${fechaHora(e.ultima_apertura)}` : ''}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {e.aperturas > 0 && <Button type="button" size="sm" variant="outline" onClick={() => setVerAperturas(verAperturas?.id === e.id ? null : e)}>Ver quién abrió</Button>}
                      {st === 'vigente' && <Button type="button" size="sm" variant="outline" onClick={() => setPorRevocar(e)}>Revocar</Button>}
                    </div>
                    {verAperturas?.id === e.id && <ListaAperturas enlaceId={e.id} />}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <AlertDialog open={!!porRevocar} onOpenChange={(o) => { if (!o) setPorRevocar(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>¿Revocar este enlace?</AlertDialogTitle>
              <AlertDialogDescription>Quien lo tenga ya no podrá abrirlo. Esto no se puede deshacer; si quieres volver a compartir, creas uno nuevo.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={() => porRevocar && revocar.mutate(porRevocar.id)}>Sí, revocar</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}

function ListaAperturas({ enlaceId }: { enlaceId: string }) {
  const q = useQuery({ queryKey: ['scouting-aperturas', enlaceId], queryFn: () => scoutingApi.aperturas(enlaceId), retry: false });
  if (q.isLoading) return <p className="mt-2 text-xs text-muted-foreground">Cargando…</p>;
  if (q.isError || !q.data) return <p className="mt-2 text-xs text-muted-foreground">No pudimos cargar el registro.</p>;
  if (q.data.aperturas.length === 0) return <p className="mt-2 text-xs text-muted-foreground">Nadie lo ha abierto todavía.</p>;
  return (
    <ul className="mt-2 space-y-1 border-t pt-2 text-xs" aria-label="Quién abrió el enlace">
      {q.data.aperturas.map((a, i) => (
        <li key={`${a.created_at}-${i}`}>
          <strong>{a.visitante_nombre || 'Sin nombre'}</strong>{a.visitante_organizacion ? ` (${a.visitante_organizacion})` : ''} {ACCION[a.accion]} · {fechaHora(a.created_at)}
        </li>
      ))}
    </ul>
  );
}
