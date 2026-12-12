import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { bffClient, BFFError } from '@/lib/api/bffClient';
import { cargarArticulosDelCatalogo, type ArticuloDeCatalogo } from '@/lib/catalogoDeArticulos';
import { formatCurrency } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';

interface Servicio {
  id: string;
  name: string;
  monthly_amount: number;
  start_month: string;
  end_month: string | null;
  status: 'active' | 'paused' | 'ended';
  ultimo_cobro: { period_year: number; period_month: number } | null;
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const mesCorto = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/**
 * Servicios adicionales mensuales (p. ej. «Coreografía»): un cobro mensual aparte, por
 * deportista, que NO reemplaza su plan ni toca su banco de horas. Lo emite el BFF
 * (POST /api/v1/enrollment-addons) y la base lo repite cada mes. Solo dueño/admin.
 */
export function ServiciosAdicionalesCard({ enrollmentId, schoolId }: { enrollmentId: string; schoolId: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [agregando, setAgregando] = useState(false);
  const [nombre, setNombre] = useState('');
  const [valor, setValor] = useState('');
  const [itemId, setItemId] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [articulos, setArticulos] = useState<readonly ArticuloDeCatalogo[]>([]);
  const queryKey = ['enrollment-addons', enrollmentId];

  useEffect(() => {
    let cancelado = false;
    cargarArticulosDelCatalogo(schoolId).then((items) => { if (!cancelado) setArticulos(items); }).catch(() => undefined);
    return () => { cancelado = true; };
  }, [schoolId]);

  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () => bffClient.get<{ items: Servicio[] }>(`/api/v1/enrollment-addons?enrollment_id=${enrollmentId}`),
  });

  const mensajeDe = (e: unknown, defecto: string) => (e instanceof BFFError ? e.message : defecto);

  const elegirArticulo = (id: string) => {
    setItemId(id);
    const a = articulos.find((x) => x.id === id);
    if (a) { setNombre(a.name); setValor(String(a.price)); }
  };

  const agregar = async () => {
    const monto = Number(valor);
    if (nombre.trim().length < 2 || !Number.isFinite(monto) || monto <= 0) {
      toast({ title: 'Faltan datos', description: 'Pon el nombre y un valor mensual mayor a 0.', variant: 'destructive' });
      return;
    }
    setGuardando(true);
    try {
      const r = await bffClient.post<{ cobro_emitido: boolean }>('/api/v1/enrollment-addons', {
        enrollment_id: enrollmentId, name: nombre.trim(), monthly_amount: monto,
        ...(itemId ? { merchandise_item_id: itemId } : {}),
      });
      toast({
        title: 'Servicio agregado',
        description: r.cobro_emitido ? 'El cobro de este mes ya quedó creado.' : 'Se cobrará desde su mes de inicio.',
      });
      setAgregando(false); setNombre(''); setValor(''); setItemId('');
      queryClient.invalidateQueries({ queryKey });
    } catch (e) {
      toast({ title: 'No se pudo agregar', description: mensajeDe(e, 'Inténtalo de nuevo'), variant: 'destructive' });
    } finally {
      setGuardando(false);
    }
  };

  const cambiar = async (s: Servicio, cambios: { status?: Servicio['status']; monthly_amount?: number }) => {
    try {
      await bffClient.patch(`/api/v1/enrollment-addons/${s.id}`, cambios);
      queryClient.invalidateQueries({ queryKey });
    } catch (e) {
      toast({ title: 'No se pudo actualizar', description: mensajeDe(e, 'Inténtalo de nuevo'), variant: 'destructive' });
    }
  };

  const cambiarValor = (s: Servicio) => {
    const t = window.prompt(`Nuevo valor mensual de «${s.name}» (aplica desde el próximo cobro):`, String(s.monthly_amount));
    if (t === null) return;
    const n = Number(t.replace(/[^\d.]/g, ''));
    if (!Number.isFinite(n) || n <= 0) { toast({ title: 'Valor inválido', variant: 'destructive' }); return; }
    void cambiar(s, { monthly_amount: n });
  };

  const quitar = (s: Servicio) => {
    if (window.confirm(`¿Quitar «${s.name}»? Los cobros ya creados no se tocan y no se cobrará más.`)) {
      void cambiar(s, { status: 'ended' });
    }
  };

  const items = data?.items ?? [];

  return (
    <div className="space-y-2">
      {isLoading && <p className="text-sm text-muted-foreground">Cargando…</p>}
      {isError && <p className="text-sm text-destructive">No se pudieron cargar los servicios.</p>}
      {!isLoading && !isError && items.length === 0 && !agregando && (
        <p className="text-sm text-muted-foreground italic">Sin servicios adicionales</p>
      )}

      {items.map((s) => (
        <div key={s.id} className="rounded-md border p-3 text-sm space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{s.name}</span>
            <Badge variant={s.status === 'active' ? 'default' : 'secondary'}>
              {s.status === 'active' ? 'Activo' : 'Pausado'}
            </Badge>
          </div>
          <p className="text-muted-foreground">
            {formatCurrency(Number(s.monthly_amount))} al mes · desde {mesCorto(s.start_month)}
            {s.end_month ? ` hasta ${mesCorto(s.end_month)}` : ''}
            {s.ultimo_cobro ? ` · último cobro ${MESES[s.ultimo_cobro.period_month - 1]} ${s.ultimo_cobro.period_year}` : ''}
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" variant="outline" className="h-7" onClick={() => cambiarValor(s)}>Cambiar valor</Button>
            <Button size="sm" variant="outline" className="h-7"
              onClick={() => cambiar(s, { status: s.status === 'active' ? 'paused' : 'active' })}>
              {s.status === 'active' ? 'Pausar' : 'Reactivar'}
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-destructive" onClick={() => quitar(s)}>Quitar</Button>
          </div>
        </div>
      ))}

      {agregando ? (
        <div className="rounded-md border p-3 space-y-2">
          {articulos.length > 0 && (
            <select
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
              value={itemId}
              onChange={(e) => elegirArticulo(e.target.value)}
              aria-label="Artículo del catálogo"
            >
              <option value="">Escribir a mano (sin artículo del catálogo)</option>
              {articulos.map((a) => <option key={a.id} value={a.id}>{a.name} — {formatCurrency(a.price)}</option>)}
            </select>
          )}
          <Input placeholder="Nombre (ej. Coreografía)" value={nombre} maxLength={80}
            onChange={(e) => setNombre(e.target.value)} />
          <Input placeholder="Valor mensual" inputMode="numeric" value={valor}
            onChange={(e) => setValor(e.target.value.replace(/[^\d]/g, ''))} />
          <p className="text-xs text-muted-foreground">
            Se cobra cada mes junto a su mensualidad, sin recargo por mora, y no toca su plan ni su banco de horas.
          </p>
          <div className="flex gap-2">
            <Button size="sm" onClick={agregar} disabled={guardando}>{guardando ? 'Guardando…' : 'Agregar'}</Button>
            <Button size="sm" variant="ghost" onClick={() => setAgregando(false)} disabled={guardando}>Cancelar</Button>
          </div>
        </div>
      ) : (
        <Button size="sm" variant="outline" className="h-8" onClick={() => setAgregando(true)}>
          <Plus className="w-3.5 h-3.5 mr-1" /> Agregar servicio
        </Button>
      )}
    </div>
  );
}
