/**
 * Bloque «Video del partido» (staff) — F0 y F1/VID-1 de video-partidos-bunny:
 *  · Transmisión: enlace de YouTube/Facebook/Vimeo/Veo (set_match_stream_url).
 *  · Grabaciones: enlaces (create/update/soft_delete_recording), «Solo cuerpo
 *    técnico» o «Equipo y familias». Link-out, costo cero.
 * Si la migración todavía no está en la base, el bloque no se muestra.
 */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink, Loader2, PlayCircle, Radio, Trash2, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  borrarGrabacion, crearGrabacion, editarGrabacion, enlaceAbrible, guardarTransmision,
  mensajeVideoError, sitioDelEnlace, validarEnlaceVideo, type MatchRecording,
} from '@/lib/video/matchVideo';
import { useVideoDePartidos, videoDe } from './useVideoPartido';

export function VideoDelPartido({ matchId, tieneEquipo = true }: { matchId: string; tieneEquipo?: boolean }) {
  const qc = useQueryClient();
  const q = useVideoDePartidos({ matchIds: [matchId] });
  const video = videoDe(q.data, matchId);
  const refrescar = () => qc.invalidateQueries({ queryKey: ['match-video'] });

  if (q.isLoading || !q.data?.available) return null;

  return (
    <section aria-labelledby="video-partido-titulo" className="flex flex-col gap-4 rounded-2xl border p-4">
      <h2 id="video-partido-titulo" className="flex items-center gap-2 text-base font-bold">
        <Video className="h-5 w-5 text-primary" aria-hidden />Video del partido
      </h2>
      <Transmision matchId={matchId} actual={video?.stream_url ?? null} onCambio={refrescar} />
      <Grabaciones matchId={matchId} grabaciones={video?.recordings ?? []} tieneEquipo={tieneEquipo} onCambio={refrescar} />
    </section>
  );
}

