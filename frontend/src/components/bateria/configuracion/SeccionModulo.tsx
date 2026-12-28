/** «Módulo»: encender o apagar la batería en la escuela (bateria_habilitar, solo admin). */
import { useState } from 'react';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Section } from '@/components/parent/v2/hijos/parts';
import * as cfg from '@/lib/bateria/configuracion';

export function SeccionModulo({ schoolId, habilitada, esAdmin, onCambio }: {
  schoolId: string; habilitada: boolean | null; esAdmin: boolean; onCambio: () => void;
}) {
  const [guardando, setGuardando] = useState(false);

  async function cambiar(valor: boolean) {
    setGuardando(true);
    try {
      await cfg.habilitar(schoolId, valor);
      toast.success(valor ? 'Pruebas encendidas en la escuela.' : 'Pruebas apagadas. Lo anotado no se borra.');
      onCambio();
    } catch (e) {
      toast.error(cfg.mensajeDeError(e));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Section title="Módulo">
      <div className="flex items-start justify-between gap-4 px-4 pb-4 pt-2">
        <div className="space-y-1 text-sm">
          <Label htmlFor="bateria-habilitada" className="text-sm font-medium">Pruebas técnicas y físicas</Label>
          <p className="text-muted-foreground">
            {habilitada === null
              ? 'No pudimos saber si está encendido.'
              : habilitada
                ? 'Encendido: los entrenadores anotan en cancha y la familia ve el informe cerrado.'
                : 'Apagado: nadie puede anotar. Viene incluido en todos los planes.'}
          </p>
          {!esAdmin && <p className="text-muted-foreground">Lo enciende o apaga un administrador.</p>}
        </div>
        <Switch
          id="bateria-habilitada"
          checked={habilitada === true}
          disabled={!esAdmin || guardando || habilitada === null}
          onCheckedChange={(v) => void cambiar(v)}
          aria-label="Encender las pruebas en la escuela"
        />
      </div>
    </Section>
  );
}
