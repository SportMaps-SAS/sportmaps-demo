/**
 * «Recibir la ficha en PDF» para la familia (U5). No descarga: pide que le llegue por correo un enlace que
 * vence, y solo si está al día. Si está en mora lo dice con claridad en vez de dejar un botón que falla.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { consultarEnvio, mensajeEnvio, pedirEnvio, TEXTO_NO_AL_DIA, textoEnviado } from '@/lib/ficha/envioApi';
import type { SubjectType } from '@/lib/ficha/types';

export function BotonRecibirFicha({ subjectType, subjectId, schoolId, periodoId }: {
  subjectType: SubjectType; subjectId: string; schoolId: string; periodoId?: string | null;
}) {
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState<string | null>(null);
  const estado = useQuery({
    queryKey: ['ficha-envio', subjectType, subjectId, schoolId],
    queryFn: () => consultarEnvio(subjectType, subjectId, schoolId),
    staleTime: 60_000,
    retry: false,
  });

  // Mientras carga, si falla o si no aplica (personal del club) no se pinta nada.
  if (!estado.data || !estado.data.aplica) return null;

  if (!estado.data.puede_recibir) {
    return <p className="text-xs text-muted-foreground" role="note">{TEXTO_NO_AL_DIA}</p>;
  }
  if (enviado) return <p className="text-xs text-muted-foreground" role="status">{enviado}</p>;

  const enviar = async () => {
    setEnviando(true);
    try {
      const r = await pedirEnvio(subjectType, subjectId, schoolId, periodoId);
      const texto = textoEnviado(r);
      setEnviado(texto);
      toast.success(texto);
    } catch (e) {
      toast.error(mensajeEnvio(e));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Button type="button" variant="outline" size="sm" className="gap-2" onClick={enviar} disabled={enviando}
      aria-label="Recibir la ficha en PDF por correo">
      {enviando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Mail className="h-4 w-4" aria-hidden="true" />}
      Recibir por correo
    </Button>
  );
}
