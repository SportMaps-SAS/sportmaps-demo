/**
 * Botones de PDF de la ficha (U5). Solo staff: la familia no descarga (le llega por envío si está al día).
 *  - BotonPdfFicha: la ficha del deportista (el borrador sale con marca de agua).
 *  - BotonResumenEquipo: el resumen del equipo; solo la administración (el BFF lo hace cumplir).
 */
import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { descargarPdf, mensajePdf, nombreArchivoPdf, rutaPdfCategoria, rutaPdfFicha } from '@/lib/ficha/pdfApi';
import type { SubjectType } from '@/lib/ficha/types';

function useBajada(ruta: string, archivo: string) {
  const [bajando, setBajando] = useState(false);
  const bajar = async () => {
    setBajando(true);
    try {
      await descargarPdf(ruta, archivo);
    } catch (e) {
      toast.error(mensajePdf(e));
    } finally {
      setBajando(false);
    }
  };
  return { bajando, bajar };
}

function Boton({ texto, bajando, onClick, etiqueta }: { texto: string; bajando: boolean; onClick: () => void; etiqueta: string }) {
  return (
    <Button type="button" variant="outline" size="sm" className="gap-2" onClick={onClick} disabled={bajando} aria-label={etiqueta}>
      {bajando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
      {texto}
    </Button>
  );
}

export function BotonPdfFicha({ subjectType, subjectId, schoolId, periodoId, nombre, periodo }: {
  subjectType: SubjectType; subjectId: string; schoolId: string; periodoId?: string | null; nombre: string; periodo?: string | null;
}) {
  const { bajando, bajar } = useBajada(rutaPdfFicha(subjectType, subjectId, schoolId, periodoId), nombreArchivoPdf('ficha', nombre, periodo));
  return <Boton texto="Descargar PDF" etiqueta={`Descargar la ficha de ${nombre} en PDF`} bajando={bajando} onClick={bajar} />;
}

export function BotonResumenEquipo({ periodoId, schoolId, equipo, periodo }: {
  periodoId: string; schoolId: string; equipo?: string | null; periodo?: string | null;
}) {
  const { bajando, bajar } = useBajada(rutaPdfCategoria(periodoId, schoolId), nombreArchivoPdf('resumen', equipo, periodo));
  return <Boton texto="Resumen del equipo (PDF)" etiqueta="Descargar el resumen del equipo en PDF" bajando={bajando} onClick={bajar} />;
}
