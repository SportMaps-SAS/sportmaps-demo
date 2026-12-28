/**
 * «Pegar desde Excel»: el admin copia la tabla del baremo (Edad desde | H mín |
 * H máx | M mín | M máx, un bloque por prueba) y la pega. Se previsualiza ANTES de
 * guardar; las pruebas pegadas se reemplazan completas y las demás quedan igual.
 */
import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import * as cfg from '@/lib/bateria/configuracion';
import type { Baremo, Prueba } from '@/lib/bateria/types';
import { textoTramo } from './configuracionModel';
import { Aviso, ListaErrores } from './partes';

export function PegarBaremoDialog({ abierto, bateriaId, pruebas, baremos, pruebaInicial, onCerrar, onGuardado }: {
  abierto: boolean; bateriaId: string; pruebas: Prueba[]; baremos: Baremo[]; pruebaInicial: string | null;
  onCerrar: () => void; onGuardado: () => void;
}) {
  const [elegidas, setElegidas] = useState<string[]>(pruebaInicial ? [pruebaInicial] : []);
  const [fuente, setFuente] = useState('');
  const [texto, setTexto] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null);

  // Las columnas siguen el orden de la batería.
  const ordenadas = useMemo(() => pruebas.filter((p) => elegidas.includes(p.clave)), [pruebas, elegidas]);
  const leido = useMemo(
    () => (texto.trim() ? cfg.parsearBaremoPegado(texto, { pruebas: ordenadas.map((p) => ({ clave: p.clave, nombre: p.nombre })), fuente }) : null),
    [texto, fuente, ordenadas],
  );
  const combinado = leido ? cfg.combinarBaremo(baremos, leido.filas, leido.pruebas) : [];
  const solapes = leido && !leido.errores.length ? cfg.solapesBaremo(combinado) : [];
  const errores = leido ? [...leido.errores, ...solapes] : [];
  const puedeGuardar = !!leido && leido.filas.length > 0 && errores.length === 0;
  const nombreDe = (k: string) => pruebas.find((p) => p.clave === k)?.nombre ?? k;

  async function guardar() {
    if (!leido) return;
    setGuardando(true);
    setErrorGuardar(null);
    try {
      const n = await cfg.cargarBaremo(bateriaId, combinado);
      toast.success(`Baremo guardado (${n} rangos).`);
      setTexto('');
      onGuardado();
    } catch (e) {
      setErrorGuardar(cfg.mensajeDeError(e));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Dialog open={abierto} onOpenChange={(v) => { if (!v) onCerrar(); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Pegar el baremo desde Excel</DialogTitle>
          <DialogDescription>
            Copia en Excel las columnas «Edad desde | H mín | H máx | M mín | M máx» (un bloque de 4 columnas por prueba) y pégalas aquí.
            H = hombres, M = mujeres. Celda vacía = sin baremo para esa edad.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label>Pruebas que pegas (en el orden de las columnas)</Label>
          <div className="flex flex-wrap gap-2">
            {pruebas.map((p) => (
              <label key={p.clave} className="flex min-h-touch items-center gap-2 rounded-lg border px-3 text-sm">
                <Checkbox
                  checked={elegidas.includes(p.clave)}
                  onCheckedChange={(v) => setElegidas(v === true ? [...elegidas, p.clave] : elegidas.filter((k) => k !== p.clave))}
                />
                {p.nombre}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Si la primera fila trae el nombre de cada prueba encima de su bloque, se usa ese nombre.</p>
        </div>

        <div className="space-y-1">
          <Label htmlFor="baremo-fuente">Fuente</Label>
          <Input id="baremo-fuente" value={fuente} maxLength={400} placeholder="Por ejemplo: PROESP-Br 2021, tabla del club" onChange={(e) => setFuente(e.target.value)} />
        </div>

        <div className="space-y-1">
          <Label htmlFor="baremo-texto">Tabla</Label>
          <Textarea
            id="baremo-texto"
            rows={8}
            className="font-mono text-xs"
            placeholder={'Edad desde\tH mín\tH máx\tM mín\tM máx\n11\t27\t37\t24\t33\n12\t29\t39\t25\t34'}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
          />
        </div>

        <ListaErrores errores={errores} />
        {errorGuardar && <ListaErrores errores={[errorGuardar]} />}

        {leido && leido.filas.length > 0 && (
          <div className="space-y-2">
            <Aviso>
              <p>
                Se leyeron {leido.filas.length} rangos de {leido.pruebas.map(nombreDe).join(', ')}. Al guardar reemplazan
                todo el baremo de {leido.pruebas.length === 1 ? 'esa prueba' : 'esas pruebas'}; las demás no cambian.
              </p>
            </Aviso>
            <div className="max-h-64 overflow-auto rounded-xl border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted text-left">
                  <tr>
                    <th className="px-3 py-2 font-medium">Prueba</th>
                    <th className="px-3 py-2 font-medium">Edad</th>
                    <th className="px-3 py-2 font-medium">Sexo</th>
                    <th className="px-3 py-2 text-right font-medium">MEDIO</th>
                  </tr>
                </thead>
                <tbody>
                  {leido.filas.map((f, i) => (
                    <tr key={i} className="border-t">
                      <td className="px-3 py-1.5">{nombreDe(f.prueba_clave)}</td>
                      <td className="px-3 py-1.5">{textoTramo(f.edad_min, f.edad_max)}</td>
                      <td className="px-3 py-1.5">{f.sexo === 'M' ? 'Hombres' : 'Mujeres'}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{f.medio_min}–{f.medio_max}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>Cancelar</Button>
          <Button disabled={!puedeGuardar || guardando} onClick={() => void guardar()}>
            {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Guardar baremo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
