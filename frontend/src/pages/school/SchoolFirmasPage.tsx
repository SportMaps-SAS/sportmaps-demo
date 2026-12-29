/**
 * /school/firmas — firma electrónica de documentos, panel de la administración.
 *
 * Dos pestañas: «Solicitudes» (pedir una firma, ver quién falta, reenviar,
 * cancelar, descargar el PDF firmado y sus evidencias) y «Plantillas» (los textos
 * que se firman; una plantilla no se edita: se crea una versión nueva).
 * `?solicitud=<id>` abre el detalle (lo usa la notificación de «firmó»/«rechazó»).
 *
 * Spec: docs/specs/documentos-y-firmas.md
 */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Archive, ArchiveRestore, CheckCircle2, Copy, Download, FileSignature, Loader2, Plus, Search, Send, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { BFFError } from '@/lib/api/bffClient';
import {
    firmasApi, fechaBogota,
    type CanalDeFirma, type DeportistaEncontrado, type DetalleDeSolicitud, type EnlaceCreado, type EstadoDeFirmante,
    type EstadoDeSolicitud, type FichaParaFirmar, type Plantilla, type QuienFirma, type RespuestaPlantillas, type SolicitudDelPanel,
} from '@/lib/api/firmas';

const ESTADO: Record<EstadoDeSolicitud, { texto: string; clase: string }> = {
    pending: { texto: 'Enviada', clase: 'bg-amber-100 text-amber-900' },
    viewed: { texto: 'En proceso', clase: 'bg-blue-100 text-blue-900' },
    signed: { texto: 'Firmada', clase: 'bg-green-100 text-green-900' },
    declined: { texto: 'Rechazada', clase: 'bg-red-100 text-red-900' },
    expired: { texto: 'Vencida', clase: 'bg-gray-200 text-gray-800' },
    cancelled: { texto: 'Cancelada', clase: 'bg-gray-200 text-gray-800' },
};
const ESTADO_FIRMANTE: Record<EstadoDeFirmante, string> = {
    pending: 'Sin abrir', viewed: 'Lo abrió', verified: 'Verificó su identidad', signed: 'Firmó', declined: 'No firmó', revoked: 'Enlace bloqueado',
};
const QUIEN: Record<QuienFirma, string> = { guardian: 'El acudiente', athlete: 'El deportista', both: 'Acudiente y deportista' };
const ABIERTA = (e: EstadoDeSolicitud) => e === 'pending' || e === 'viewed';

