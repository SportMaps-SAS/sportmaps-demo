import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PALABRAS_PROHIBIDAS, terminosProhibidosEn } from './palabras';

describe('palabras prohibidas', () => {
  it('detecta cada término del vocabulario viejo', () => {
    expect(terminosProhibidosEn('Libro de caja')).toHaveLength(1);
    expect(terminosProhibidosEn('Egresos del mes')).toHaveLength(1);
    expect(terminosProhibidosEn('Cuentas por pagar')).toHaveLength(1);
    expect(terminosProhibidosEn('Cancelar la deuda')).toHaveLength(1);
    expect(terminosProhibidosEn('Eliminar gasto')).toHaveLength(1);
    expect(terminosProhibidosEn('Enviar FE')).toHaveLength(1);
  });
  it('deja pasar el vocabulario nuevo y «Cancelar» a secas (cerrar un diálogo)', () => {
    for (const ok of ['Movimientos', 'Gasto', 'Ingreso', 'Resultado del mes', 'Por pagar', 'Anular gasto', 'Factura electrónica', 'Cancelar', 'Pagar $1.250.000']) {
      expect(terminosProhibidosEn(ok), ok).toHaveLength(0);
    }
  });
  it('cada término propone qué usar', () => {
    for (const t of PALABRAS_PROHIBIDAS) expect(t.usar.length).toBeGreaterThan(0);
  });
});

/** Texto visible aproximado: literales entre comillas y texto JSX (>…<). */
function textoVisible(src: string): string[] {
  const sinComentarios = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const sinImports = sinComentarios.replace(/^\s*(import|export)\s.*from\s+['"].*['"];?\s*$/gm, '');
  const out: string[] = [];
  for (const m of sinImports.matchAll(/'([^'\n]{3,})'|"([^"\n]{3,})"|`([^`]{3,})`|>([^<>{}\n]{3,})</g)) {
    out.push(m[1] ?? m[2] ?? m[3] ?? m[4]);
  }
  return out;
}

function archivos(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return archivos(p);
    return /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
  });
}

describe('components/finanzas/v2/** no usa el vocabulario viejo', () => {
  const base = join(__dirname, '..', '..', 'components', 'finanzas', 'v2');
  it('ningún texto visible contiene términos prohibidos', () => {
    const fallos: string[] = [];
    for (const f of archivos(base)) {
      for (const t of textoVisible(readFileSync(f, 'utf8'))) {
        for (const p of terminosProhibidosEn(t)) fallos.push(`${f.split('v2')[1]}: «${t.trim()}» → usar «${p.usar}»`);
      }
    }
    expect(fallos).toEqual([]);
  });
});
