/**
 * Interruptor «Partido en vivo» de la escuela (F0 de video-partidos-bunny, V-18):
 * la administración lo enciende sin pedir una migración. Escribe por la RPC
 * set_school_live_match (vía BFF), que valida ADENTRO que quien llama administra
 * ESA escuela (o es admin de plataforma) y deja rastro en audit_logs.
 */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Radio } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { useEntitlements } from '@/hooks/useEntitlements';
import { cambiarPartidoEnVivo, mensajeVideoError } from '@/lib/video/matchVideo';

export const ADMINISTRAN_PARTIDO_EN_VIVO = ['owner', 'admin', 'school_admin', 'super_admin'];

export function PartidoEnVivoInterruptor() {
  const { schoolId, currentUserRole } = useSchoolContext();
  const ent = useEntitlements();
  const qc = useQueryClient();
  const [guardando, setGuardando] = useState(false);

  if (!schoolId || !ADMINISTRAN_PARTIDO_EN_VIVO.includes(currentUserRole || '')) return null;

  const cambiar = async (enabled: boolean) => {
    setGuardando(true);
    try {
      await cambiarPartidoEnVivo(schoolId, enabled);
      await qc.invalidateQueries({ queryKey: ['entitlements', schoolId] });
      ent.refetch();
      toast.success(enabled ? 'Partido en vivo encendido.' : 'Partido en vivo apagado.');
    } catch (e) {
      toast.error(mensajeVideoError(e, 'No pudimos cambiar el partido en vivo.'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Radio className="h-5 w-5 text-primary" aria-hidden />Partido en vivo</CardTitle>
        <CardDescription>
          Reloj, cambios, goles y minutos jugados desde el celular durante el partido. Lo usan la dirección y los entrenadores.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <label className="flex min-h-touch items-center justify-between gap-3">
          <span className="text-sm font-medium">{ent.liveMatchEnabled ? 'Encendido' : 'Apagado'}</span>
          <Switch
            checked={ent.liveMatchEnabled}
            disabled={guardando || ent.isLoading}
            onCheckedChange={cambiar}
            aria-label="Encender el partido en vivo de la escuela"
          />
        </label>
      </CardContent>
    </Card>
  );
}
