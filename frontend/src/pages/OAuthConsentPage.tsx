/**
 * Pantalla de consentimiento del conector MCP (/oauth/consent).
 *
 * El asistente de IA (Claude, ChatGPT…) manda a la persona aquí desde /oauth/authorize del BFF.
 * Va dentro de ProtectedRoute: sin sesión pasa por el login y vuelve aquí con los mismos parámetros.
 * La persona elige UNA escuela de las que administra, ve qué podrá consultar el asistente y qué NO,
 * y aprueba o niega. La escuela queda fijada en el consentimiento: el asistente nunca la elige.
 * Spec: docs/specs/mcp-sportmaps.md §3.
 *
 * Esta pantalla se abre con un enlace que cualquiera puede armar y mandar a alguien con sesión. Lo que venga en
 * la URL nunca decide a dónde sale la persona: solo se vuelve al asistente con una solicitud que el BFF confirmó
 * (`/consent/info`) y siempre a través de `irA`, que exige https o loopback.
 */
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Loader2, ShieldCheck, Ban, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { mcpApi, leerParamsOAuth, urlDeNegacion, type InfoConsentimiento, type ParamsOAuth } from '@/lib/mcp/api';
import { esLoopback, irA } from '@/lib/mcp/navegar';

/** Identifica una solicitud: el cliente y su URL de retorno, que es lo que el BFF confirma. */
const huellaDe = (p: ParamsOAuth) => `${p.client_id}\n${p.redirect_uri}`;

