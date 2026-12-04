/**
 * «Ver transmisión» y «Ver grabación» (link-out) de un partido, para quien lo
 * puede ver: staff, o la familia del equipo cuando el staff lo compartió. Nunca
 * incrusta: abre el sitio (Veo, YouTube…) en otra pestaña.
 */
import { ExternalLink, PlayCircle, Radio } from 'lucide-react';
import { cn } from '@/lib/utils';
import { enlaceAbrible, etiquetaGrabacion, sitioDelEnlace, type MatchVideo } from '@/lib/video/matchVideo';

interface Props {
  video: MatchVideo | null;
  /** compacto = una fila de botones pequeños (tarjeta del calendario, encabezado del en vivo). */
  compacto?: boolean;
  /** Sin la transmisión (cuando ya se muestra en otro lado). */
  sinTransmision?: boolean;
  /** Solo la transmisión (encabezado del partido en vivo). */
  soloTransmision?: boolean;
  className?: string;
}

const boton = (compacto: boolean, principal: boolean) => cn(
  'inline-flex items-center gap-1.5 rounded-xl border font-semibold',
  compacto ? 'h-10 px-3 text-xs' : 'min-h-touch px-3 py-2 text-sm',
  principal ? 'border-primary bg-primary text-primary-foreground hover:bg-primary/90' : 'border-border hover:bg-muted/60',
);

export function VideoPartidoEnlaces({ video, compacto = false, sinTransmision = false, soloTransmision = false, className }: Props) {
  if (!video) return null;
  const stream = sinTransmision ? null : enlaceAbrible(video.stream_url);
  const grabaciones = soloTransmision ? [] : video.recordings.filter((r) => enlaceAbrible(r.external_url));
  if (!stream && grabaciones.length === 0) return null;

  return (
    <div className={cn('flex flex-wrap gap-2', className)} aria-label="Video del partido">
      {stream && (
        <a href={stream} target="_blank" rel="noopener noreferrer" className={boton(compacto, true)} title={`Se abre en ${sitioDelEnlace(stream)}`}>
          <Radio className="h-4 w-4" aria-hidden />Ver transmisión
          <ExternalLink className="h-3.5 w-3.5 opacity-70" aria-hidden />
        </a>
      )}
      {grabaciones.map((r) => (
        <a
          key={r.id}
          href={r.external_url!}
          target="_blank"
          rel="noopener noreferrer"
          className={boton(compacto, false)}
          title={`Se abre en ${sitioDelEnlace(r.external_url)}. Este enlace lo controla ${sitioDelEnlace(r.external_url)}.`}
        >
          <PlayCircle className="h-4 w-4 text-primary" aria-hidden />{etiquetaGrabacion(r, grabaciones.length)}
          <ExternalLink className="h-3.5 w-3.5 opacity-70" aria-hidden />
        </a>
      ))}
    </div>
  );
}
