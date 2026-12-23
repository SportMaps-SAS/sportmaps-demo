import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { API_URL } from '@/lib/api-config';
import { LEGAL_VERSIONS, type LegalDoc } from '@/lib/legalVersions';
import { claveCache, esMenorDeEdad, esRutaLegal, reaceptacionHabilitada } from '@/lib/legalGate';
import { useLegalAcceptanceStatus } from '@/hooks/useLegalAcceptanceStatus';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';

const ETIQUETA: Record<LegalDoc, { nombre: string; ruta: string }> = {
  terms: { nombre: 'Términos y Condiciones', ruta: '/terminos-y-condiciones' },
  privacy: { nombre: 'Política de Privacidad', ruta: '/politica-de-privacidad' },
};

/**
 * Modal bloqueante: pide aceptar la versión vigente de Términos y Política a quien aún
 * no la aceptó. Apagado por defecto (VITE_LEGAL_REACCEPT_ENABLED). No bloquea sin red,
 * ni en las páginas legales, ni a menores (su cuenta se resuelve por el flujo de acudiente).
 */
export function ReaceptacionLegalGate() {
  const habilitado = reaceptacionHabilitada();
  const { user, profile, signOut } = useAuth();
  const { pathname } = useLocation();
  const { pendientes, refrescar } = useLegalAcceptanceStatus(habilitado);
  const [marcadas, setMarcadas] = useState<Partial<Record<LegalDoc, boolean>>>({});
  const [guardando, setGuardando] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);

  if (!habilitado || !user || pendientes.length === 0) return null;
  if (esRutaLegal(pathname)) return null;
  if (esMenorDeEdad(profile?.date_of_birth)) return null;

  const todasMarcadas = pendientes.every((d) => marcadas[d]);

  const aceptar = async () => {
    setGuardando(true);
    setFallo(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('sin_sesion');
      const versions: Record<string, string> = {};
      pendientes.forEach((d) => {
        versions[d] = LEGAL_VERSIONS[d];
      });
      const resp = await fetch(`${API_URL}/api/legal/acceptances`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ documents: pendientes, versions, channel: 'reaccept_login' }),
      });
      if (resp.status === 409) {
        // La versión cambió mientras el modal estaba abierto: volver a consultar y mostrar la nueva.
        try {
          sessionStorage.removeItem(claveCache(user.id));
        } catch {
          /* ignorar */
        }
        await refrescar();
        setMarcadas({});
        setFallo('Los documentos se actualizaron mientras leías. Revisa la nueva versión y acepta de nuevo.');
        return;
      }
      if (!resp.ok) throw new Error(`http_${resp.status}`);
      await refrescar();
    } catch {
      setFallo('No pudimos guardar tu aceptación. Revisa tu conexión e inténtalo de nuevo.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <AlertDialog open>
      <AlertDialogContent
        className="max-w-md"
        onEscapeKeyDown={(e) => e.preventDefault()}
        data-testid="reaceptacion-legal"
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Actualizamos nuestros documentos legales</AlertDialogTitle>
          <AlertDialogDescription>
            Para seguir usando SportMaps necesitamos que leas y aceptes la versión vigente.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-3">
          {pendientes.map((doc) => (
            <label key={doc} className="flex items-start gap-3 text-sm">
              <Checkbox
                checked={!!marcadas[doc]}
                onCheckedChange={(v) => setMarcadas((m) => ({ ...m, [doc]: v === true }))}
                aria-label={`Acepto ${ETIQUETA[doc].nombre}`}
              />
              <span>
                He leído y acepto los{' '}
                <a
                  href={ETIQUETA[doc].ruta}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline text-primary"
                >
                  {ETIQUETA[doc].nombre}
                </a>{' '}
                (versión {LEGAL_VERSIONS[doc]}).
              </span>
            </label>
          ))}
          {fallo && (
            <p role="alert" className="text-sm text-destructive">
              {fallo}
            </p>
          )}
        </div>
        <AlertDialogFooter className="gap-2 sm:gap-2">
          <Button variant="ghost" onClick={() => void signOut()} disabled={guardando}>
            Cerrar sesión
          </Button>
          <Button onClick={() => void aceptar()} disabled={!todasMarcadas || guardando}>
            {guardando ? 'Guardando…' : 'Aceptar y continuar'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export default ReaceptacionLegalGate;