const Etiqueta = ({ estado }: { estado: EstadoDeSolicitud }) => (
    <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${ESTADO[estado].clase}`}>{ESTADO[estado].texto}</span>
);

const mensajeDe = (e: unknown): string => (e instanceof BFFError && e.status < 500 && e.message ? e.message : 'Algo falló. Inténtalo de nuevo.');

export default function SchoolFirmasPage() {
    const { schoolId } = useSchoolContext();
    const { toast } = useToast();
    const [params, setParams] = useSearchParams();
    const [solicitudes, setSolicitudes] = useState<SolicitudDelPanel[] | null>(null);
    const [config, setConfig] = useState<RespuestaPlantillas | null>(null);
    const [nuevaPlantilla, setNuevaPlantilla] = useState(false);
    const [nuevaSolicitud, setNuevaSolicitud] = useState(false);
    const [enlaces, setEnlaces] = useState<EnlaceCreado[] | null>(null);
    const abierta = params.get('solicitud');

    const cargar = useCallback(async () => {
        if (!schoolId) return;
        try {
            const [s, p] = await Promise.all([firmasApi.solicitudes(schoolId), firmasApi.plantillas(schoolId)]);
            setSolicitudes(s.solicitudes);
            setConfig(p);
        } catch (e) {
            setSolicitudes([]);
            toast({ title: 'No pudimos cargar las firmas', description: mensajeDe(e), variant: 'destructive' });
        }
    }, [schoolId, toast]);

    useEffect(() => { cargar(); }, [cargar]);

    const abrir = (id: string | null) => {
        const p = new URLSearchParams(params);
        if (id) p.set('solicitud', id); else p.delete('solicitud');
        setParams(p, { replace: true });
    };

    const archivar = async (t: Plantilla) => {
        if (!schoolId) return;
        try {
            await firmasApi.archivarPlantilla(schoolId, t.id, t.status === 'active');
            await cargar();
        } catch (e) { toast({ title: 'No se pudo', description: mensajeDe(e), variant: 'destructive' }); }
    };

    const activas = (config?.plantillas ?? []).filter((t) => t.status === 'active');

    return (
        <div className="mx-auto max-w-5xl space-y-4 p-4 md:p-6">
            <header className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h1 className="flex items-center gap-2 text-2xl font-bold"><FileSignature className="h-6 w-6" /> Firmas</h1>
                    <p className="text-sm text-muted-foreground">Envía documentos para firmar desde el celular y guarda el PDF firmado con sus evidencias.</p>
                </div>
                <Button onClick={() => setNuevaSolicitud(true)} disabled={activas.length === 0}><Send className="mr-2 h-4 w-4" /> Pedir una firma</Button>
            </header>

            {config && !config.codigo_por_whatsapp && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    El código de verificación por WhatsApp aún no está activo. Por ahora quien firma recibe el código por correo, así que cada firmante necesita un correo.
                </p>
            )}

            <Tabs defaultValue="solicitudes">
                <TabsList>
                    <TabsTrigger value="solicitudes">Solicitudes</TabsTrigger>
                    <TabsTrigger value="plantillas">Plantillas</TabsTrigger>
                </TabsList>

                <TabsContent value="solicitudes" className="space-y-2">
                    {solicitudes === null && <Skeleton className="h-24 w-full" />}
                    {solicitudes?.length === 0 && (
                        <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">
                            {activas.length === 0 ? 'Crea primero una plantilla con el texto que quieres que firmen.' : 'Aún no has pedido ninguna firma.'}
                        </CardContent></Card>
                    )}
                    {solicitudes?.map((s) => (
                        <button key={s.id} type="button" onClick={() => abrir(s.id)} className="block w-full rounded-lg border bg-card p-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0">
                                    <p className="truncate font-medium">{s.deportista}</p>
                                    <p className="truncate text-sm text-muted-foreground">{s.titulo} · v{s.version}</p>
                                </div>
                                <Etiqueta estado={s.estado} />
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground">
                                {s.firmantes.filter((f) => !f.asistido).map((f) => `${f.nombre}: ${ESTADO_FIRMANTE[f.estado].toLowerCase()}`).join(' · ')}
                                {ABIERTA(s.estado) ? ` · vence ${fechaBogota(s.vence_en)}` : ''}
                            </p>
                        </button>
                    ))}
                </TabsContent>

                <TabsContent value="plantillas" className="space-y-2">
                    <div className="flex justify-end"><Button variant="outline" onClick={() => setNuevaPlantilla(true)}><Plus className="mr-2 h-4 w-4" /> Nueva plantilla</Button></div>
                    {config === null && <Skeleton className="h-24 w-full" />}
                    {config?.plantillas.length === 0 && <Card><CardContent className="p-6 text-center text-sm text-muted-foreground">Sin plantillas todavía.</CardContent></Card>}
                    {config?.plantillas.map((t) => (
                        <Card key={t.id}><CardContent className="flex flex-wrap items-center justify-between gap-2 p-3">
                            <div className="min-w-0">
                                <p className="truncate font-medium">{t.title} <span className="text-sm font-normal text-muted-foreground">v{t.version}</span></p>
                                <p className="text-xs text-muted-foreground">Firma: {QUIEN[t.requires_signer].toLowerCase()}{t.requires_doc_number ? ' · pide documento' : ''}{t.status === 'archived' ? ' · archivada' : ''}</p>
                            </div>
                            <Button variant="ghost" size="sm" onClick={() => archivar(t)}>
                                {t.status === 'active' ? <><Archive className="mr-1 h-4 w-4" /> Archivar</> : <><ArchiveRestore className="mr-1 h-4 w-4" /> Reactivar</>}
                            </Button>
                        </CardContent></Card>
                    ))}
                    <p className="text-xs text-muted-foreground">Una plantilla no se edita: para cambiar el texto crea otra con el mismo título y queda como versión nueva. Lo ya firmado conserva su texto.</p>
                </TabsContent>
            </Tabs>

            {schoolId && config && nuevaPlantilla && (
                <DialogoPlantilla schoolId={schoolId} config={config} onCerrar={() => setNuevaPlantilla(false)} onLista={() => { setNuevaPlantilla(false); cargar(); }} />
            )}
            {schoolId && config && nuevaSolicitud && (
                <DialogoSolicitud schoolId={schoolId} plantillas={activas} whatsapp={config.codigo_por_whatsapp} onCerrar={() => setNuevaSolicitud(false)}
                    onLista={(e) => { setNuevaSolicitud(false); setEnlaces(e); cargar(); }} />
            )}
            {enlaces && <DialogoEnlaces enlaces={enlaces} onCerrar={() => setEnlaces(null)} />}
            {schoolId && abierta && <DialogoDetalle schoolId={schoolId} id={abierta} onCerrar={() => abrir(null)} onCambio={cargar} onEnlace={(e) => setEnlaces([e])} />}
        </div>
    );
}

// ─── Nueva plantilla ─────────────────────────────────────────────────────────

function DialogoPlantilla({ schoolId, config, onCerrar, onLista }: { schoolId: string; config: RespuestaPlantillas; onCerrar: () => void; onLista: () => void }) {
    const { toast } = useToast();
    const [titulo, setTitulo] = useState('');
    const [cuerpo, setCuerpo] = useState('');
    const [declaracion, setDeclaracion] = useState('Leí el documento completo, lo entiendo y acepto su contenido.');
    const [quien, setQuien] = useState<QuienFirma>('guardian');
    const [dibujada, setDibujada] = useState(true);
    const [pideDoc, setPideDoc] = useState(false);
    const [ocupado, setOcupado] = useState(false);

    const guardar = async () => {
        setOcupado(true);
        try {
            await firmasApi.crearPlantilla(schoolId, { titulo: titulo.trim(), cuerpo, declaracion: declaracion.trim(), quien_firma: quien, firma_dibujada: dibujada, pide_documento: pideDoc });
            toast({ title: 'Plantilla guardada' });
            onLista();
        } catch (e) {
            toast({ title: 'No se guardó', description: mensajeDe(e), variant: 'destructive' });
        } finally { setOcupado(false); }
    };

    return (
        <Dialog open onOpenChange={(o) => { if (!o) onCerrar(); }}>
            <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Nueva plantilla</DialogTitle>
                    <DialogDescription>El texto que van a firmar. Si ya existe una con el mismo título, esta queda como su versión siguiente.</DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                    <div className="space-y-1.5"><Label htmlFor="pl-titulo">Título</Label><Input id="pl-titulo" value={titulo} maxLength={160} placeholder="Consentimiento informado" onChange={(e) => setTitulo(e.target.value)} /></div>
                    <div className="space-y-1.5">
                        <Label htmlFor="pl-cuerpo">Texto del documento</Label>
                        <Textarea id="pl-cuerpo" value={cuerpo} rows={12} maxLength={60000} onChange={(e) => setCuerpo(e.target.value)} />
                        <div className="flex flex-wrap gap-1.5">
                            {config.campos.map((c) => (
                                <Button key={c.campo} type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => setCuerpo((t) => `${t}${c.campo}`)}>+ {c.etiqueta}</Button>
                            ))}
                        </div>
                        <p className="text-xs text-muted-foreground">Los campos se llenan solos con los datos de cada deportista al pedir la firma.</p>
                    </div>
                    <div className="space-y-1.5"><Label htmlFor="pl-decl">Frase que acepta quien firma</Label><Textarea id="pl-decl" value={declaracion} rows={2} maxLength={2000} onChange={(e) => setDeclaracion(e.target.value)} /></div>
                    <div className="space-y-1.5">
                        <Label htmlFor="pl-quien">¿Quién firma?</Label>
                        <Select value={quien} onValueChange={(v) => setQuien(v as QuienFirma)}>
                            <SelectTrigger id="pl-quien"><SelectValue /></SelectTrigger>
                            <SelectContent>{(Object.keys(QUIEN) as QuienFirma[]).map((q) => <SelectItem key={q} value={q}>{QUIEN[q]}</SelectItem>)}</SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">Por un menor de edad siempre firma su acudiente; con «acudiente y deportista» el menor firma además en el celular del acudiente.</p>
                    </div>
                    <div className="flex items-center justify-between"><Label htmlFor="pl-dib">Pedir firma dibujada con el dedo</Label><Switch id="pl-dib" checked={dibujada} onCheckedChange={setDibujada} /></div>
                    {config.puede_pedir_documento && (
                        <div className="flex items-center justify-between"><Label htmlFor="pl-doc">Pedir número de documento de quien firma</Label><Switch id="pl-doc" checked={pideDoc} onCheckedChange={setPideDoc} /></div>
                    )}
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onCerrar} disabled={ocupado}>Cancelar</Button>
                    <Button onClick={guardar} disabled={ocupado || titulo.trim().length < 3 || cuerpo.trim().length < 20 || declaracion.trim().length < 10}>
                        {ocupado && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Guardar plantilla
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

// ─── Pedir una firma ─────────────────────────────────────────────────────────

interface Contacto { nombre: string; parentesco: string; canal: CanalDeFirma; correo: string; telefono: string }

function CamposDeContacto({ id, titulo, c, set, conNombre, whatsapp }: { id: string; titulo: string; c: Contacto; set: (c: Contacto) => void; conNombre: boolean; whatsapp: boolean }) {
    return (
        <fieldset className="space-y-2 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">{titulo}</legend>
            {conNombre && (
                <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1"><Label htmlFor={`${id}-n`}>Nombre completo</Label><Input id={`${id}-n`} value={c.nombre} maxLength={200} onChange={(e) => set({ ...c, nombre: e.target.value })} /></div>
                    <div className="space-y-1"><Label htmlFor={`${id}-p`}>Parentesco</Label><Input id={`${id}-p`} value={c.parentesco} maxLength={60} placeholder="Madre, padre, tutor…" onChange={(e) => set({ ...c, parentesco: e.target.value })} /></div>
                </div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1"><Label htmlFor={`${id}-t`}>WhatsApp</Label><Input id={`${id}-t`} value={c.telefono} inputMode="tel" maxLength={25} placeholder="3001234567" onChange={(e) => set({ ...c, telefono: e.target.value })} /></div>
                <div className="space-y-1"><Label htmlFor={`${id}-c`}>Correo</Label><Input id={`${id}-c`} type="email" value={c.correo} maxLength={254} onChange={(e) => set({ ...c, correo: e.target.value })} /></div>
            </div>
            <div className="space-y-1">
                <Label htmlFor={`${id}-canal`}>Enviar el enlace por</Label>
                <Select value={c.canal} onValueChange={(v) => set({ ...c, canal: v as CanalDeFirma })}>
                    <SelectTrigger id={`${id}-canal`}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="whatsapp">WhatsApp</SelectItem><SelectItem value="email">Correo</SelectItem></SelectContent>
                </Select>
                {!whatsapp && !c.correo.trim() && <p className="text-xs text-amber-700">Sin correo no podrá recibir el código para firmar.</p>}
            </div>
        </fieldset>
    );
}

const contactoVacio = (): Contacto => ({ nombre: '', parentesco: '', canal: 'whatsapp', correo: '', telefono: '' });

function DialogoSolicitud({ schoolId, plantillas, whatsapp, onCerrar, onLista }: { schoolId: string; plantillas: Plantilla[]; whatsapp: boolean; onCerrar: () => void; onLista: (e: EnlaceCreado[]) => void }) {
    const { toast } = useToast();
    const [plantillaId, setPlantillaId] = useState(plantillas[0]?.id ?? '');
    const [q, setQ] = useState('');
    const [encontrados, setEncontrados] = useState<DeportistaEncontrado[]>([]);
    const [elegido, setElegido] = useState<DeportistaEncontrado | null>(null);
    const [ficha, setFicha] = useState<FichaParaFirmar | null>(null);
    const [esMenor, setEsMenor] = useState(true);
    const [acudiente, setAcudiente] = useState<Contacto>(contactoVacio);
    const [deportista, setDeportista] = useState<Contacto>(contactoVacio);
    const [ocupado, setOcupado] = useState(false);
    const plantilla = plantillas.find((t) => t.id === plantillaId);

    useEffect(() => {
        if (elegido || q.trim().length < 2) { setEncontrados([]); return; }
        let vivo = true;
        const t = setTimeout(() => {
            firmasApi.buscarDeportistas(schoolId, q.trim()).then((r) => { if (vivo) setEncontrados(r.deportistas); }).catch(() => { if (vivo) setEncontrados([]); });
        }, 300);
        return () => { vivo = false; clearTimeout(t); };
    }, [q, elegido, schoolId]);

    const elegir = async (d: DeportistaEncontrado) => {
        setElegido(d); setEncontrados([]); setFicha(null);
        try {
            const f = await firmasApi.ficha(schoolId, d.tipo, d.id);
            setFicha(f);
            setEsMenor(f.es_menor ?? true);
            const canalDe = (tel: string | null, correo: string | null): CanalDeFirma => (tel ? 'whatsapp' : correo ? 'email' : 'whatsapp');
            setAcudiente({ nombre: f.acudiente.nombre ?? '', parentesco: '', canal: canalDe(f.acudiente.telefono, f.acudiente.correo), correo: f.acudiente.correo ?? '', telefono: f.acudiente.telefono ?? '' });
            setDeportista({ nombre: f.nombre, parentesco: '', canal: canalDe(f.deportista.telefono, f.deportista.correo), correo: f.deportista.correo ?? '', telefono: f.deportista.telefono ?? '' });
        } catch (e) {
            setElegido(null);
            toast({ title: 'No pudimos abrir la ficha', description: mensajeDe(e), variant: 'destructive' });
        }
    };

    // Por un menor siempre firma el acudiente; el adulto firma por sí mismo.
    const pideAcudiente = !!plantilla && esMenor;
    const pideDeportista = !!plantilla && !esMenor;
    const completo = (c: Contacto, conNombre: boolean) => (!conNombre || c.nombre.trim().length >= 3) && (c.canal === 'whatsapp' ? c.telefono.trim().length >= 7 : c.correo.includes('@'));
    const listo = !!plantilla && !!elegido && !!ficha && (!pideAcudiente || completo(acudiente, true)) && (!pideDeportista || completo(deportista, false));

    const enviar = async () => {
        if (!elegido || !plantilla) return;
        setOcupado(true);
        const limpio = (c: Contacto) => ({ nombre: c.nombre.trim() || null, parentesco: c.parentesco.trim() || null, canal: c.canal, correo: c.correo.trim() || null, telefono: c.telefono.trim() || null });
        try {
            const r = await firmasApi.crearSolicitud(schoolId, {
                template_id: plantilla.id, sujeto: { tipo: elegido.tipo, id: elegido.id }, es_menor: esMenor,
                acudiente: pideAcudiente ? limpio(acudiente) : null, deportista: pideDeportista ? limpio(deportista) : null,
            });
            onLista(r.enlaces);
        } catch (e) {
            toast({ title: 'No se pudo pedir la firma', description: mensajeDe(e), variant: 'destructive' });
        } finally { setOcupado(false); }
    };

    return (
        <Dialog open onOpenChange={(o) => { if (!o) onCerrar(); }}>
            <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Pedir una firma</DialogTitle>
                    <DialogDescription>Le llega un enlace personal para leer y firmar desde el celular. Vale por 7 días.</DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                    <div className="space-y-1.5">
                        <Label htmlFor="so-pl">Documento</Label>
                        <Select value={plantillaId} onValueChange={setPlantillaId}>
                            <SelectTrigger id="so-pl"><SelectValue placeholder="Elige una plantilla" /></SelectTrigger>
                            <SelectContent>{plantillas.map((t) => <SelectItem key={t.id} value={t.id}>{t.title} (v{t.version})</SelectItem>)}</SelectContent>
                        </Select>
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="so-q">Deportista</Label>
                        {elegido ? (
                            <div className="flex items-center justify-between rounded-md border px-3 py-2">
                                <span className="font-medium">{elegido.nombre}</span>
                                <Button variant="ghost" size="sm" onClick={() => { setElegido(null); setFicha(null); setQ(''); }}>Cambiar</Button>
                            </div>
                        ) : (
                            <>
                                <div className="relative">
                                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                                    <Input id="so-q" value={q} className="pl-8" placeholder="Busca por nombre" autoComplete="off" onChange={(e) => setQ(e.target.value)} />
                                </div>
                                {encontrados.length > 0 && (
                                    <ul className="max-h-48 overflow-y-auto rounded-md border">
                                        {encontrados.map((d) => (
                                            <li key={`${d.tipo}-${d.id}`}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => elegir(d)}>{d.nombre}</button></li>
                                        ))}
                                    </ul>
                                )}
                            </>
                        )}
                    </div>
                    {elegido && !ficha && <Skeleton className="h-20 w-full" />}
                    {ficha && plantilla && (
                        <>
                            <div className="flex items-center justify-between rounded-md border px-3 py-2">
                                <Label htmlFor="so-menor">Es menor de edad{ficha.es_menor === null ? ' (la ficha no tiene fecha de nacimiento)' : ''}</Label>
                                <Switch id="so-menor" checked={esMenor} onCheckedChange={setEsMenor} />
                            </div>
                            {pideAcudiente && <CamposDeContacto id="ac" titulo="Acudiente que firma" c={acudiente} set={setAcudiente} conNombre whatsapp={whatsapp} />}
                            {pideDeportista && <CamposDeContacto id="de" titulo={`${ficha.nombre} firma por sí mismo`} c={deportista} set={setDeportista} conNombre={false} whatsapp={whatsapp} />}
                            {esMenor && plantilla.requires_signer !== 'guardian' && (
                                <p className="text-xs text-muted-foreground">
                                    {plantilla.requires_signer === 'both'
                                        ? `${ficha.nombre} firmará también, en el celular de su acudiente y con él presente.`
                                        : 'Por ser menor de edad, firma su acudiente en su nombre.'}
                                </p>
                            )}
                        </>
                    )}
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onCerrar} disabled={ocupado}>Cancelar</Button>
                    <Button onClick={enviar} disabled={!listo || ocupado}>{ocupado ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />} Enviar para firmar</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

// ─── Enlaces recién creados ──────────────────────────────────────────────────

function DialogoEnlaces({ enlaces, onCerrar }: { enlaces: EnlaceCreado[]; onCerrar: () => void }) {
    const { toast } = useToast();
    const copiar = async (url: string) => {
        try { await navigator.clipboard.writeText(url); toast({ title: 'Enlace copiado' }); }
        catch { toast({ title: 'No se pudo copiar', description: 'Mantén presionado el enlace para copiarlo.', variant: 'destructive' }); }
    };
    return (
        <Dialog open onOpenChange={(o) => { if (!o) onCerrar(); }}>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>Enlace de firma</DialogTitle>
                    <DialogDescription>Este enlace es personal y solo se muestra ahora. Compártelo únicamente con quien debe firmar.</DialogDescription>
                </DialogHeader>
                <div className="space-y-3">
                    {enlaces.map((e) => (
                        <div key={e.firmanteId} className="space-y-1.5 rounded-md border p-3">
                            <p className="text-sm font-medium">{e.nombre}</p>
                            <p className={`text-xs ${e.enviado ? 'text-green-700' : 'text-amber-700'}`}>
                                {e.enviado ? `Enviado por ${e.canal === 'whatsapp' ? 'WhatsApp' : 'correo'}${e.destino ? ` a ${e.destino}` : ''}.` : 'No se pudo enviar automáticamente: cópialo y envíaselo tú.'}
                            </p>
                            <div className="flex gap-2">
                                <Input readOnly value={e.url} aria-label={`Enlace de ${e.nombre}`} className="font-mono text-xs" onFocus={(ev) => ev.currentTarget.select()} />
                                <Button variant="outline" size="icon" aria-label="Copiar enlace" onClick={() => copiar(e.url)}><Copy className="h-4 w-4" /></Button>
                            </div>
                        </div>
                    ))}
                </div>
                <DialogFooter><Button onClick={onCerrar}>Listo</Button></DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

// ─── Detalle y evidencias ────────────────────────────────────────────────────

function DialogoDetalle({ schoolId, id, onCerrar, onCambio, onEnlace }: { schoolId: string; id: string; onCerrar: () => void; onCambio: () => void; onEnlace: (e: EnlaceCreado) => void }) {
    const { toast } = useToast();
    const [d, setD] = useState<DetalleDeSolicitud | null>(null);
    const [fallo, setFallo] = useState<string | null>(null);
    const [ocupado, setOcupado] = useState(false);
    const [cancelando, setCancelando] = useState(false);
    const [motivo, setMotivo] = useState('');

    const cargar = useCallback(() => {
        firmasApi.detalle(schoolId, id).then(setD).catch((e) => setFallo(mensajeDe(e)));
    }, [schoolId, id]);
    useEffect(() => { setD(null); setFallo(null); cargar(); }, [cargar]);

    const reenviar = async (firmanteId: string) => {
        setOcupado(true);
        try {
            const r = await firmasApi.reenviar(schoolId, firmanteId);
            onEnlace(r.enlace);
            cargar(); onCambio();
        } catch (e) { toast({ title: 'No se pudo reenviar', description: mensajeDe(e), variant: 'destructive' }); }
        finally { setOcupado(false); }
    };

    const cancelar = async () => {
        setOcupado(true);
        try {
            await firmasApi.cancelar(schoolId, id, motivo.trim() || null);
            toast({ title: 'Solicitud cancelada' });
            setCancelando(false); cargar(); onCambio();
        } catch (e) { toast({ title: 'No se pudo cancelar', description: mensajeDe(e), variant: 'destructive' }); }
        finally { setOcupado(false); }
    };

    return (
        <Dialog open onOpenChange={(o) => { if (!o) onCerrar(); }}>
            <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{d ? d.titulo : 'Solicitud de firma'}</DialogTitle>
                    <DialogDescription>{d ? `${d.deportista} · versión ${d.version} · creada ${fechaBogota(d.creada_en)}` : 'Cargando…'}</DialogDescription>
                </DialogHeader>
                {fallo && <p role="alert" className="text-sm text-destructive">{fallo}</p>}
                {!d && !fallo && <Skeleton className="h-40 w-full" />}
                {d && (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-center gap-2">
                            <Etiqueta estado={d.estado} />
                            {ABIERTA(d.estado) && <span className="text-xs text-muted-foreground">Vence {fechaBogota(d.vence_en)}</span>}
                            {d.motivo_cancelacion && <span className="text-xs text-muted-foreground">Motivo: {d.motivo_cancelacion}</span>}
                            <span className={`ml-auto flex items-center gap-1 text-xs ${d.cadena_integra ? 'text-green-700' : 'text-destructive'}`}>
                                {d.cadena_integra ? <><ShieldCheck className="h-4 w-4" /> Registro íntegro</> : <><ShieldAlert className="h-4 w-4" /> El registro de eventos no cuadra: avísale a soporte</>}
                            </span>
                        </div>

                        <div className="flex flex-wrap gap-2">
                            {d.url_final && <Button asChild size="sm"><a href={d.url_final} target="_blank" rel="noopener noreferrer"><Download className="mr-1.5 h-4 w-4" /> PDF firmado</a></Button>}
                            {d.url_documento && <Button asChild size="sm" variant="outline"><a href={d.url_documento} target="_blank" rel="noopener noreferrer"><Download className="mr-1.5 h-4 w-4" /> Documento enviado</a></Button>}
                        </div>
                        {d.estado === 'signed' && !d.url_final && <p className="text-xs text-muted-foreground">El PDF firmado se está generando. Vuelve a abrir en un momento.</p>}

                        <section className="space-y-2">
                            <h3 className="text-sm font-semibold">Firmantes</h3>
                            {d.firmantes.map((f) => (
                                <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
                                    <div className="min-w-0 text-sm">
                                        <p className="font-medium">{f.nombre} <span className="font-normal text-muted-foreground">· {f.rol === 'guardian' ? `acudiente${f.parentesco ? ` (${f.parentesco})` : ''}` : 'deportista'}</span></p>
                                        <p className="text-xs text-muted-foreground">
                                            {f.asistido ? 'Firma en el celular de su acudiente' : [f.telefono, f.correo].filter(Boolean).join(' · ')}
                                            {f.documento ? ` · ${f.documento}` : ''}
                                        </p>
                                        <p className="flex items-center gap-1 text-xs">
                                            {f.estado === 'signed' && <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />}
                                            {ESTADO_FIRMANTE[f.estado]}{f.firmado_en ? ` el ${fechaBogota(f.firmado_en)}` : ''}
                                            {f.verificado_por ? ` · código por ${f.verificado_por === 'whatsapp' ? 'WhatsApp' : 'correo'}` : ''}
                                            {f.motivo_rechazo ? ` · «${f.motivo_rechazo}»` : ''}
                                        </p>
                                    </div>
                                    {ABIERTA(d.estado) && !f.asistido && f.estado !== 'signed' && f.estado !== 'declined' && (
                                        <Button variant="outline" size="sm" disabled={ocupado} onClick={() => reenviar(f.id)}><Send className="mr-1.5 h-4 w-4" /> Reenviar enlace</Button>
                                    )}
                                </div>
                            ))}
                        </section>

                        <section className="space-y-1.5">
                            <h3 className="text-sm font-semibold">Registro de eventos</h3>
                            <ol className="space-y-1 text-xs">
                                {d.eventos.map((e, i) => (
                                    <li key={i} className="flex flex-wrap gap-x-2 border-b py-1 last:border-0">
                                        <span className="w-36 shrink-0 text-muted-foreground">{fechaBogota(e.cuando)}</span>
                                        <span className="font-medium">{e.que}</span>
                                        {e.quien && <span>{e.quien}</span>}
                                        {e.canal && <span className="text-muted-foreground">por {e.canal === 'whatsapp' ? 'WhatsApp' : e.canal === 'email' ? 'correo' : e.canal}</span>}
                                        {e.ip && <span className="text-muted-foreground">IP {e.ip}</span>}
                                    </li>
                                ))}
                            </ol>
                        </section>

                        <section className="space-y-1 text-[11px] text-muted-foreground">
                            <p className="break-all font-mono">Huella del documento enviado: {d.huella_documento}</p>
                            {d.huella_final && <p className="break-all font-mono">Huella del PDF firmado: {d.huella_final}</p>}
                            <p>Cualquiera puede comprobar el PDF firmado en <a className="underline" href="/verificar-firma" target="_blank" rel="noopener noreferrer">Verificar documento firmado</a>.</p>
                        </section>

                        {ABIERTA(d.estado) && !cancelando && <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setCancelando(true)}>Cancelar esta solicitud</Button>}
                        {cancelando && (
                            <div className="space-y-2 rounded-md border border-destructive/40 p-3">
                                <Label htmlFor="det-motivo">Motivo (opcional)</Label>
                                <Input id="det-motivo" value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} />
                                <div className="flex gap-2">
                                    <Button variant="outline" size="sm" disabled={ocupado} onClick={() => setCancelando(false)}>Volver</Button>
                                    <Button variant="destructive" size="sm" disabled={ocupado} onClick={cancelar}>Cancelar la solicitud</Button>
                                </div>
                                <p className="text-xs text-muted-foreground">Los enlaces dejan de servir. Lo que ya se firmó queda en el registro.</p>
                            </div>
                        )}
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
