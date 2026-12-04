/** Alta y edición de proveedor. Hoja inferior bajo md, Dialog desde md (HojaAccion). */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { HojaAccion } from '../HojaAccion';
import { validarProveedor, type Errores, type Proveedor } from './porPagarModel';
import type { DatosProveedor } from './usePorPagar';

const Err = ({ msg }: { msg?: string }) => (msg ? <p className="mt-1 text-xs text-destructive">{msg}</p> : null);

export interface ProveedorSheetProps {
  abierta: boolean;
  onAbiertaChange: (v: boolean) => void;
  /** Sin proveedor = alta. Se monta con `key` por proveedor para que el formulario nazca con sus datos. */
  proveedor?: Proveedor | null;
  guardando: boolean;
  onGuardar: (datos: DatosProveedor, alTerminar: () => void) => void;
}

export function ProveedorSheet({ abierta, onAbiertaChange, proveedor, guardando, onGuardar }: ProveedorSheetProps) {
  const [nombre, setNombre] = useState(proveedor?.name ?? '');
  const [nit, setNit] = useState(proveedor?.nit ?? '');
  const [contacto, setContacto] = useState(proveedor?.contact_name ?? '');
  const [email, setEmail] = useState(proveedor?.email ?? '');
  const [telefono, setTelefono] = useState(proveedor?.phone ?? '');
  const [errores, setErrores] = useState<Errores>({});

  const enviar = () => {
    const e = validarProveedor({ nombre, nit, email, telefono });
    setErrores(e);
    if (Object.keys(e).length) return;
    onGuardar({ nombre, nit, contacto, email, telefono }, () => {
      if (!proveedor) { setNombre(''); setNit(''); setContacto(''); setEmail(''); setTelefono(''); }
      onAbiertaChange(false);
    });
  };

  return (
    <HojaAccion
      abierta={abierta}
      onAbiertaChange={onAbiertaChange}
      titulo={proveedor ? 'Editar proveedor' : 'Nuevo proveedor'}
      descripcion="Datos del proveedor."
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
        <div className="grid gap-2">
          <Label htmlFor="prov-nombre">Nombre <span className="text-destructive">*</span></Label>
          <Input id="prov-nombre" className="h-11" value={nombre} onChange={(e) => setNombre(e.target.value)} aria-invalid={!!errores.nombre} />
          <Err msg={errores.nombre} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="prov-nit">NIT o cédula</Label>
            <Input id="prov-nit" className="h-11" inputMode="numeric" value={nit} onChange={(e) => setNit(e.target.value)} aria-invalid={!!errores.nit} />
            <Err msg={errores.nit} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="prov-tel">Teléfono</Label>
            <Input id="prov-tel" className="h-11" inputMode="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} aria-invalid={!!errores.telefono} />
            <Err msg={errores.telefono} />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="prov-contacto">Contacto</Label>
            <Input id="prov-contacto" className="h-11" value={contacto} onChange={(e) => setContacto(e.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="prov-email">Correo</Label>
            <Input id="prov-email" className="h-11" type="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!errores.email} />
            <Err msg={errores.email} />
          </div>
        </div>
      </div>
    </HojaAccion>
  );
}