export default function OAuthConsentPage() {
  const { search } = useLocation();
  const navigate = useNavigate();
  const params = useMemo(() => leerParamsOAuth(search), [search]);
  const [cargada, setCargada] = useState<{ para: string; datos: InfoConsentimiento } | null>(null);
  // `info` solo vale para la solicitud con la que se cargó: es la que el BFF confirmó (cliente y URL registrados).
  const info = params && cargada && cargada.para === huellaDe(params) ? cargada.datos : null;
  const [error, setError] = useState<string | null>(null);
  const [schoolId, setSchoolId] = useState('');
  const [activar, setActivar] = useState(false);
  const [reconoce, setReconoce] = useState(false);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => { document.title = 'Conectar un asistente de IA - SportMaps'; }, []);

  useEffect(() => {
    if (!params) { setError('La solicitud de conexión está incompleta o venció. Vuelve a empezar desde tu asistente.'); return; }
    let vivo = true;
    mcpApi.infoConsentimiento(params)
      .then((i) => {
        if (!vivo) return;
        setCargada({ para: huellaDe(params), datos: i });
        if (i.escuelas.length === 1) setSchoolId(i.escuelas[0].id);
      })
      .catch((e: any) => { if (vivo) setError(e?.message || 'No pudimos cargar la solicitud.'); });
    return () => { vivo = false; };
  }, [params]);

  const escuela = info?.escuelas.find((e) => e.id === schoolId) ?? null;
  const requiereActivar = !!escuela && !escuela.conector_activo;
  const sitioNoVerificado = !!info && !info.cliente.verificado;
  const puedeAprobar = !!escuela && (!requiereActivar || activar) && (!sitioNoVerificado || reconoce) && !enviando && info?.conector_disponible;

  const aprobar = async () => {
    if (!params || !info || !escuela) return;
    setEnviando(true);
    setError(null);
    try {
      const r = await mcpApi.aprobar(params, escuela.id, info.version_herramientas, requiereActivar && activar, sitioNoVerificado && reconoce);
      // La URL la arma el BFF con el redirect_uri registrado; igual se revisa antes de salir de la app.
      if (irA(r.redirect_to)) return;
      setError('No pudimos volver a tu asistente. Empieza la conexión de nuevo desde él.');
      setEnviando(false);
    } catch (e: any) {
      setError(e?.message || 'No pudimos completar la conexión.');
      setEnviando(false);
    }
  };

  // Solo se vuelve al asistente cuando el BFF confirmó esta solicitud y el destino es un conector conocido o la
  // propia máquina de la persona (cliente local). En cualquier otro caso la persona se queda en SportMaps.
  const vuelveAlAsistente = !!params && !!info && (info.cliente.verificado || esLoopback(params.redirect_uri));
  const negar = () => {
    if (params && vuelveAlAsistente && irA(urlDeNegacion(params))) return;
    navigate('/dashboard', { replace: true });
  };

  if (!info && !error) {
    return <div className="min-h-screen flex items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  }

  return (
    <div className="min-h-screen bg-muted/20 flex items-start justify-center p-4 sm:p-8">
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary" aria-hidden />Conectar un asistente de IA</CardTitle>
          {info && (
            <CardDescription>
              <strong>{info.cliente.nombre}</strong> pide permiso para <strong>leer</strong> datos agregados de una de tus escuelas.
            </CardDescription>
          )}
        </CardHeader>

        <CardContent className="space-y-5">
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

          {info && !info.conector_disponible && (
            <Alert><AlertDescription>El conector todavía no está disponible. Intenta más adelante.</AlertDescription></Alert>
          )}

          {info && info.escuelas.length === 0 && (
            <Alert variant="destructive"><AlertDescription>Solo la administración de una escuela puede conectar un asistente. Tu cuenta no administra ninguna.</AlertDescription></Alert>
          )}

          {/* Siempre, también con conectores conocidos: la aprobación solo vale si la persona empezó la conexión. */}
          {info && info.escuelas.length > 0 && (
            <Alert>
              <AlertDescription className="space-y-1">
                <p><strong>Aprueba solo si tú acabas de iniciar esta conexión desde tu asistente.</strong> Si el enlace te llegó por WhatsApp o por correo, cancela.</p>
                {info.cuenta && <p className="text-xs text-muted-foreground">Vas a aprobar con la cuenta <strong>{info.cuenta}</strong>.</p>}
              </AlertDescription>
            </Alert>
          )}

          {sitioNoVerificado && (
            <Alert variant="destructive">
              <AlertDescription className="space-y-2">
                <p><strong>Cuidado:</strong> esta conexión terminará en <strong>{info?.cliente.sitio_destino ?? 'un sitio desconocido'}</strong>, que no es un asistente de IA conocido.
                  Si no la iniciaste tú desde tu asistente, cancela.</p>
                <label className="flex items-start gap-2 cursor-pointer">
                  <Checkbox checked={reconoce} onCheckedChange={(v) => setReconoce(v === true)} className="mt-0.5" />
                  <span>Reconozco este sitio y quiero continuar.</span>
                </label>
              </AlertDescription>
            </Alert>
          )}
          {info && info.cliente.verificado && info.cliente.sitio_destino && (
            <p className="text-xs text-muted-foreground">Al terminar volverás a <strong>{info.cliente.sitio_destino}</strong>.</p>
          )}

          {info && info.escuelas.length > 0 && (
            <>
              <div className="space-y-2">
                <label htmlFor="mcp-escuela" className="text-sm font-medium">¿A qué escuela lo conectas?</label>
                <select
                  id="mcp-escuela"
                  className="w-full min-h-touch rounded-md border bg-background px-3 text-sm"
                  value={schoolId}
                  onChange={(e) => { setSchoolId(e.target.value); setActivar(false); }}
                >
                  <option value="">Elige una escuela…</option>
                  {info.escuelas.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
                <p className="text-xs text-muted-foreground">El asistente verá solo esta escuela. Para otra, repite la conexión.</p>
              </div>

              <section aria-labelledby="mcp-ve">
                <h2 id="mcp-ve" className="text-sm font-semibold mb-2">Podrá consultar (solo lectura)</h2>
                <ul className="space-y-1.5 text-sm">
                  {info.herramientas.filter((h) => h.nombre !== 'info_conector').map((h) => (
                    <li key={h.nombre} className="flex gap-2"><Check className="h-4 w-4 mt-0.5 text-green-600 shrink-0" aria-hidden /><span><strong>{h.titulo}.</strong> <span className="text-muted-foreground">{h.descripcion}</span></span></li>
                  ))}
                </ul>
              </section>

              <section aria-labelledby="mcp-no-ve">
                <h2 id="mcp-no-ve" className="text-sm font-semibold mb-2">No podrá ver ni hacer</h2>
                <ul className="space-y-1.5 text-sm">
                  {info.no_ve.map((t) => <li key={t} className="flex gap-2"><Ban className="h-4 w-4 mt-0.5 text-destructive shrink-0" aria-hidden /><span>{t}</span></li>)}
                  <li className="flex gap-2"><Ban className="h-4 w-4 mt-0.5 text-destructive shrink-0" aria-hidden /><span>Cambiar, aprobar, cobrar ni borrar nada.</span></li>
                </ul>
              </section>

              {requiereActivar && (
                <label className="flex items-start gap-3 rounded-lg border p-3 text-sm cursor-pointer">
                  <Checkbox checked={activar} onCheckedChange={(v) => setActivar(v === true)} className="mt-0.5" />
                  <span>El conector está apagado en <strong>{escuela?.name}</strong>. Lo activo ahora; puedo apagarlo o revocar esta conexión cuando quiera en Configuración.</span>
                </label>
              )}

              <p className="text-xs text-muted-foreground">
                Cada consulta del asistente queda registrada en la auditoría de tu escuela. Los datos que reciba los trata el proveedor del asistente según sus propias políticas.
              </p>
            </>
          )}
        </CardContent>

        <CardFooter className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
          <Button variant="outline" onClick={negar} disabled={enviando}>Cancelar</Button>
          {info && info.escuelas.length > 0 && (
            <Button onClick={aprobar} disabled={!puedeAprobar}>
              {enviando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Permitir acceso de lectura
            </Button>
          )}
        </CardFooter>
      </Card>
    </div>
  );
}
