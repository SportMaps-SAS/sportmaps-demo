/**
 * Dorsal de un deportista ADULTO. La numeración se guarda por `school_members.id`, pero
 * las pantallas conocen al adulto por su perfil (profiles.id): aquí se resuelve la membresía
 * y se delega en ElegirDorsal. Sin membresía activa en esa escuela, no pinta nada.
 */
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { ElegirDorsal } from './ElegirDorsal';

interface Props {
  schoolId: string;
  profileId: string;
  teamId: string;
  nombre: string;
  grupo?: string | null;
  esAdmin?: boolean;
  className?: string;
}

const db = supabase as unknown as { from: (t: string) => any };

export function useMiembroId(schoolId: string, profileId: string) {
  return useQuery({
    queryKey: ['dorsales-miembro', schoolId, profileId],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await db.from('school_members').select('id')
        .eq('school_id', schoolId).eq('profile_id', profileId).limit(1);
      if (error) throw error;
      return ((data ?? [])[0]?.id as string | undefined) ?? null;
    },
  });
}

export function DorsalDeAdulto({ schoolId, profileId, teamId, nombre, grupo, esAdmin, className }: Props) {
  const { data: miembroId } = useMiembroId(schoolId, profileId);
  if (!miembroId) return null;
  return <ElegirDorsal teamId={teamId} kind="member" athleteId={miembroId} nombre={nombre} grupo={grupo} esAdmin={esAdmin} className={className} />;
}
