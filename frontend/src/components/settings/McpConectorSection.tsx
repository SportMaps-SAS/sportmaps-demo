/**
 * «Asistentes de IA» en Configuración (solo administración de la escuela): encender/apagar el
 * conector MCP, ver las conexiones, revocarlas y leer la auditoría de lo que consultaron.
 * Apagar el conector revoca todas las conexiones. Spec: docs/specs/mcp-sportmaps.md §10 (M2).
 */
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Bot, Loader2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { BFF_URL } from '@/lib/api/bffClient';
import { mcpApi, type EstadoConector, type RegistroAuditoriaMcp } from '@/lib/mcp/api';

const fechaHora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' }) : 'Nunca';

/** Nombre legible de cada evento de la auditoría del conector. Lo que no esté aquí sale con su nombre técnico. */
const ETIQUETAS: Record<string, string> = {
  'mcp:denegado': 'Acceso rechazado',
  'mcp:herramienta_inexistente': 'Pidió una herramienta que no existe',
  'mcp_admin:consentir': 'Conexión autorizada',
  'mcp_admin:revocar': 'Conexión revocada',
  'mcp_admin:interruptor_escuela': 'Conector encendido o apagado',
  'mcp_admin:token_emitido': 'El asistente se conectó',
  'mcp_admin:reuso_detectado': 'Conexión revocada por seguridad (credencial reutilizada)',
};
const etiquetaAccion = (a: string) => ETIQUETAS[a] ?? a.replace(/^mcp_admin:/, 'Administración: ').replace(/^mcp:/, '');

export function McpConectorSection() {
  const { schoolId } = useSchoolContext();
  const [estado, setEstado] = useState<EstadoConector | null>(null);
  const [auditoria, setAuditoria] = useState<RegistroAuditoriaMcp[]>([]);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    if (!schoolId) return;
    setCargando(true);
    try {
      const [e, a] = await Promise.all([mcpApi.estado(schoolId), mcpApi.auditoria(schoolId, 30)]);
      setEstado(e);
      setAuditoria(a.registros);
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos cargar los asistentes de IA.');
    } finally {
      setCargando(false);
    }
  }, [schoolId]);

  useEffect(() => { void cargar(); }, [cargar]);

  if (!schoolId) return null;

  const cambiar = async (activo: boolean) => {
    if (!activo && estado?.conexiones.length && !window.confirm(`Esto desconecta ${estado.conexiones.length} asistente(s) de inmediato. ¿Apagar el conector?`)) return;
    setGuardando(true);
    try {
      await mcpApi.cambiarInterruptor(schoolId, activo);
      toast.success(activo ? 'Conector activado.' : 'Conector apagado y conexiones revocadas.');
      await cargar();
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos cambiar el conector.');
    } finally {
      setGuardando(false);
    }
  };

  const revocar = async (id: string, nombre: string) => {
    if (!window.confirm(`¿Desconectar «${nombre}»? Dejará de poder consultar tu escuela de inmediato.`)) return;
    try {
      await mcpApi.revocar(schoolId, id);
      toast.success('Conexión revocada.');
      await cargar();
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos revocar la conexión.');
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><Bot className="h-5 w-5 text-primary" aria-hidden />Asistentes de IA</CardTitle>
          <CardDescription>
            Conecta Claude, ChatGPT u otro asistente para consultar tu escuela en lenguaje natural. Es solo lectura y solo datos
            agregados: nunca nombres de deportistas, contactos, documentos ni salud. Tú decides qué asistente se conecta y puedes
            desconectarlo cuando quieras.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {cargando && !estado ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Cargando…</div>
          ) : estado && !estado.disponible ? (
            <p className="text-sm text-muted-foreground">El conector todavía no está disponible. Te avisaremos cuando se abra.</p>
          ) : estado && (
            <>
              <label className="flex min-h-touch items-center justify-between gap-3">
                <span className="text-sm font-medium">{estado.activo ? 'Conector activado' : 'Conector apagado'}</span>
                <Switch checked={estado.activo} disabled={guardando} onCheckedChange={cambiar} aria-label="Activar el conector de asistentes de IA de la escuela" />
              </label>

              {estado.activo && (
                <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1">
                  <p className="font-medium">Cómo conectarlo</p>
                  <p className="text-muted-foreground">
                    En tu asistente, agrega un conector personalizado (MCP) con la dirección <code className="text-xs break-all">{BFF_URL}/mcp</code> y
                    autoriza con tu cuenta de administrador. Verás una pantalla para elegir la escuela.
                  </p>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {estado?.disponible && estado.activo && (
        <>
          <Card>
            <CardHeader><CardTitle className="text-base">Conexiones activas</CardTitle></CardHeader>
            <CardContent>
              {estado.conexiones.length === 0 ? (
                <p className="text-sm text-muted-foreground">Ningún asistente está conectado todavía.</p>
              ) : (
                <ul className="divide-y">
                  {estado.conexiones.map((c) => (
                    <li key={c.id} className="flex flex-col sm:flex-row sm:items-center gap-2 py-3">
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm truncate">{c.cliente} {c.desactualizada && <Badge variant="outline" className="ml-1">Pide volver a autorizar</Badge>}</p>
                        <p className="text-xs text-muted-foreground">Autorizó {c.autorizo} · desde {fechaHora(c.desde)} · último uso {fechaHora(c.ultimo_uso)}</p>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => revocar(c.id, c.cliente)}>Desconectar</Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Qué consultaron</CardTitle>
              <CardDescription>Últimas 30 consultas y cambios de administración del conector.</CardDescription>
            </CardHeader>
            <CardContent>
              {auditoria.length === 0 ? (
                <p className="text-sm text-muted-foreground">Todavía no hay consultas.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {auditoria.map((r) => (
                    <li key={r.id} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-xs text-muted-foreground w-40 shrink-0">{fechaHora(r.cuando)}</span>
                      <span className="font-medium">{etiquetaAccion(r.accion)}</span>
                      {r.parametros && Object.keys(r.parametros).length > 0 && (
                        <span className="text-xs text-muted-foreground">{Object.entries(r.parametros).map(([k, v]) => `${k}: ${v}`).join(' · ')}</span>
                      )}
                      {r.ok === false && <Badge variant="outline">No se entregó{r.motivo ? ` (${r.motivo})` : ''}</Badge>}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
