/**
 * «Analizar con IA» de la batería (spec §9b.3), con el cupo de la pizarra (D14).
 *
 *  - AnalizarJornadaConIA: resumen de la jornada, por grupo (fortalezas, debilidades,
 *    progreso y propuestas de trabajo).
 *  - BorradorObservacionIA: borrador del párrafo de «Observación» de un deportista. Se
 *    pega en el campo para editarlo; NUNCA se guarda ni se publica solo.
 *  - CupoIa / AvisoIa: «Te queda el X % de tu IA este mes» y, agotada, «Quiero más»
 *    (WhatsApp comercial), igual que la pizarra.
 */
import { useMemo, useState } from 'react';
import { AlertTriangle, Clock, Loader2, MessageCircle, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import type { AiBalance } from '@/lib/school/tacticalAi';
import {
  analizarDeportista, analizarJornada, enlaceQuieroMas, humanizarAnalisis, textoCupo,
  type AnalisisGrupo, type IdAnonimo, type ResultadoIa,
} from '@/lib/bateria/ia';
import { useCupoIa } from './useCupoIa';

/** «Te queda el 60 % de tu IA este mes». Nada si no se pudo leer. */
export function CupoIa({ balance }: { balance: AiBalance | null }) {
  const texto = textoCupo(balance);
  if (!balance || !texto) return null;
  const pct = Math.max(0, Math.min(100, balance.remaining_pct));
  return (
    <div className="space-y-1" data-testid="bateria-ia-cupo">
      <p className="text-xs text-muted-foreground">{texto}</p>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className={`h-full rounded-full ${pct <= 20 ? 'bg-amber-500' : 'bg-violet-500'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Lo que no salió: cupo agotado («Quiero más»), muy rápido, o error. */
export function AvisoIa({ resultado, balance }: { resultado: Exclude<ResultadoIa<never>, { kind: 'ok' }>; balance?: AiBalance | null }) {
  if (resultado.kind === 'needs_more') {
    const escuela = (resultado.balance ?? balance)?.limited_by === 'school';
    return (
      <Alert data-testid="bateria-ia-agotada">
        <Sparkles className="h-4 w-4" />
        <AlertTitle>{resultado.message}</AlertTitle>
        <AlertDescription className="space-y-2">
          <p className="text-sm">
            {escuela
              ? 'La escuela usó toda su IA de este mes. Se recarga el próximo mes, o pide más.'
              : 'Se recarga el próximo mes. Si la necesitas ya, pide más por WhatsApp.'}
          </p>
          <Button asChild size="sm" className="gap-2">
            <a href={enlaceQuieroMas(resultado.requestMoreMessage, resultado.balance ?? balance)} target="_blank" rel="noopener noreferrer" data-testid="bateria-ia-quiero-mas">
              <MessageCircle className="h-4 w-4" /> Quiero más
            </a>
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (resultado.kind === 'rate_limit') {
    return (
      <Alert>
        <Clock className="h-4 w-4" />
        <AlertDescription>
          {resultado.message}
          {resultado.retryAfterSeconds ? ` Vuelve a intentarlo en ${resultado.retryAfterSeconds} s.` : ''}
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="destructive">
      <AlertTriangle className="h-4 w-4" />
      <AlertDescription>{resultado.message}</AlertDescription>
    </Alert>
  );
}

// ---------------------------------------------------------------- resumen de la jornada (por grupo)

export interface AnalizarJornadaConIAProps {
  jornadaId: string;
  /** Grupo elegido en el resumen; sin grupo = toda la jornada que puedes ver. */
  teamId?: string | null;
  /** Nombre del grupo, para el título. */
  nombreGrupo?: string | null;
  /** subject_id → nombre del deportista. La IA habla de d1, d2…; sin nombre sale «Deportista 1». */
  nombres?: Record<string, string>;
  /** clave de prueba → nombre que se muestra («saque» → «Saque con dirección»). */
  nombresPruebas?: Record<string, string>;
}

function Chips({ claves, nombres }: { claves: string[]; nombres?: Record<string, string> }) {
  if (!claves.length) return null;
  return (
    <span className="ml-1 inline-flex flex-wrap gap-1 align-middle">
      {claves.map((c) => (
        <span key={c} className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
          {nombres?.[c] ?? c.replace(/_/g, ' ')}
        </span>
      ))}
    </span>
  );
}

export function AnalizarJornadaConIA({ jornadaId, teamId, nombreGrupo, nombres, nombresPruebas }: AnalizarJornadaConIAProps) {
  const { balance, actualizar } = useCupoIa();
  const [cargando, setCargando] = useState(false);
  const [crudo, setCrudo] = useState<{ para: string; datos: AnalisisGrupo; ids: Record<string, IdAnonimo> } | null>(null);
  const [fallo, setFallo] = useState<Exclude<ResultadoIa<never>, { kind: 'ok' }> | null>(null);
  const clave = `${jornadaId}:${teamId ?? ''}`;
  // Los nombres se ponen al mostrar: si llegan después, el análisis se actualiza sin volver a pedirlo.
  const actual = useMemo(
    () => (crudo?.para === clave ? humanizarAnalisis(crudo.datos, crudo.ids, nombres) : null),
    [crudo, clave, nombres],
  );

  async function analizar() {
    setCargando(true);
    setFallo(null);
    const r = await analizarJornada(jornadaId, teamId);
    setCargando(false);
    if (r.kind === 'ok') {
      setCrudo({ para: clave, datos: r.data.analisis, ids: r.data.ids });
      actualizar(r.data.balance);
    } else {
      setFallo(r);
      if (r.kind === 'needs_more') actualizar(r.balance);
    }
  }

  const vacio = actual && !actual.resumen && !actual.fortalezas.length && !actual.debilidades.length
    && !actual.progreso.mejoraron.length && !actual.progreso.retrocedieron.length && !actual.propuestas.length;

  return (
    <Card data-testid="bateria-ia-jornada">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="h-5 w-5 text-violet-600" aria-hidden="true" />
          Análisis con IA{nombreGrupo ? ` · ${nombreGrupo}` : ''}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!actual && (
          <p className="text-muted-foreground">
            La IA mira los resultados {nombreGrupo ? 'del grupo' : 'de la jornada'} sin nombres ni datos personales y propone
            en qué trabajar. Es una guía: tú decides.
          </p>
        )}
        <CupoIa balance={balance} />
        {fallo && <AvisoIa resultado={fallo} balance={balance} />}
        {actual && !vacio && (
          <>
            {actual.resumen && <p>{actual.resumen}</p>}
            {actual.fortalezas.length > 0 && (
              <div>
                <p className="font-medium">Fortalezas del grupo</p>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {actual.fortalezas.map((x, i) => <li key={i}>{x.texto}<Chips claves={x.pruebas} nombres={nombresPruebas} /></li>)}
                </ul>
              </div>
            )}
            {actual.debilidades.length > 0 && (
              <div>
                <p className="font-medium">Lo que hay que trabajar</p>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {actual.debilidades.map((x, i) => <li key={i}>{x.texto}<Chips claves={x.pruebas} nombres={nombresPruebas} /></li>)}
                </ul>
              </div>
            )}
            {(actual.progreso.mejoraron.length > 0 || actual.progreso.retrocedieron.length > 0) && (
              <div>
                <p className="font-medium">Progreso frente a la jornada anterior</p>
                <ul className="mt-1 space-y-1">
                  {actual.progreso.mejoraron.map((x, i) => (
                    <li key={`m${i}`}><span className="text-emerald-700 dark:text-emerald-400">▲ {x.nombre}</span>{x.detalle ? ` · ${x.detalle}` : ''}</li>
                  ))}
                  {actual.progreso.retrocedieron.map((x, i) => (
                    <li key={`r${i}`}><span className="text-amber-700 dark:text-amber-400">▼ {x.nombre}</span>{x.detalle ? ` · ${x.detalle}` : ''}</li>
                  ))}
                </ul>
              </div>
            )}
            {actual.propuestas.length > 0 && (
              <div>
                <p className="font-medium">Propuestas para el próximo trimestre</p>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {actual.propuestas.map((x, i) => (
                    <li key={i}>
                      {x.titulo && <span className="font-medium">{x.titulo}. </span>}{x.detalle}
                      <Chips claves={x.pruebas} nombres={nombresPruebas} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        {vacio && <p className="text-muted-foreground">No hay suficientes resultados para sacar conclusiones todavía.</p>}
        <Button
          variant={actual ? 'outline' : 'default'} className="min-h-touch w-full gap-2 sm:w-auto"
          disabled={cargando || fallo?.kind === 'needs_more'} onClick={() => void analizar()}
        >
          {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {cargando ? 'Analizando…' : actual ? 'Analizar de nuevo' : 'Analizar con IA'}
        </Button>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- borrador de observación (un deportista)

export interface BorradorObservacionIAProps {
  resultadoId: string;
  /** Lo que ya hay escrito en la observación (para avisar antes de reemplazar). */
  textoActual?: string | null;
  /** Pega el borrador en el campo de observación. NO guarda: la persona lo edita y guarda. */
  onUsar: (texto: string) => void;
  disabled?: boolean;
}

export function BorradorObservacionIA({ resultadoId, textoActual, onUsar, disabled = false }: BorradorObservacionIAProps) {
  const { balance, actualizar } = useCupoIa();
  const [cargando, setCargando] = useState(false);
  const [borrador, setBorrador] = useState<string | null>(null);
  const [fallo, setFallo] = useState<Exclude<ResultadoIa<never>, { kind: 'ok' }> | null>(null);

  async function pedir() {
    setCargando(true);
    setFallo(null);
    const r = await analizarDeportista(resultadoId);
    setCargando(false);
    if (r.kind === 'ok') {
      setBorrador(r.data.borrador.observacion);
      actualizar(r.data.balance);
    } else {
      setFallo(r);
      if (r.kind === 'needs_more') actualizar(r.balance);
    }
  }

  const hayTexto = !!textoActual?.trim();

  return (
    <div className="space-y-2" data-testid="bateria-ia-observacion">
      {borrador === null ? (
        <Button
          type="button" variant="outline" size="sm" className="min-h-touch gap-2"
          disabled={disabled || cargando || fallo?.kind === 'needs_more'} onClick={() => void pedir()}
        >
          {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {cargando ? 'Escribiendo un borrador…' : 'Analizar con IA'}
        </Button>
      ) : (
        <div className="space-y-2 rounded-md border border-violet-200 bg-violet-50/50 p-3 dark:border-violet-900 dark:bg-violet-950/20">
          <p className="text-xs font-medium text-violet-700 dark:text-violet-300">Borrador de la IA · edítalo antes de usarlo</p>
          <Textarea
            rows={4} value={borrador} maxLength={2000}
            aria-label="Borrador de la observación"
            onChange={(e) => setBorrador(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={!borrador.trim()} onClick={() => { onUsar(borrador.trim()); setBorrador(null); }}>
              {hayTexto ? 'Reemplazar la observación' : 'Pegar en la observación'}
            </Button>
            {hayTexto && (
              <Button type="button" size="sm" variant="secondary" disabled={!borrador.trim()}
                onClick={() => { onUsar(`${textoActual!.trim()}\n\n${borrador.trim()}`.slice(0, 2000)); setBorrador(null); }}>
                Agregar al final
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" onClick={() => setBorrador(null)}>Descartar</Button>
          </div>
          <p className="text-xs text-muted-foreground">No se guarda nada hasta que guardes la observación.</p>
        </div>
      )}
      <CupoIa balance={balance} />
      {fallo && <AvisoIa resultado={fallo} balance={balance} />}
    </div>
  );
}

export default AnalizarJornadaConIA;
