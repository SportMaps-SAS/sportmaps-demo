/**
 * Lectura del video de uno o varios partidos (transmisión + grabaciones por
 * enlace) en UNA llamada al BFF. Quién ve qué lo decide la RLS de recordings
 * (staff: todo lo de su escuela; familia del equipo: lo compartido).
 */
import { useQuery } from '@tanstack/react-query';
import { fetchVideoDePartidos, type MatchVideo, type MatchVideoResponse } from '@/lib/video/matchVideo';

export const qkVideoPartidos = (matchIds: string[], eventIds: string[]) =>
  ['match-video', [...matchIds].sort().join(','), [...eventIds].sort().join(',')] as const;

export function useVideoDePartidos(q: { matchIds?: (string | null | undefined)[]; calendarEventIds?: (string | null | undefined)[] }) {
  const matchIds = Array.from(new Set((q.matchIds ?? []).filter((x): x is string => !!x)));
  const eventIds = Array.from(new Set((q.calendarEventIds ?? []).filter((x): x is string => !!x)));
  return useQuery<MatchVideoResponse>({
    queryKey: qkVideoPartidos(matchIds, eventIds),
    enabled: matchIds.length > 0 || eventIds.length > 0,
    staleTime: 60_000,
    retry: 1,
    queryFn: () => fetchVideoDePartidos({ matchIds, calendarEventIds: eventIds }),
  });
}

/** Video de un partido puntual (o null si no hay o la función no está disponible). */
export function videoDe(data: MatchVideoResponse | undefined, matchId: string | null | undefined): MatchVideo | null {
  if (!data?.available || !matchId) return null;
  return data.items.find((i) => i.match_id === matchId) ?? null;
}

export function videoDeEvento(data: MatchVideoResponse | undefined, eventId: string | null | undefined): MatchVideo | null {
  if (!data?.available || !eventId) return null;
  return data.items.find((i) => i.calendar_event_id === eventId) ?? null;
}
