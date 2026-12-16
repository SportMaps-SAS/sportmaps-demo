import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Captcha Cloudflare Turnstile para login / registro / recuperar contraseña.
 *
 * El token se le entrega a Supabase Auth (`options.captchaToken`); Supabase lo valida
 * del lado servidor cuando «Captcha protection» está activo en Auth → Attack Protection.
 *
 * Despliegue seguro: sin `VITE_TURNSTILE_SITE_KEY` el widget no se pinta y no se manda
 * token, así que la app sigue funcionando igual. Orden correcto: 1) desplegar este código
 * con la site key, 2) recién ahí activar el captcha en Supabase. Al revés, nadie entra.
 *
 * Los tokens son de UN solo uso: después de cada intento (bueno o malo) hay que llamar
 * `resetCaptcha()` para pedir otro.
 */

const SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim() || '';
const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}
declare global {
  interface Window { turnstile?: TurnstileApi }
}

let scriptPromise: Promise<void> | null = null;
function cargarScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => { scriptPromise = null; reject(new Error('turnstile-script')); };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export const turnstileActivo = SITE_KEY !== '';

interface WidgetProps {
  onToken: (token: string | null) => void;
  /** Cambia para forzar un reinicio del widget (nuevo token). */
  resetKey: number;
  className?: string;
}

export function TurnstileWidget({ onToken, resetKey, className }: WidgetProps) {
  const ref = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useEffect(() => {
    if (!turnstileActivo || !ref.current) return;
    let cancelado = false;
    cargarScript()
      .then(() => {
        if (cancelado || !ref.current || !window.turnstile) return;
        widgetId.current = window.turnstile.render(ref.current, {
          sitekey: SITE_KEY,
          language: 'es',
          callback: (t: string) => onTokenRef.current(t),
          'expired-callback': () => onTokenRef.current(null),
          'error-callback': () => onTokenRef.current(null),
        });
      })
      .catch(() => onTokenRef.current(null));
    return () => {
      cancelado = true;
      onTokenRef.current(null); // el token del widget que se va deja de valer
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, []);

  useEffect(() => {
    if (resetKey === 0 || !widgetId.current || !window.turnstile) return;
    onTokenRef.current(null);
    window.turnstile.reset(widgetId.current);
  }, [resetKey]);

  if (!turnstileActivo) return null;
  return <div ref={ref} className={className ?? 'flex justify-center'} data-testid="turnstile-widget" />;
}

/**
 * Hook: `captchaToken` para pasar a signIn/signUp, `captchaWidget` para pintar en el
 * formulario, `resetCaptcha()` tras cada intento y `captchaPendiente` para deshabilitar
 * el botón mientras el desafío no se resuelva.
 */
export function useTurnstile() {
  const [captchaToken, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const resetCaptcha = useCallback(() => {
    setToken(null);
    setResetKey((k) => k + 1);
  }, []);
  const captchaWidget = <TurnstileWidget onToken={setToken} resetKey={resetKey} />;
  return {
    captchaToken: captchaToken ?? undefined,
    captchaWidget,
    resetCaptcha,
    captchaPendiente: turnstileActivo && !captchaToken,
  };
}
