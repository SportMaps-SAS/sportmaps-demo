/** Alta y edición de empleado. El padre lo monta con `key` (por empleado, o por apertura en el alta). */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { HojaAccion } from '../HojaAccion';
import { TIPOS_CONTRATO, validarEmpleado, type DatosEmpleado, type Empleado, type Errores, type TipoContrato } from './nominaModel';

const Err = ({ msg }: { msg?: string }) => (msg ? <p className="mt-1 text-xs text-destructive">{msg}</p> : null);

export interface EmpleadoSheetProps {
  abierta: boolean;
  onAbiertaChange: (v: boolean) => void;
  empleado?: Empleado | null;
  guardando: boolean;
  onGuardar: (datos: DatosEmpleado, alTerminar: () => void) => void;
}

export function EmpleadoSheet({ abierta, onAbiertaChange, empleado, guardando, onGuardar }: EmpleadoSheetProps) {
  const [nombre, setNombre] = useState(empleado?.full_name ?? '');
  const [documento, setDocumento] = useState(empleado?.document_id ?? '');
  const [contrato, setContrato] = useState<TipoContrato>((empleado?.contract_type as TipoContrato) ?? 'indefinido');
  const [salario, setSalario] = useState(empleado ? String(Number(empleado.base_salary)) : '');
  const [auxilio, setAuxilio] = useState(empleado?.transport_aid_eligible ?? true);
  const [arl, setArl] = useState(String(empleado?.arl_class ?? 1));
  const [eps, setEps] = useState(empleado?.eps ?? '');
  const [afp, setAfp] = useState(empleado?.afp ?? '');
  const [errores, setErrores] = useState<Errores>({});

  const enviar = () => {
    const datos: DatosEmpleado = { nombre, documento, contrato, salario, auxilio, arl, eps, afp };
    const e = validarEmpleado(datos);
    setErrores(e);
    if (Object.keys(e).length) return;
    onGuardar(datos, () => onAbiertaChange(false));
  };

  return (
    <HojaAccion
      abierta={abierta}
      onAbiertaChange={onAbiertaChange}
      titulo={empleado ? 'Editar empleado' : 'Nuevo empleado'}
      descripcion="Contrato laboral para la nómina."
      pie={
        <>
          <Button type="button" variant="outline" className="h-touch" onClick={() => onAbiertaChange(false)} disabled={guardando}>Cancelar</Button>
          <Button type="button" className="h-touch" onClick={enviar} disabled={guardando}>
            {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />} Guardar
          </Button>
        </>
      }
    >
      <div className="grid gap-4 py-2">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="emp-nombre">Nombre <span className="text-destructive">*</span></Label>
            <Input id="emp-nombre" className="h-11" value={nombre} onChange={(e) => setNombre(e.target.value)} aria-invalid={!!errores.nombre} />
            <Err msg={errores.nombre} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="emp-doc">Documento <span className="text-destructive">*</span></Label>
            <Input id="emp-doc" className="h-11" inputMode="numeric" value={documento} onChange={(e) => setDocumento(e.target.value)} aria-invalid={!!errores.documento} />
            <Err msg={errores.documento} />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label>Tipo de contrato</Label>
            <Select value={contrato} onValueChange={(v) => setContrato(v as TipoContrato)}>
              <SelectTrigger className="h-11" aria-label="Tipo de contrato"><SelectValue /></SelectTrigger>
              <SelectContent>{TIPOS_CONTRATO.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="emp-salario">Salario base (COP) <span className="text-destructive">*</span></Label>
            <Input id="emp-salario" className="h-11" type="number" inputMode="numeric" min="0" value={salario} onChange={(e) => setSalario(e.target.value)} aria-invalid={!!errores.salario} />
            <Err msg={errores.salario} />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label>Clase de riesgo ARL</Label>
            <Select value={arl} onValueChange={setArl}>
              <SelectTrigger className="h-11" aria-label="Clase de riesgo ARL"><SelectValue /></SelectTrigger>
              <SelectContent>{[1, 2, 3, 4, 5].map((n) => <SelectItem key={n} value={String(n)}>Clase {n}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="flex min-h-touch items-center gap-2 sm:pt-6">
            <Switch id="emp-aux" checked={auxilio} onCheckedChange={setAuxilio} />
            <Label htmlFor="emp-aux" className="text-sm font-normal">Aplica auxilio de transporte</Label>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="emp-eps">EPS (opcional)</Label>
            <Input id="emp-eps" className="h-11" value={eps} onChange={(e) => setEps(e.target.value)} aria-invalid={!!errores.eps} />
            <Err msg={errores.eps} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="emp-afp">AFP (opcional)</Label>
            <Input id="emp-afp" className="h-11" value={afp} onChange={(e) => setAfp(e.target.value)} aria-invalid={!!errores.afp} />
            <Err msg={errores.afp} />
          </div>
        </div>
      </div>
    </HojaAccion>
  );
}
