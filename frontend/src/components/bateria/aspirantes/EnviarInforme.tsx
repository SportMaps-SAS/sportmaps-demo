/**
 * Informe de las pruebas por WhatsApp a un aspirante (no tiene cuenta en la app).
 *
 * `useEnviosInforme` lleva el estado de la jornada: qué ya se envió, qué está
 * saliendo y a quién hay que mandárselo a mano porque el canal de la escuela no
 * puede (no ha escrito en 24 h y no hay plantilla aprobada o consentimiento).
 * En ese caso NO se envía nada: se le deja a la persona del club el PDF y el
 * chat abierto, y un botón para dejar constancia.
 */
import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, Loader2, MessageCircle, Send } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { bffClient } from '@/lib/api/bffClient';
import {
  enviarInformeWhatsApp, listarEnvios, marcarEnvioManual, pendientesDeEnvio, resumenDeLote, textoEnvio,
  ultimoEnvioPorAspirante, type Envio, type EnvioManual,
} from '@/lib/bateria/envios';
import { rutaPdfResultado } from '../informe/informeModel';

interface Enviable { aspirante: { id: string; nombre: string }; fila: { estado: string } | null }

async function descargarPdf(resultadoId: string, nombre: string) {
  const blob = await bffClient.getBlob(rutaPdfResultado(resultadoId));
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pruebas-${nombre.trim().toLowerCase().replace(/\s+/g, '-')}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function useEnviosInforme(jornadaId: string | null | undefined, habilitado: boolean) {
  const qc = useQueryClient();
  const clave = useMemo(() => ['bateria', 'envios', jornadaId], [jornadaId]);
  const consulta = useQuery({
    queryKey: clave,
    queryFn: () => listarEnvios(jornadaId!),
    enabled: habilitado && !!jornadaId,
    staleTime: 60_000,
  });
  const enviados = useMemo(() => ultimoEnvioPorAspirante(consulta.data ?? []), [consulta.data]);
  const [manuales, setManuales] = useState<Record<string, EnvioManual>>({});
  const [enviando, setEnviando] = useState<string | null>(null);
  const [lote, setLote] = useState<{ hechos: number; total: number } | null>(null);

  const refrescar = useCallback(() => qc.invalidateQueries({ queryKey: clave }), [qc, clave]);
  const quitarManual = (id: string) => setManuales((m) => { const n = { ...m }; delete n[id]; return n; });

  /** Un envío. Devuelve lo que pasó para que el lote lo cuente. */
  const enviarUno = useCallback(async (id: string, reenviar: boolean): Promise<'enviado' | 'manual' | 'error'> => {
    const r = await enviarInformeWhatsApp(id, reenviar);
    if (r.tipo === 'enviado' || r.tipo === 'ya_enviado') { quitarManual(id); return 'enviado'; }
    if (r.tipo === 'manual') { setManuales((m) => ({ ...m, [id]: r.manual })); return 'manual'; }
    toast.error(r.mensaje);
    return 'error';
  }, []);

  const enviar = async (x: Enviable, reenviar = false) => {
    setEnviando(x.aspirante.id);
    try {
      const r = await enviarUno(x.aspirante.id, reenviar);
      if (r === 'enviado') toast.success(`Informe de ${x.aspirante.nombre} enviado por WhatsApp.`);
      if (r === 'manual') toast.info(`A ${x.aspirante.nombre} hay que enviárselo a mano.`);
      await refrescar();
    } finally {
      setEnviando(null);
    }
  };

  const enviarTodos = async (lista: Enviable[]) => {
    const pendientes = pendientesDeEnvio(lista, enviados);
    if (!pendientes.length) return;
    const cuenta = { enviados: 0, manuales: 0, errores: 0 };
    setLote({ hechos: 0, total: pendientes.length });
    // Uno por uno: Meta frena las ráfagas y así se ve el avance.
    for (const [i, x] of pendientes.entries()) {
      const r = await enviarUno(x.aspirante.id, false);
      if (r === 'enviado') cuenta.enviados += 1; else if (r === 'manual') cuenta.manuales += 1; else cuenta.errores += 1;
      setLote({ hechos: i + 1, total: pendientes.length });
    }
    setLote(null);
    await refrescar();
    const texto = resumenDeLote(cuenta);
    if (cuenta.errores || cuenta.manuales) toast.warning(texto); else toast.success(texto);
  };

  const marcarManual = async (x: Enviable) => {
    setEnviando(x.aspirante.id);
    try {
      const error = await marcarEnvioManual(x.aspirante.id);
      if (error) { toast.error(error); return; }
      quitarManual(x.aspirante.id);
      await refrescar();
      toast.success(`Quedó anotado que ${x.aspirante.nombre} ya tiene su informe.`);
    } finally {
      setEnviando(null);
    }
  };

  return { enviados, manuales, enviando, lote, enviar, enviarTodos, marcarManual };
}

export type EnviosInforme = ReturnType<typeof useEnviosInforme>;

/** Barra del lote: «Enviar a todos los cerrados (N)». */
export function EnviarATodos({ lista, envios }: { lista: Enviable[]; envios: EnviosInforme }) {
  const pendientes = pendientesDeEnvio(lista, envios.enviados);
  const cerrados = lista.filter((x) => x.fila?.estado === 'cerrado').length;
  if (!cerrados) return null;
  return (
    <div className="space-y-2 rounded-xl border p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm">
          <strong>Informes por WhatsApp.</strong>{' '}
          {pendientes.length
            ? `${pendientes.length} de ${cerrados} cerrados sin enviar.`
            : `Los ${cerrados} cerrados ya se enviaron.`}
          <span className="block text-xs text-muted-foreground">
            Solo salen los resultados cerrados. Si el WhatsApp de la escuela no le puede escribir a alguien, te lo dejamos listo para mandarlo a mano.
          </span>
        </p>
        <Button className="min-h-touch gap-2" disabled={!pendientes.length || !!envios.lote || !!envios.enviando} onClick={() => void envios.enviarTodos(lista)}>
          {envios.lote ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
          Enviar a todos ({pendientes.length})
        </Button>
      </div>
      {envios.lote && (
        <div className="space-y-1" role="status">
          <Progress value={(envios.lote.hechos / envios.lote.total) * 100} />
          <p className="text-xs text-muted-foreground">Enviando {envios.lote.hechos} de {envios.lote.total}…</p>
        </div>
      )}
    </div>
  );
}

/** La línea de envío de UN aspirante: estado, botón y, si toca, el envío a mano. */
export function EnvioDeAspirante({ x, envios }: { x: Enviable; envios: EnviosInforme }) {
  const id = x.aspirante.id;
  const enviado: Envio | undefined = envios.enviados.get(id);
  const manual = envios.manuales[id];
  const ocupado = envios.enviando === id || !!envios.lote;
  const [bajando, setBajando] = useState(false);

  if (x.fila?.estado !== 'cerrado') {
    return <p className="text-xs text-muted-foreground">El informe se puede enviar cuando el resultado esté cerrado.</p>;
  }

  const bajar = async () => {
    if (!manual) return;
    setBajando(true);
    try {
      await descargarPdf(manual.resultado_id, x.aspirante.nombre);
    } catch {
      toast.error('No se pudo descargar el PDF. Inténtalo de nuevo en un rato.');
    } finally {
      setBajando(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {enviado && (
          <span className="flex items-center gap-1 text-sm text-muted-foreground">
            <Check className="h-4 w-4" aria-hidden="true" /> {textoEnvio(enviado)}
          </span>
        )}
        <Button
          variant={enviado ? 'ghost' : 'outline'} size="sm" className="min-h-touch gap-2" disabled={ocupado}
          onClick={() => void envios.enviar(x, !!enviado)}
        >
          {envios.enviando === id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
          {enviado ? 'Enviar otra vez' : 'Enviar informe por WhatsApp'}
        </Button>
      </div>

      {manual && (
        <div className="space-y-2 rounded-xl border bg-muted/40 p-3 text-sm">
          <p><strong>No salió por el WhatsApp de la escuela.</strong> {manual.motivo_texto}</p>
          <p className="text-muted-foreground">Mándalo desde tu WhatsApp: descarga el PDF, abre el chat y adjúntalo.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" className="min-h-touch gap-2" disabled={bajando} onClick={() => void bajar()}>
              {bajando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
              1. Descargar PDF
            </Button>
            {manual.wa_me ? (
              <Button variant="outline" size="sm" className="min-h-touch gap-2" asChild>
                <a href={manual.wa_me} target="_blank" rel="noopener noreferrer">
                  <MessageCircle className="h-4 w-4" aria-hidden="true" /> 2. Abrir el chat
                </a>
              </Button>
            ) : (
              <span className="self-center text-xs text-muted-foreground">Sin celular guardado: búscalo en tus contactos.</span>
            )}
            <Button size="sm" className="min-h-touch gap-2" disabled={ocupado} onClick={() => void envios.marcarManual(x)}>
              <Check className="h-4 w-4" aria-hidden="true" /> 3. Ya lo envié
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
