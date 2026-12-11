import { MASCOT_ALT, MASCOT_IMG } from '@/config/mascot';
import type { AccionMapi } from '@/lib/onboarding/guiaEscuela';
import './mapi.css';

// Mapi solo existe en una pose; cada «acción» es una animación + un distintivo.
// Provisional hasta tener poses o animaciones de Rive.
const DISTINTIVO: Record<AccionMapi, string> = {
  saluda: '👋',
  senala: '👇',
  escribe: '✏️',
  celebra: '🎉',
  espera: '⏳',
  corre: '💨',
  explica: '💡',
};

const CONFETI = ['🎉', '⭐', '✨', '🎊', '⭐'];

export function MapiGuia({
  accion,
  className = 'h-16 w-16',
  distintivo,
}: {
  accion: AccionMapi;
  className?: string;
  /** Para sobreescribir el distintivo (p. ej. 👆 cuando Mapi está debajo del botón). */
  distintivo?: string;
}) {
  return (
    <div aria-hidden className={`pointer-events-none relative shrink-0 ${className}`}>
      <img
        src={MASCOT_IMG.body400}
        alt={MASCOT_ALT}
        width={400}
        height={385}
        decoding="async"
        className={`h-full w-full object-contain drop-shadow-md mapi-act-${accion}`}
      />
      <span className="absolute -bottom-1 -right-1 text-xl leading-none drop-shadow">{distintivo ?? DISTINTIVO[accion]}</span>
      {accion === 'celebra' &&
        CONFETI.map((c, i) => (
          <span
            key={i}
            className="mapi-confetti absolute top-2 text-sm"
            style={{ left: `${8 + i * 18}%`, animationDelay: `${i * 0.25}s` }}
          >
            {c}
          </span>
        ))}
    </div>
  );
}
