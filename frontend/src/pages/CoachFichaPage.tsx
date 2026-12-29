/**
 * «Calificar el progreso» — editor del entrenador de la ficha del deportista (U4).
 * Plan: docs/specs/ficha-y-progreso-unificado.md.
 */
import { ClipboardCheck } from 'lucide-react';
import { CalificarProgreso } from '@/components/ficha/editor/CalificarProgreso';

export default function CoachFichaPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-4 sm:px-6">
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <ClipboardCheck className="h-6 w-6 text-primary" aria-hidden="true" /> Calificar el progreso
        </h1>
        <p className="text-sm text-muted-foreground">
          Pon la nota de cada atributo, cuenta qué hace bien y qué mejorar, y firma. La familia lo ve en la ficha de su hijo.
        </p>
      </header>
      <CalificarProgreso />
    </div>
  );
}
