/**
 * /firma/:token — página pública donde una persona firma un documento de la escuela.
 *
 * Sin login: el enlace es personal y la identidad se confirma con un código de un
 * solo uso (WhatsApp o correo). Pasos: leer → código → aceptar y firmar → copia.
 * La sesión que da el código vive solo en la memoria de esta página (15 minutos):
 * al recargar se pide un código nuevo. Mobile first: se abre desde WhatsApp.
 *
 * Spec: docs/specs/documentos-y-firmas-firma-y-legal.md §9.
 */
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Download, FileText, Loader2, Mail, MessageCircle, ShieldCheck, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { BFFError } from '@/lib/api/bffClient';
import { firmaPublicaApi, fechaBogota, type CanalDeFirma, type VistaDeFirma } from '@/lib/api/firmas';
import { LienzoDeFirma } from '@/components/firmas/LienzoDeFirma';

type Paso = 'leer' | 'codigo' | 'firmar' | 'hecho' | 'rechazado';

const mensajeDe = (e: unknown, porDefecto: string): string =>
    (e instanceof BFFError && e.message && e.status < 500 ? e.message : e instanceof BFFError && e.status === 502 ? e.message : porDefecto);

const NOMBRE_CANAL: Record<CanalDeFirma, string> = { whatsapp: 'WhatsApp', email: 'correo' };

