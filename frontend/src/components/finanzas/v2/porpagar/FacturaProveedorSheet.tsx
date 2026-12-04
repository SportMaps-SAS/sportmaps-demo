/** Crear o editar una factura de proveedor (editar solo sin pagos: update_supplier_bill). */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { todayColombia } from '@/lib/dateUtils';
import { HojaAccion } from '../HojaAccion';
import { validarFactura, type Categoria, type Errores, type FacturaProveedor, type Proveedor } from './porPagarModel';
import type { DatosFactura } from './usePorPagar';

const Err = ({ msg }: { msg?: string }) => (msg ? <p className="mt-1 text-xs text-destructive">{msg}</p> : null);
const SIN_CATEGORIA = '__ninguna__';

export interface FacturaProveedorSheetProps {
  abierta: boolean;
  onAbiertaChange: (v: boolean) => void;
  /** Con factura = edición. Se monta con `key` por factura (y por apertura en el alta). */
  factura?: FacturaProveedor | null;
  proveedores: readonly Proveedor[];
  categorias: readonly Categoria[];
  guardando: boolean;
  onGuardar: (datos: DatosFactura, alTerminar: () => void) => void;
}

export function FacturaProveedorSheet({ abierta, onAbiertaChange, factura, proveedores, categorias, guardando, onGuardar }: FacturaProveedorSheetProps) {
  const [proveedorId, setProveedorId] = useState(factura?.supplier_id ?? '');
  const [categoriaId, setCategoriaId] = useState(factura?.category_id ?? '');
  const [numero, setNumero] = useState(factura?.invoice_no ?? '');
  const [monto, setMonto] = useState(factura ? String(Number(factura.amount)) : '');
  const [emision, setEmision] = useState(factura?.issue_date ?? todayColombia());
  const [vence, setVence] = useState(factura?.due_date ?? todayColombia());
  const [notas, setNotas] = useState(factura?.notes ?? '');
  const [errores, setErrores] = useState<Errores>({});

  const enviar = () => {
    const e = validarFactura({ proveedorId, monto, emision, vence });
    setErrores(e);
    if (Object.keys(e).length) return;
    onGuardar({ proveedorId, categoriaId, numero, monto: Number(monto), emision, vence, notas }, () => onAbiertaChange(false));
  };

  return (
    <HojaAccion
      abierta={abierta}
      onAbiertaChange={onAbiertaChange}
      titulo={factura ? 'Editar factura' : 'Nueva factura por pagar'}
      descripcion={factura ? 'Solo se puede editar mientras no tenga pagos registrados.' : 'Una factura que le debes a un proveedor.'}
      pie={
        <>
          <Button type="button" variant="outline" className="h-touch" onClick={() => onAbiertaChange(false)} disabled={guardando}>Cancelar</Button>
          <Button type="button" className="h-touch" onClick={enviar} disabled={guardando}>
            {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />} {factura ? 'Guardar cambios' : 'Guardar'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 py-2">
        <div className="grid gap-2">
          <Label>Proveedor <span className="text-destructive">*</span></Label>
          <Select value={proveedorId} onValueChange={setProveedorId}>
            <SelectTrigger className="h-11" aria-label="Proveedor" aria-invalid={!!errores.proveedor}><SelectValue placeholder="Elige el proveedor" /></SelectTrigger>
            <SelectContent>{proveedores.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
          </Select>
          <Err msg={errores.proveedor} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="fp-numero">Número de factura</Label>
            <Input id="fp-numero" className="h-11" value={numero} onChange={(e) => setNumero(e.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="fp-monto">Monto (COP) <span className="text-destructive">*</span></Label>
            <Input id="fp-monto" className="h-11" type="number" inputMode="numeric" min="1" value={monto} onChange={(e) => setMonto(e.target.value)} aria-invalid={!!errores.monto} />
            <Err msg={errores.monto} />
          </div>
        </div>
        <div className="grid gap-2">
          <Label>Categoría (opcional)</Label>
          <Select value={categoriaId || SIN_CATEGORIA} onValueChange={(v) => setCategoriaId(v === SIN_CATEGORIA ? '' : v)}>
            <SelectTrigger className="h-11" aria-label="Categoría"><SelectValue placeholder="Sin categoría" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={SIN_CATEGORIA}>Sin categoría</SelectItem>
              {categorias.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="fp-emision">Emisión</Label>
            <Input id="fp-emision" className="h-11" type="date" value={emision} onChange={(e) => setEmision(e.target.value)} aria-invalid={!!errores.emision} />
            <Err msg={errores.emision} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="fp-vence">Vence</Label>
            <Input id="fp-vence" className="h-11" type="date" value={vence} onChange={(e) => setVence(e.target.value)} aria-invalid={!!errores.vence} />
            <Err msg={errores.vence} />
          </div>
        </div>
        {factura && (
          <div className="grid gap-2">
            <Label htmlFor="fp-notas">Notas</Label>
            <Textarea id="fp-notas" rows={2} value={notas} onChange={(e) => setNotas(e.target.value)} />
          </div>
        )}
      </div>
    </HojaAccion>
  );
}
