/**
 * «Calificación»: cortes ALTO / BAJO (R8), fórmula del % físico (R1) y si la
 * familia ve el informe. bateria_guardar_ajustes. No recalcula lo ya cerrado.
 */
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import * as cfg from '@/lib/bateria/configuracion';
import type { Bateria } from '@/lib/bateria/types';
import { numeroDe } from './configuracionModel';
import { Aviso, ListaErrores, SoloLectura } from './partes';

const pctTexto = (f: number) => String(Math.round(Number(f) * 1000) / 10);

export function SeccionCalificacion({ bateria, soloLectura, onGuardado }: {
  bateria: Bateria; soloLectura: boolean; onGuardado: () => void;
}) {
  const [alto, setAlto] = useState(pctTexto(bateria.corte_alto));
  const [bajo, setBajo] = useState(pctTexto(bateria.corte_bajo));
  const [formula, setFormula] = useState<Bateria['formula_fisico']>(bateria.formula_fisico);
  const [familia, setFamilia] = useState(bateria.visible_familia);
  const [errores, setErrores] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    setAlto(pctTexto(bateria.corte_alto));
    setBajo(pctTexto(bateria.corte_bajo));
    setFormula(bateria.formula_fisico);
    setFamilia(bateria.visible_familia);
    setErrores([]);
  }, [bateria]);

  async function guardar() {
    const a = (numeroDe(alto) ?? NaN) / 100;
    const b = (numeroDe(bajo) ?? NaN) / 100;
    const e = cfg.validarCortes(a, b);
    setErrores(e);
    if (e.length) return;
    setGuardando(true);
    try {
      await cfg.guardarAjustes(bateria.id, { corte_alto: a, corte_bajo: b, formula_fisico: formula, visible_familia: familia });
      toast.success('Calificación guardada. Aplica a lo que se anote o se cierre desde ahora.');
      onGuardado();
    } catch (err) {
      setErrores([cfg.mensajeDeError(err)]);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-5">
      {soloLectura && <SoloLectura />}
      <fieldset disabled={soloLectura} className="space-y-5">
        <div className="space-y-2">
          <p className="font-medium">Cortes de la calificación</p>
          <p className="text-sm text-muted-foreground">
            Se usan para cada prueba técnica, para el % técnico y para el % físico. Lo que llega al corte de ALTO es ALTO;
            lo que queda por debajo del de BAJO es BAJO; lo del medio es MEDIO.
          </p>
          <div className="grid max-w-md grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="corte-alto">ALTO desde (%)</Label>
              <Input id="corte-alto" inputMode="decimal" value={alto} onChange={(e) => setAlto(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="corte-bajo">BAJO por debajo de (%)</Label>
              <Input id="corte-bajo" inputMode="decimal" value={bajo} onChange={(e) => setBajo(e.target.value)} />
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <p className="font-medium">Cómo se calcula el % físico</p>
          <RadioGroup value={formula} onValueChange={(v) => setFormula(v as Bateria['formula_fisico'])} className="gap-2">
            {([
              ['con_nivel', 'Solo las pruebas con nivel (recomendado)', 'ALTO vale 3, MEDIO 2 y BAJO 1. Se divide entre 3 × las pruebas que tuvieron nivel. Una prueba «Sin baremo» para su edad no cuenta y no lo castiga.'],
              ['fija', 'Todas las pruebas físicas de su posición', 'Se divide entre 3 × todas las pruebas físicas que le tocan, tengan baremo o no. Un niño sin baremo en alguna prueba queda más bajo.'],
            ] as const).map(([v, titulo, texto]) => (
              <Label key={v} htmlFor={`formula-${v}`} className={cn('flex cursor-pointer items-start gap-3 rounded-xl border p-3 font-normal', formula === v && 'border-primary bg-primary/5')}>
                <RadioGroupItem id={`formula-${v}`} value={v} className="mt-1" />
                <span className="space-y-0.5">
                  <span className="block font-medium">{titulo}</span>
                  <span className="block text-sm text-muted-foreground">{texto}</span>
                </span>
              </Label>
            ))}
          </RadioGroup>
          <Aviso titulo="Ajuste de SportMaps (R1)">
            <p>
              Recomendamos «solo las pruebas con nivel»: con la fórmula fija (÷ 15), un niño de 10 años queda castigado
              por pruebas que a su edad no tienen baremo. Ejemplo: 1 ALTO, 3 MEDIO y 1 BAJO = 10 de 15 = 67 %.
            </p>
          </Aviso>
        </div>

        <div className="flex items-start justify-between gap-4 rounded-xl border p-3">
          <div className="space-y-0.5">
            <Label htmlFor="visible-familia" className="font-medium">La familia ve el informe</Label>
            <p className="text-sm text-muted-foreground">Solo los resultados cerrados, y se puede descargar en PDF.</p>
          </div>
          <Switch id="visible-familia" checked={familia} onCheckedChange={setFamilia} />
        </div>
      </fieldset>

      <ListaErrores errores={errores} />
      {!soloLectura && (
        <div className="flex justify-end">
          <Button onClick={() => void guardar()} disabled={guardando}>
            {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Guardar calificación
          </Button>
        </div>
      )}
    </div>
  );
}