function Transmision({ matchId, actual, onCambio }: { matchId: string; actual: string | null; onCambio: () => void }) {
  const [valor, setValor] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const texto = valor ?? actual ?? '';
  const error = validarEnlaceVideo(texto);
  const cambiado = texto.trim() !== (actual ?? '');
  const abrible = enlaceAbrible(actual);

  const guardar = async (url: string | null) => {
    setGuardando(true);
    try {
      await guardarTransmision(matchId, url);
      setValor(null);
      onCambio();
      toast.success(url ? 'Transmisión guardada.' : 'Transmisión quitada.');
    } catch (e) {
      toast.error(mensajeVideoError(e, 'No pudimos guardar la transmisión.'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`stream-${matchId}`} className="font-semibold">Transmisión en vivo</Label>
      <p className="text-xs text-muted-foreground">Pega el enlace de YouTube, Facebook, Vimeo o Veo. Las familias lo ven como «Ver transmisión».</p>
      <Input
        id={`stream-${matchId}`}
        inputMode="url"
        placeholder="https://www.youtube.com/live/…"
        value={texto}
        onChange={(e) => setValor(e.target.value)}
        aria-invalid={!!error}
        className="min-h-touch"
      />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-touch rounded-xl" disabled={guardando || !!error || !cambiado || !texto.trim()} onClick={() => guardar(texto.trim())}>
          {guardando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}Guardar transmisión
        </Button>
        {actual && (
          <Button variant="outline" className="min-h-touch rounded-xl" disabled={guardando} onClick={() => guardar(null)}>Quitar</Button>
        )}
        {abrible && (
          <Button asChild variant="outline" className="min-h-touch rounded-xl">
            <a href={abrible} target="_blank" rel="noopener noreferrer"><Radio className="mr-1.5 h-4 w-4" aria-hidden />Ver transmisión</a>
          </Button>
        )}
      </div>
    </div>
  );
}

function Grabaciones({ matchId, grabaciones, tieneEquipo, onCambio }: {
  matchId: string; grabaciones: MatchRecording[]; tieneEquipo: boolean; onCambio: () => void;
}) {
  const [url, setUrl] = useState('');
  const [titulo, setTitulo] = useState('');
  const [parte, setParte] = useState('');
  const [compartir, setCompartir] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const error = validarEnlaceVideo(url);

  const agregar = async () => {
    setOcupado('nuevo');
    try {
      await crearGrabacion({ matchId, url, title: titulo, partLabel: parte, visibility: compartir && tieneEquipo ? 'team' : 'staff' });
      setUrl(''); setTitulo(''); setParte(''); setCompartir(false);
      onCambio();
      toast.success('Grabación agregada.');
    } catch (e) {
      toast.error(mensajeVideoError(e, 'No pudimos agregar la grabación.'));
    } finally {
      setOcupado(null);
    }
  };

  const cambiarVisibilidad = async (r: MatchRecording, team: boolean) => {
    setOcupado(r.id);
    try {
      await editarGrabacion(r.id, { visibility: team ? 'team' : 'staff' });
      onCambio();
      toast.success(team ? 'Ahora la ven las familias del equipo.' : 'Ahora la ve solo el cuerpo técnico.');
    } catch (e) {
      toast.error(mensajeVideoError(e, 'No pudimos cambiar quién la ve.'));
    } finally {
      setOcupado(null);
    }
  };

  const quitar = async (r: MatchRecording) => {
    setOcupado(r.id);
    try {
      await borrarGrabacion(r.id);
      onCambio();
      toast.success('Grabación quitada.');
    } catch (e) {
      toast.error(mensajeVideoError(e, 'No pudimos quitar la grabación.'));
    } finally {
      setOcupado(null);
    }
  };

  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      <p className="font-semibold">Grabaciones</p>
      {grabaciones.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay grabaciones de este partido.</p>}
      <ul className="flex flex-col gap-2">
        {grabaciones.map((r) => {
          const enlace = enlaceAbrible(r.external_url);
          return (
            <li key={r.id} className="flex flex-col gap-2 rounded-xl border p-3">
              <div className="flex items-start gap-2">
                <PlayCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{[r.title, r.part_label].filter(Boolean).join(' · ') || 'Grabación del partido'}</p>
                  <p className="text-xs text-muted-foreground">
                    {sitioDelEnlace(r.external_url)} · {r.visibility === 'team' ? 'Equipo y familias' : 'Solo cuerpo técnico'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {enlace && (
                  <Button asChild size="sm" variant="outline" className="h-10 rounded-xl">
                    <a href={enlace} target="_blank" rel="noopener noreferrer">Ver grabación<ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden /></a>
                  </Button>
                )}
                {tieneEquipo && (
                  <label className="flex min-h-touch items-center gap-2 text-xs">
                    <Switch
                      checked={r.visibility === 'team'}
                      disabled={ocupado === r.id}
                      onCheckedChange={(v) => cambiarVisibilidad(r, v)}
                      aria-label="Compartir con las familias del equipo"
                    />
                    Familias del equipo
                  </label>
                )}
                <Button size="sm" variant="ghost" className="ml-auto h-10 rounded-xl text-destructive" disabled={ocupado === r.id} onClick={() => quitar(r)}>
                  <Trash2 className="mr-1 h-4 w-4" aria-hidden />Quitar
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-col gap-2 rounded-xl bg-muted/40 p-3">
        <Label htmlFor={`rec-url-${matchId}`} className="font-semibold">Agregar grabación (enlace)</Label>
        <Input
          id={`rec-url-${matchId}`}
          inputMode="url"
          placeholder="https://app.veo.co/matches/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={!!error}
          className="min-h-touch"
        />
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <div className="grid grid-cols-2 gap-2">
          <Input placeholder="Título (opcional)" aria-label="Título de la grabación" maxLength={120} value={titulo} onChange={(e) => setTitulo(e.target.value)} className="min-h-touch" />
          <Input placeholder="Parte: 1T, 2T…" aria-label="Parte del partido" maxLength={30} value={parte} onChange={(e) => setParte(e.target.value)} className="min-h-touch" />
        </div>
        {tieneEquipo && (
          <label className="flex min-h-touch items-center gap-2 text-sm">
            <Switch checked={compartir} onCheckedChange={setCompartir} aria-label="Compartir con las familias del equipo al agregar" />
            Compartir con las familias del equipo
          </label>
        )}
        {url.trim() && !error && (
          <p className="text-xs text-muted-foreground">Este enlace lo controla {sitioDelEnlace(url)}: quien lo tenga lo puede abrir según la privacidad que tenga allá.</p>
        )}
        <Button className="min-h-touch rounded-xl" disabled={!url.trim() || !!error || ocupado === 'nuevo'} onClick={agregar}>
          {ocupado === 'nuevo' && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}Agregar grabación
        </Button>
      </div>
    </div>
  );
}