export default function FirmaPublicaPage() {
    const { token = '' } = useParams<{ token: string }>();
    const [vista, setVista] = useState<VistaDeFirma | null>(null);
    const [cargando, setCargando] = useState(true);
    const [noDisponible, setNoDisponible] = useState<string | null>(null);
    const [paso, setPaso] = useState<Paso>('leer');
    const [ocupado, setOcupado] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Código
    const [enviadoA, setEnviadoA] = useState<{ canal: CanalDeFirma; destino: string | null } | null>(null);
    const [codigo, setCodigo] = useState('');
    const [sesion, setSesion] = useState<string | null>(null);

    // Firma
    const [acepta, setAcepta] = useState(false);
    const [firma, setFirma] = useState<string | null>(null);
    const [firmaMenor, setFirmaMenor] = useState<string | null>(null);
    const [tipoDoc, setTipoDoc] = useState('');
    const [numeroDoc, setNumeroDoc] = useState('');
    const [rechazando, setRechazando] = useState(false);
    const [motivo, setMotivo] = useState('');
    const [resultado, setResultado] = useState<{ completa: boolean; faltan: number; url_copia: string | null } | null>(null);

    useEffect(() => {
        let vivo = true;
        document.title = 'Firmar documento';
        firmaPublicaApi.abrir(token)
            .then((v) => { if (vivo) setVista(v); })
            .catch((e) => { if (vivo) setNoDisponible(mensajeDe(e, 'No pudimos abrir el documento. Revisa tu conexión e inténtalo de nuevo.')); })
            .finally(() => { if (vivo) setCargando(false); });
        return () => { vivo = false; };
    }, [token]);

    const correr = useCallback(async (f: () => Promise<void>, porDefecto: string) => {
        setOcupado(true);
        setError(null);
        try {
            await f();
        } catch (e) {
            if (e instanceof BFFError && e.status === 404) setNoDisponible(e.message);
            else if (e instanceof BFFError && e.status === 401) {
                // La verificación venció: se vuelve al paso del código.
                setSesion(null); setCodigo(''); setEnviadoA(null); setPaso('codigo'); setError(e.message);
            } else setError(mensajeDe(e, porDefecto));
        } finally {
            setOcupado(false);
        }
    }, []);

    const pedirCodigo = (canal: CanalDeFirma) => correr(async () => {
        const r = await firmaPublicaApi.pedirCodigo(token, canal);
        setEnviadoA({ canal, destino: r.destino });
        setCodigo('');
    }, 'No pudimos enviar el código. Inténtalo de nuevo.');

    const verificar = () => correr(async () => {
        const r = await firmaPublicaApi.verificarCodigo(token, codigo);
        setSesion(r.sesion);
        setPaso('firmar');
    }, 'No pudimos verificar el código. Inténtalo de nuevo.');

    const firmar = () => correr(async () => {
        if (!sesion) return;
        const r = await firmaPublicaApi.firmar(token, sesion, {
            acepta: true, firma, firma_del_menor: firmaMenor,
            tipo_documento: tipoDoc || null, numero_documento: numeroDoc.trim() || null,
        });
        setResultado(r);
        setPaso('hecho');
    }, 'No pudimos registrar tu firma. Inténtalo de nuevo.');

    const rechazar = () => correr(async () => {
        if (!sesion) return;
        await firmaPublicaApi.rechazar(token, sesion, motivo.trim() || null);
        setPaso('rechazado');
    }, 'No pudimos registrar tu respuesta. Inténtalo de nuevo.');

    if (cargando) {
        return <Marco><div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div></Marco>;
    }
    if (noDisponible || !vista) {
        return (
            <Marco>
                <Card><CardContent className="space-y-3 p-6 text-center">
                    <XCircle className="mx-auto h-10 w-10 text-muted-foreground" />
                    <h1 className="text-lg font-semibold">Enlace no disponible</h1>
                    <p className="text-sm text-muted-foreground">{noDisponible ?? 'Este enlace ya no está disponible.'}</p>
                </CardContent></Card>
            </Marco>
        );
    }

    const faltaFirma = vista.pide_firma_dibujada && (!firma || (!!vista.firma_del_menor && !firmaMenor));
    const faltaDocumento = vista.pide_documento && (!tipoDoc || numeroDoc.trim().length < 4);
    const puedeFirmar = acepta && !faltaFirma && !faltaDocumento && !ocupado;

    return (
        <Marco>
            <header className="space-y-1">
                <p className="text-sm text-muted-foreground">{vista.escuela}</p>
                <h1 className="text-xl font-semibold leading-tight">{vista.titulo}</h1>
                <p className="text-sm text-muted-foreground">
                    Deportista: <span className="font-medium text-foreground">{vista.deportista}</span>
                    {' · '}Firma: <span className="font-medium text-foreground">{vista.firmante}</span>
                    {vista.calidad === 'guardian' ? ' (acudiente)' : ''}
                </p>
            </header>

            {paso !== 'hecho' && paso !== 'rechazado' && <Pasos actual={paso} />}

            {error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

            {paso === 'leer' && (
                <>
                    <Card><CardContent className="space-y-3 p-4">
                        <div className="max-h-[55vh] overflow-y-auto whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-sm leading-relaxed" tabIndex={0}>
                            {vista.texto}
                        </div>
                        {vista.url_documento && (
                            <a href={vista.url_documento} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline">
                                <FileText className="h-4 w-4" /> Abrir el documento en PDF
                            </a>
                        )}
                        <p className="text-xs text-muted-foreground">Puedes firmar hasta el {fechaBogota(vista.vence_en)}.</p>
                    </CardContent></Card>
                    <Button className="w-full" size="lg" onClick={() => { setError(null); setPaso('codigo'); }}>Ya lo leí, continuar</Button>
                </>
            )}

            {paso === 'codigo' && (
                <Card><CardContent className="space-y-4 p-4">
                    <div className="flex items-start gap-2">
                        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                        <p className="text-sm">Para confirmar que eres tú, te enviamos un código de 6 dígitos. Vale por 10 minutos.</p>
                    </div>
                    {vista.canales.length === 0 && (
                        <p className="text-sm text-muted-foreground">No hay un canal para enviarte el código. Escríbele a la escuela para que corrija tus datos de contacto.</p>
                    )}
                    <div className="grid gap-2">
                        {vista.canales.map((c) => (
                            <Button key={c.canal} variant={enviadoA?.canal === c.canal ? 'secondary' : 'outline'} disabled={ocupado} onClick={() => pedirCodigo(c.canal)} className="h-auto justify-start py-3">
                                {c.canal === 'whatsapp' ? <MessageCircle className="mr-2 h-5 w-5" /> : <Mail className="mr-2 h-5 w-5" />}
                                <span className="text-left">
                                    {enviadoA?.canal === c.canal ? 'Enviar otro código' : 'Enviar código'} por {NOMBRE_CANAL[c.canal]}
                                    {c.destino && <span className="block text-xs text-muted-foreground">{c.destino}</span>}
                                </span>
                            </Button>
                        ))}
                    </div>
                    {enviadoA && (
                        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (codigo.length === 6 && !ocupado) verificar(); }}>
                            <Label htmlFor="codigo">Código que te llegó por {NOMBRE_CANAL[enviadoA.canal]}{enviadoA.destino ? ` (${enviadoA.destino})` : ''}</Label>
                            <Input
                                id="codigo" value={codigo} inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus
                                placeholder="000000" className="h-12 text-center text-2xl tracking-[0.4em]"
                                onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            />
                            <Button type="submit" className="w-full" size="lg" disabled={codigo.length !== 6 || ocupado}>
                                {ocupado && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Verificar
                            </Button>
                        </form>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => { setError(null); setPaso('leer'); }}>Volver al documento</Button>
                </CardContent></Card>
            )}

            {paso === 'firmar' && !rechazando && (
                <Card><CardContent className="space-y-5 p-4">
                    {vista.pide_documento && (
                        <div className="grid grid-cols-[9rem_1fr] gap-2">
                            <div className="space-y-1.5">
                                <Label htmlFor="tipo-doc">Tipo</Label>
                                <Select value={tipoDoc} onValueChange={setTipoDoc}>
                                    <SelectTrigger id="tipo-doc"><SelectValue placeholder="Elige" /></SelectTrigger>
                                    <SelectContent>{vista.tipos_de_documento.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-1.5">
                                <Label htmlFor="num-doc">Tu número de documento</Label>
                                <Input id="num-doc" value={numeroDoc} maxLength={20} autoComplete="off" onChange={(e) => setNumeroDoc(e.target.value)} />
                            </div>
                        </div>
                    )}
                    {vista.pide_firma_dibujada && (
                        <>
                            <LienzoDeFirma etiqueta={`Tu firma (${vista.firmante})`} onChange={setFirma} deshabilitado={ocupado} />
                            {vista.firma_del_menor && (
                                <div className="space-y-1.5">
                                    <LienzoDeFirma etiqueta={`Firma de ${vista.firma_del_menor.nombre}`} onChange={setFirmaMenor} deshabilitado={ocupado} />
                                    <p className="text-xs text-muted-foreground">Pásale el celular a {vista.firma_del_menor.nombre} para que firme aquí, contigo presente.</p>
                                </div>
                            )}
                        </>
                    )}
                    <div className="flex items-start gap-3 rounded-md border p-3">
                        <Checkbox id="acepta" checked={acepta} onCheckedChange={(v) => setAcepta(v === true)} className="mt-0.5" />
                        <Label htmlFor="acepta" className="text-sm font-normal leading-relaxed">{vista.declaracion}</Label>
                    </div>
                    <Button className="w-full" size="lg" disabled={!puedeFirmar} onClick={firmar}>
                        {ocupado && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Firmar documento
                    </Button>
                    <div className="flex justify-between">
                        <Button variant="ghost" size="sm" onClick={() => setPaso('leer')}>Volver a leer</Button>
                        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setRechazando(true)}>No voy a firmar</Button>
                    </div>
                </CardContent></Card>
            )}

            {paso === 'firmar' && rechazando && (
                <Card><CardContent className="space-y-3 p-4">
                    <h2 className="font-semibold">¿No vas a firmar?</h2>
                    <p className="text-sm text-muted-foreground">La escuela recibirá el aviso. Si quieres, cuéntale por qué.</p>
                    <Textarea value={motivo} maxLength={500} rows={3} placeholder="Motivo (opcional)" onChange={(e) => setMotivo(e.target.value)} />
                    <div className="flex gap-2">
                        <Button variant="outline" className="flex-1" disabled={ocupado} onClick={() => setRechazando(false)}>Volver</Button>
                        <Button variant="destructive" className="flex-1" disabled={ocupado} onClick={rechazar}>Confirmar que no firmo</Button>
                    </div>
                </CardContent></Card>
            )}

            {paso === 'hecho' && resultado && (
                <Card><CardContent className="space-y-3 p-6 text-center">
                    <CheckCircle2 className="mx-auto h-12 w-12 text-green-600" />
                    <h2 className="text-lg font-semibold">Tu firma quedó registrada</h2>
                    {resultado.completa ? (
                        <p className="text-sm text-muted-foreground">El documento quedó firmado. Guarda tu copia.</p>
                    ) : (
                        <p className="text-sm text-muted-foreground">
                            {resultado.faltan === 1 ? 'Falta la firma de otra persona.' : `Faltan ${resultado.faltan} firmas.`} Cuando el documento esté completo te enviaremos la copia.
                        </p>
                    )}
                    {resultado.url_copia && (
                        <Button asChild className="w-full"><a href={resultado.url_copia} target="_blank" rel="noopener noreferrer"><Download className="mr-2 h-4 w-4" /> Descargar mi copia</a></Button>
                    )}
                </CardContent></Card>
            )}

            {paso === 'rechazado' && (
                <Card><CardContent className="space-y-2 p-6 text-center">
                    <XCircle className="mx-auto h-10 w-10 text-muted-foreground" />
                    <h2 className="text-lg font-semibold">Registramos que no firmaste</h2>
                    <p className="text-sm text-muted-foreground">Ya le avisamos a {vista.escuela}. Si cambias de opinión, pídeles un enlace nuevo.</p>
                </CardContent></Card>
            )}
        </Marco>
    );
}

function Pasos({ actual }: { actual: Paso }) {
    const pasos: { id: Paso; nombre: string }[] = [{ id: 'leer', nombre: 'Leer' }, { id: 'codigo', nombre: 'Código' }, { id: 'firmar', nombre: 'Firmar' }];
    const i = pasos.findIndex((p) => p.id === actual);
    return (
        <ol className="flex gap-2" aria-label="Pasos">
            {pasos.map((p, n) => (
                <li key={p.id} aria-current={n === i ? 'step' : undefined}
                    className={`flex-1 rounded-full px-2 py-1 text-center text-xs font-medium ${n <= i ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
                    {n + 1}. {p.nombre}
                </li>
            ))}
        </ol>
    );
}

function Marco({ children }: { children: React.ReactNode }) {
    return (
        <div className="min-h-screen bg-background">
            <main className="mx-auto max-w-xl space-y-4 px-4 pb-12 pt-6">
                {children}
                <p className="pt-4 text-center text-xs text-muted-foreground">Firma electrónica · Powered by SportMaps</p>
            </main>
        </div>
    );
}
