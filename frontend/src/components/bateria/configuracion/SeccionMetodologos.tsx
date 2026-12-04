/**
 * «Metodólogos» (spec §5): un permiso sobre un miembro del staff, no un rol. Ve,
 * anota, cierra y reabre en TODOS los grupos de la escuela; no es admin, no da
 * permisos ni ve cobros. Lo prende solo un admin (bateria_set_metodologo).
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { EmptyNote, InlineError, SectionSkeleton } from '@/components/parent/v2/hijos/parts';
import * as cfg from '@/lib/bateria/configuracion';
import { CLAVE } from './useConfiguracion';
import { Aviso } from './partes';

export function SeccionMetodologos({ schoolId, esAdmin }: { schoolId: string; esAdmin: boolean }) {
  const q = useQuery({
    queryKey: [CLAVE, 'staff', schoolId],
    queryFn: () => cfg.listarStaff(schoolId),
  });
  const [cambiando, setCambiando] = useState<string | null>(null);

  async function cambiar(id: string, valor: boolean) {
    setCambiando(id);
    try {
      await cfg.setMetodologo(id, valor);
      toast.success(valor ? 'Ahora es metodólogo.' : 'Ya no es metodólogo.');
      await q.refetch();
    } catch (e) {
      toast.error(cfg.mensajeDeError(e));
    } finally {
      setCambiando(null);
    }
  }

  if (q.isLoading) return <SectionSkeleton label="Cargando el equipo" />;
  if (q.isError) return <InlineError message={cfg.mensajeDeError(q.error)} onRetry={() => void q.refetch()} />;
  const staff = [...(q.data ?? [])].sort((a, b) =>
    Number(b.status === 'active') - Number(a.status === 'active') || a.full_name.localeCompare(b.full_name, 'es'));

  return (
    <div className="max-w-3xl space-y-4">
      <Aviso>
        <p>
          El metodólogo ve y anota en todos los grupos, cierra y reabre resultados, abre jornadas y decide los aspirantes.
          No es administrador: no invita, no da permisos y no ve cobros. Puede seguir siendo entrenador de sus grupos.
        </p>
      </Aviso>
      {staff.length === 0 ? (
        <EmptyNote><p>No hay personas en el equipo de la escuela.</p></EmptyNote>
      ) : (
        <ul className="divide-y rounded-2xl border bg-card">
          {staff.map((s) => (
            <li key={s.id} className="flex min-h-touch items-center gap-3 px-4 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{s.full_name}</p>
                <p className="truncate text-sm text-muted-foreground">
                  {s.specialty || s.email}{s.status !== 'active' ? ' · inactivo' : ''}
                </p>
              </div>
              {s.es_metodologo && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">Metodólogo</span>}
              <Switch
                checked={s.es_metodologo}
                disabled={!esAdmin || cambiando === s.id}
                onCheckedChange={(v) => void cambiar(s.id, v)}
                aria-label={`Metodólogo: ${s.full_name}`}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
