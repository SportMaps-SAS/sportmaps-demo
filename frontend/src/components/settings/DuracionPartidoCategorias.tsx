/**
 * MOD-37 — Duración del partido de cada categoría (solo Carmel, flag
 * stage_evaluations_enabled). El admin la pone una vez; cada partido sin formato
 * propio la usa para el % de minutos (spec §2.3, D15). Escribe por la RPC
 * set_team_match_minutes (admin de la escuela, validado adentro).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Timer } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useSchoolContext } from '@/hooks/useSchoolContext';
import { useEntitlements } from '@/hooks/useEntitlements';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DURACIONES_SUGERIDAS, guardarMinutosCategoria } from '@/components/partidos/duracionPartido';

// default_match_minutes nace en 20261125190617; types.ts se regenera al final del lote.
const db = supabase as any;

interface EquipoDuracion { id: string; name: string; default_match_minutes: number | null }

export function DuracionPartidoCategorias() {
  const { schoolId } = useSchoolContext();
  const { stageEvaluationsEnabled } = useEntitlements();
  const qc = useQueryClient();
  const [guardando, setGuardando] = useState<string | null>(null);

  const equipos = useQuery<EquipoDuracion[]>({
    queryKey: ['duracion-categorias', schoolId],
    enabled: stageEvaluationsEnabled && !!schoolId,
    queryFn: async () => {
      const { data, error } = await db
        .from('teams')
        .select('id, name, default_match_minutes')
        .eq('school_id', schoolId)
        .order('name', { ascending: true });
      if (error) throw error;
      return (data ?? []) as EquipoDuracion[];
    },
  });

  if (!stageEvaluationsEnabled) return null;

  const cambiar = async (teamId: string, valor: string) => {
    const minutos = valor === 'none' ? null : Number(valor);
    setGuardando(teamId);
    try {
      await guardarMinutosCategoria(teamId, minutos);
      await qc.invalidateQueries({ queryKey: ['duracion-categorias', schoolId] });
      void qc.invalidateQueries({ queryKey: ['minutos-categoria', teamId] });
      toast.success('Duración guardada.');
    } catch (e) {
      const code = (e as { code?: string })?.code;
      toast.error(code === '42501' ? 'Solo la administración de la escuela puede cambiar la duración.' : 'No pudimos guardar la duración.');
    } finally {
      setGuardando(null);
    }
  };

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Timer className="h-4 w-4" aria-hidden /> Duración del partido por categoría</CardTitle>
        <CardDescription>
          Se usa para el % de minutos jugados de cada deportista: 45 de 60 = 75 %. Un partido con su propio formato usa el suyo.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {equipos.isLoading ? (
          <p className="text-sm text-muted-foreground">Cargando categorías…</p>
        ) : equipos.isError ? (
          <p className="text-sm text-muted-foreground">No pudimos traer las categorías.</p>
        ) : (equipos.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">Todavía no hay categorías.</p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {(equipos.data ?? []).map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0 truncate text-sm font-medium">{t.name}</span>
                <Select
                  value={t.default_match_minutes ? String(t.default_match_minutes) : 'none'}
                  onValueChange={(v) => void cambiar(t.id, v)}
                  disabled={guardando === t.id}
                >
                  <SelectTrigger className="h-10 w-36" aria-label={`Duración del partido de ${t.name}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Sin definir</SelectItem>
                    {[...new Set([...DURACIONES_SUGERIDAS, ...(t.default_match_minutes ? [t.default_match_minutes] : [])])]
                      .sort((a, b) => a - b)
                      .map((m) => <SelectItem key={m} value={String(m)}>{m} minutos</SelectItem>)}
                  </SelectContent>
                </Select>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
