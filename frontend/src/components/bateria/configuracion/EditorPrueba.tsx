/**
 * Hoja para editar UNA prueba: nombre, grupo, tipo de cálculo (explicado en
 * palabras simples), datos a anotar, total, unidad, posiciones e instructivo.
 * Valida en vivo con las mismas reglas que los CHECK de la base.
 */
import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import {
  CALCULOS, exigeTotal, GRUPOS, MAX_CAMPOS, UNIDADES, validarPrueba, type PruebaPayload,
} from '@/lib/bateria/configuracion';
import type { CampoPrueba, GrupoPrueba, Posicion, TipoCalculo } from '@/lib/bateria/types';
import {
  cambiarCalculo, ETIQUETA_GRUPO, EXPLICACION_CALCULO, numeroDe, sugerirClave, textoDe,
} from './configuracionModel';
import { Aviso, ListaErrores } from './partes';

const SIN_REF = '__sin_ref__';

export function EditorPrueba({ prueba, otras, posiciones, claveEditable, soloLectura, onListo, onCerrar }: {
  prueba: PruebaPayload | null;
  /** Las demás pruebas de la batería (para la referencia y para no repetir clave). */
  otras: PruebaPayload[];
  posiciones: Posicion[];
  /** La clave solo se cambia en una prueba que todavía no está guardada. */
  claveEditable: boolean;
  soloLectura: boolean;
  onListo: (p: PruebaPayload) => void;
  onCerrar: () => void;
}) {
  const [p, setP] = useState<PruebaPayload | null>(prueba);
  useEffect(() => setP(prueba), [prueba]);

  const errores = useMemo(() => {
    if (!p) return [];
    const e = validarPrueba(p);
    if (otras.some((o) => o.clave === p.clave)) e.push('Ya hay otra prueba con esa clave.');
    if (p.reglas?.ref && !otras.some((o) => o.clave === p.reglas?.ref)) e.push('La prueba contra la que se resta ya no está en la batería.');
    return e;
  }, [p, otras]);

  if (!p) return null;
  const set = (cambios: Partial<PruebaPayload>) => setP((x) => (x ? { ...x, ...cambios } : x));
  const setCampo = (i: number, cambios: Partial<CampoPrueba>) =>
    set({ campos: p.campos.map((c, k) => (k === i ? { ...c, ...cambios } : c)) });
  const usaPeso = p.calculo === 'calidad_ponderada';
  const usaZona = exigeTotal(p.calculo);
  const usaRef = p.calculo === 'medida' || p.calculo === 'diferencia';
  const zonas = [...new Set(p.campos.map((c) => c.grupo).filter((g): g is string => !!g))];
  const explicacion = EXPLICACION_CALCULO[p.calculo];
  const aplica = p.aplica_a ?? [];

  function togglePosicion(key: string, on: boolean) {
    const base = aplica.length ? aplica : [];
    const nueva = on ? [...new Set([...base, key])] : base.filter((k) => k !== key);
    // Todas marcadas = todos (null): así la base no la ve como cambio.
    set({ aplica_a: nueva.length === 0 || nueva.length === posiciones.length ? null : nueva });
  }

  function setLimiteZona(zona: string, valor: number | null) {
    const grupos = { ...(p!.reglas?.grupos ?? {}) };
    if (valor === null) delete grupos[zona];
    else grupos[zona] = valor;
    set({ reglas: { ...(p!.reglas ?? {}), grupos } });
  }

  return (
    <Sheet open={!!prueba} onOpenChange={(v) => { if (!v) onCerrar(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{soloLectura ? p.nombre : 'Editar prueba'}</SheetTitle>
          <SheetDescription>Lo que el entrenador ve y anota en cancha.</SheetDescription>
        </SheetHeader>

        <fieldset disabled={soloLectura} className="mt-4 space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="pr-nombre">Nombre</Label>
              <Input
                id="pr-nombre"
                value={p.nombre}
                maxLength={80}
                onChange={(e) => set(claveEditable
                  ? { nombre: e.target.value, clave: sugerirClave(e.target.value, otras.map((o) => o.clave)) }
                  : { nombre: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pr-clave">Clave interna</Label>
              <Input
                id="pr-clave"
                value={p.clave}
                disabled={!claveEditable || soloLectura}
                onChange={(e) => set({ clave: e.target.value.toLowerCase() })}
                className="font-mono"
              />
              {!claveEditable && <p className="text-xs text-muted-foreground">La clave no cambia en una prueba guardada: une sus resultados entre jornadas.</p>}
            </div>
            <div className="space-y-1">
              <Label>Grupo</Label>
              <Select value={p.grupo} onValueChange={(v) => set({ grupo: v as GrupoPrueba })}>
                <SelectTrigger aria-label="Grupo"><SelectValue /></SelectTrigger>
                <SelectContent>{GRUPOS.map((g) => <SelectItem key={g} value={g}>{ETIQUETA_GRUPO[g]}</SelectItem>)}</SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Técnica: suma al % técnico. Física: nivel por baremo y suma al % físico. Medida: sin nivel, solo progreso.
              </p>
            </div>
            <div className="space-y-1">
              <Label>Unidad</Label>
              <Select value={p.unidad} onValueChange={(v) => set({ unidad: v as PruebaPayload['unidad'] })}>
                <SelectTrigger aria-label="Unidad"><SelectValue /></SelectTrigger>
                <SelectContent>{UNIDADES.map((u) => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label>Tipo de cálculo</Label>
            <Select value={p.calculo} onValueChange={(v) => setP(cambiarCalculo(p, v as TipoCalculo))}>
              <SelectTrigger aria-label="Tipo de cálculo"><SelectValue /></SelectTrigger>
              <SelectContent>{CALCULOS.map((c) => <SelectItem key={c} value={c}>{EXPLICACION_CALCULO[c].titulo}</SelectItem>)}</SelectContent>
            </Select>
            <Aviso>
              <p>{explicacion.texto}</p>
              <p className="text-muted-foreground">Ejemplo: {explicacion.ejemplo}</p>
            </Aviso>
            <div className="grid gap-3 sm:grid-cols-2">
              {exigeTotal(p.calculo) && (
                <div className="space-y-1">
                  <Label htmlFor="pr-total">Total de intentos</Label>
                  <Input
                    id="pr-total"
                    inputMode="decimal"
                    value={textoDe(p.total)}
                    onChange={(e) => set({ total: numeroDe(e.target.value) })}
                  />
                </div>
              )}
              {usaRef && (
                <div className="space-y-1">
                  <Label>{p.calculo === 'diferencia' ? 'Se resta contra' : 'Restar contra (opcional)'}</Label>
                  <Select
                    value={p.reglas?.ref ?? SIN_REF}
                    onValueChange={(v) => {
                      const reglas = { ...(p.reglas ?? {}) };
                      if (v === SIN_REF) delete reglas.ref; else reglas.ref = v;
                      set({ reglas });
                    }}
                  >
                    <SelectTrigger aria-label="Prueba de referencia"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SIN_REF}>Ninguna</SelectItem>
                      {otras.map((o) => <SelectItem key={o.clave} value={o.clave}>{o.nombre}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Datos que se anotan</Label>
              <Button
                type="button" size="sm" variant="outline" className="gap-1"
                disabled={p.campos.length >= MAX_CAMPOS}
                onClick={() => set({ campos: [...p.campos, { clave: `dato_${p.campos.length + 1}`, etiqueta: '', max: undefined, ...(usaPeso ? { peso: 1 } : {}) }] })}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> Dato
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Hasta {MAX_CAMPOS}. Lo malo no se anota: sale solo. {usaPeso && 'Peso 1 = perfecto, 0,5 = a medias.'}
            </p>
            <ul className="space-y-2">
              {p.campos.map((c, i) => (
                <li key={i} className="grid grid-cols-2 gap-2 rounded-xl border p-2 sm:grid-cols-[1fr_1.5fr_4.5rem_4.5rem_4.5rem_4.5rem_auto]">
                  <Input aria-label="Clave del dato" className="font-mono" value={c.clave} onChange={(e) => setCampo(i, { clave: e.target.value.toLowerCase() })} />
                  <Input aria-label="Etiqueta" placeholder="Etiqueta" value={c.etiqueta ?? ''} onChange={(e) => setCampo(i, { etiqueta: e.target.value })} />
                  <Input aria-label="Mínimo" placeholder="Mín" inputMode="decimal" value={textoDe(c.min)} onChange={(e) => setCampo(i, { min: numeroDe(e.target.value) ?? undefined })} />
                  <Input aria-label="Máximo" placeholder="Máx" inputMode="decimal" value={textoDe(c.max)} onChange={(e) => setCampo(i, { max: numeroDe(e.target.value) ?? undefined })} />
                  {usaPeso ? (
                    <Input aria-label="Peso" placeholder="Peso" inputMode="decimal" value={textoDe(c.peso)} onChange={(e) => setCampo(i, { peso: numeroDe(e.target.value) ?? undefined })} />
                  ) : <span className="hidden sm:block" />}
                  {usaZona ? (
                    <Input aria-label="Zona" placeholder="Zona" value={c.grupo ?? ''} onChange={(e) => setCampo(i, { grupo: e.target.value || undefined })} />
                  ) : <span className="hidden sm:block" />}
                  <Button
                    type="button" size="icon" variant="ghost" aria-label="Quitar dato"
                    disabled={p.campos.length <= 1}
                    onClick={() => set({ campos: p.campos.filter((_, k) => k !== i) })}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
            {usaZona && zonas.length > 0 && (
              <div className="space-y-1 rounded-xl border p-3">
                <p className="text-sm font-medium">Intentos por zona</p>
                <p className="text-xs text-muted-foreground">Si lo pones, lo anotado en esa zona no puede pasar ese número (por ejemplo, dentro + cerca ≤ 7).</p>
                <div className="flex flex-wrap gap-3">
                  {zonas.map((z) => (
                    <label key={z} className="flex items-center gap-2 text-sm">
                      <span className="font-mono">{z}</span>
                      <Input
                        className="w-20" inputMode="numeric"
                        value={textoDe(p.reglas?.grupos?.[z])}
                        onChange={(e) => setLimiteZona(z, numeroDe(e.target.value))}
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>

          {posiciones.length > 0 && (
            <div className="space-y-2">
              <Label>Posiciones que la hacen</Label>
              <p className="text-xs text-muted-foreground">Sin ninguna marcada (o todas), la hacen todos.</p>
              <div className="flex flex-wrap gap-3">
                {posiciones.map((pos) => (
                  <label key={pos.position_key} className="flex min-h-touch items-center gap-2 rounded-lg border px-3 text-sm">
                    <Checkbox
                      checked={aplica.length === 0 || aplica.includes(pos.position_key)}
                      onCheckedChange={(v) => {
                        if (aplica.length === 0) {
                          // Desde «todos»: desmarcar una deja a las demás.
                          const resto = posiciones.map((x) => x.position_key).filter((k) => k !== pos.position_key);
                          if (v !== true) set({ aplica_a: resto.length ? resto : null });
                          return;
                        }
                        togglePosicion(pos.position_key, v === true);
                      }}
                    />
                    {pos.nombre}
                  </label>
                ))}
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {posiciones
                  .filter((pos) => aplica.length === 0 || aplica.includes(pos.position_key))
                  .map((pos) => (
                    <div key={pos.position_key} className="space-y-1">
                      <Label htmlFor={`pp-${pos.position_key}`} className="text-xs">Nota para {pos.nombre} (opcional)</Label>
                      <Input
                        id={`pp-${pos.position_key}`}
                        placeholder="Por ejemplo: desde zona 4"
                        value={p.por_posicion?.[pos.position_key] ?? ''}
                        onChange={(e) => {
                          const pp = { ...(p.por_posicion ?? {}) };
                          if (e.target.value) pp[pos.position_key] = e.target.value; else delete pp[pos.position_key];
                          set({ por_posicion: pp });
                        }}
                      />
                    </div>
                  ))}
              </div>
            </div>
          )}

          <div className="space-y-1">
            <Label htmlFor="pr-instructivo">Instructivo</Label>
            <Textarea
              id="pr-instructivo"
              rows={5}
              maxLength={4000}
              value={p.instructivo ?? ''}
              placeholder="Cómo se monta y cómo se cuenta. El entrenador lo abre en cancha con un toque."
              onChange={(e) => set({ instructivo: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="pr-montaje">Dibujo del montaje (enlace a la imagen, opcional)</Label>
            <Input id="pr-montaje" value={p.montaje_url ?? ''} maxLength={500} onChange={(e) => set({ montaje_url: e.target.value })} />
          </div>
        </fieldset>

        {!soloLectura && <ListaErrores errores={errores} className="mt-4" />}

        <SheetFooter className="mt-6 gap-2">
          <Button variant="outline" onClick={onCerrar}>{soloLectura ? 'Cerrar' : 'Cancelar'}</Button>
          {!soloLectura && (
            <Button disabled={errores.length > 0} onClick={() => onListo(p)}>Listo</Button>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
