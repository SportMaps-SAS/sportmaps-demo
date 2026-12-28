/**
 * /verificar-firma — cualquiera comprueba si un PDF firmado es el original.
 * /firma/copia/:token — el firmante descarga su copia con el enlace que recibió.
 *
 * La verificación calcula la huella (SHA-256) en el navegador: el archivo no se
 * sube a ningún lado, solo viaja la huella. La respuesta es sí o no, sin datos
 * de quién firmó.
 */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Download, Loader2, ShieldCheck, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { BFFError } from '@/lib/api/bffClient';
import { firmaPublicaApi, fechaBogota, huellaDeArchivo } from '@/lib/api/firmas';

function Marco({ children }: { children: React.ReactNode }) {
    return (
        <div className="min-h-screen bg-background">
            <main className="mx-auto max-w-xl space-y-4 px-4 pb-12 pt-8">
                {children}
                <p className="pt-4 text-center text-xs text-muted-foreground">Firma electrónica · Powered by SportMaps</p>
            </main>
        </div>
    );
}

export default function VerificarFirmaPage() {
    const [ocupado, setOcupado] = useState(false);
    const [resultado, setResultado] = useState<{ coincide: boolean; sellado_en?: string; huella: string } | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => { document.title = 'Verificar documento firmado'; }, []);

    const revisar = async (archivo: File | undefined) => {
        if (!archivo) return;
        setResultado(null);
        setError(null);
        if (archivo.size > 15 * 1024 * 1024) { setError('Ese archivo es muy grande para ser un documento firmado aquí.'); return; }
        setOcupado(true);
        try {
            const huella = await huellaDeArchivo(archivo);
            const r = await firmaPublicaApi.verificarHuella(huella);
            setResultado({ ...r, huella });
        } catch (e) {
            setError(e instanceof BFFError && e.status === 429 ? e.message : 'No pudimos verificar el archivo. Inténtalo de nuevo.');
        } finally {
            setOcupado(false);
        }
    };

    return (
        <Marco>
            <header className="space-y-1">
                <div className="flex items-center gap-2"><ShieldCheck className="h-6 w-6 text-primary" /><h1 className="text-xl font-semibold">Verificar documento firmado</h1></div>
                <p className="text-sm text-muted-foreground">Sube el PDF firmado y te decimos si es idéntico al que quedó sellado. El archivo no sale de tu dispositivo: solo se compara su huella digital.</p>
            </header>
            <Card><CardContent className="space-y-3 p-4">
                <Label htmlFor="archivo">PDF firmado</Label>
                <Input id="archivo" type="file" accept="application/pdf,.pdf" disabled={ocupado} onChange={(e) => revisar(e.target.files?.[0])} />
                {ocupado && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Calculando la huella…</p>}
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </CardContent></Card>
            {resultado && (
                <Card><CardContent className="space-y-2 p-5" role="status">
                    {resultado.coincide ? (
                        <>
                            <div className="flex items-center gap-2 text-green-700"><CheckCircle2 className="h-6 w-6" /><h2 className="font-semibold">Es el documento original</h2></div>
                            <p className="text-sm text-muted-foreground">Coincide con un documento sellado{resultado.sellado_en ? ` el ${fechaBogota(resultado.sellado_en)}` : ''} y no ha sido modificado.</p>
                        </>
                    ) : (
                        <>
                            <div className="flex items-center gap-2 text-destructive"><XCircle className="h-6 w-6" /><h2 className="font-semibold">No coincide</h2></div>
                            <p className="text-sm text-muted-foreground">Este archivo no corresponde a ningún documento sellado: fue modificado, se volvió a guardar o no se firmó aquí. Pídele a la escuela la copia original.</p>
                        </>
                    )}
                    <p className="break-all pt-1 font-mono text-[11px] text-muted-foreground">SHA-256: {resultado.huella}</p>
                </CardContent></Card>
            )}
        </Marco>
    );
}

export function CopiaDeFirmaPage() {
    const { token = '' } = useParams<{ token: string }>();
    const [url, setUrl] = useState<string | null>(null);
    const [estado, setEstado] = useState<'cargando' | 'lista' | 'no'>('cargando');

    useEffect(() => {
        let vivo = true;
        document.title = 'Tu copia del documento';
        firmaPublicaApi.copia(token)
            .then((r) => { if (vivo) { setUrl(r.url); setEstado('lista'); } })
            .catch(() => { if (vivo) setEstado('no'); });
        return () => { vivo = false; };
    }, [token]);

    return (
        <Marco>
            <Card><CardContent className="space-y-3 p-6 text-center">
                {estado === 'cargando' && <Loader2 className="mx-auto h-8 w-8 animate-spin text-muted-foreground" />}
                {estado === 'lista' && url && (
                    <>
                        <CheckCircle2 className="mx-auto h-10 w-10 text-green-600" />
                        <h1 className="text-lg font-semibold">Tu copia del documento firmado</h1>
                        <Button asChild className="w-full"><a href={url} target="_blank" rel="noopener noreferrer"><Download className="mr-2 h-4 w-4" /> Descargar PDF</a></Button>
                        <p className="text-xs text-muted-foreground">Puedes comprobar que es el original en «Verificar documento firmado».</p>
                    </>
                )}
                {estado === 'no' && (
                    <>
                        <XCircle className="mx-auto h-10 w-10 text-muted-foreground" />
                        <h1 className="text-lg font-semibold">Enlace no disponible</h1>
                        <p className="text-sm text-muted-foreground">Este enlace venció o el documento aún no está completo. Pídele la copia a la escuela.</p>
                    </>
                )}
            </CardContent></Card>
        </Marco>
    );
}
