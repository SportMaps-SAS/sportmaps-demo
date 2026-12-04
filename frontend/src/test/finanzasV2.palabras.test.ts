/**
 * Paquete G · vocabulario único y trampas de dinero en el código V2 (spec finanzas-v2-front §2.6, §2.3, §2.5, §6.1).
 *
 * Busca, en el TEXTO VISIBLE (literales de cadena y texto JSX; sin comentarios) de
 * `components/finanzas/v2/**` y `lib/finanzas/**`:
 *   1. términos prohibidos del vocabulario único (`PALABRAS_PROHIBIDAS`);
 * y en el CÓDIGO de esas mismas carpetas:
 *   2. `?? 0` (un monto que sale de un cero inventado cuando la red falla);
 *   3. `toISOString().slice(0, 10)` / `.split('T')[0]` (fecha UTC: el bug de las 7 p.m. en Bogotá);
 *   4. `size="sm"` / `h-7` en componentes V2 (objetivo táctil < 44 px, §2.5).
 * Los `*.test.*` no se revisan (pueden citar el término para probar que no aparece).
 * Excepción puntual y justificada: comentario `palabras-lint: ok` en la MISMA línea.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { PALABRAS_PROHIBIDAS } from '@/lib/finanzas/palabras';

const SRC = resolve(__dirname, '..');
const CARPETAS = ['components/finanzas/v2', 'lib/finanzas'];
const CARPETA_COMPONENTES = 'components/finanzas/v2';

function listar(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const nombre of readdirSync(dir)) {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) out.push(...listar(ruta));
    else if (/\.(ts|tsx)$/.test(nombre) && !/\.test\.(ts|tsx)$/.test(nombre)) out.push(ruta);
  }
  return out;
}

/** Quita comentarios de bloque y de línea (sin romper `https://` dentro de cadenas). */
export function sinComentarios(codigo: string): string {
  return codigo
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`\x5c])\/\/[^\n]*/g, '$1');
}

/** Texto visible aproximado: literales de cadena + texto entre etiquetas JSX. */
export function textoVisible(codigo: string): string[] {
  const limpio = sinComentarios(codigo);
  const trozos: string[] = [];
  for (const m of limpio.matchAll(/(['"`])((?:\x5c.|(?!\1)[^\x5c\n])*)\1/g)) {
    // Claves, rutas y clases (`cash-ledger`, `ingreso`, `/dinero?tab=x`) no son texto visible.
    if (!/^[a-z0-9_\-:./?=&#]+$/.test(m[2])) trozos.push(m[2]);
  }
  for (const m of limpio.matchAll(/>([^<>{}\n]*[A-Za-zÁÉÍÓÚáéíóúñÑ][^<>{}\n]*)</g)) trozos.push(m[1]);
  return trozos;
}

interface Hallazgo { archivo: string; linea: number; texto: string; motivo: string }

const archivos = CARPETAS.flatMap((c) => listar(join(SRC, c)));
const rel = (f: string) => relative(SRC, f).split(sep).join('/');

function lineasDe(codigo: string): string[] {
  return sinComentarios(codigo).split('\n');
}

describe('finanzasV2.palabras · el detector funciona (autoprueba)', () => {
  it('textoVisible ignora comentarios y toma cadenas y texto JSX', () => {
    const src = `// Libro de caja en comentario\nconst a = 'Movimientos'; /* Egresos */\nconst b = <p>Por pagar</p>;\nconst u = 'https://x.co/egreso';`;
    const t = textoVisible(src);
    expect(t).toContain('Movimientos');
    expect(t.some((x) => /Por pagar/.test(x))).toBe(true);
    expect(t.join('|')).not.toMatch(/Libro de caja|Egresos(?! )/);
  });

  it('cada término prohibido detecta su ejemplo', () => {
    const ejemplos = ['Libro de caja', 'Egresos', 'CxP', 'Cuentas por pagar', 'Cartera', 'Estado de resultados', 'Eliminar el gasto', 'Cancelar la factura', 'FE', 'Saldar', 'vos'];
    for (const e of ejemplos) {
      expect(PALABRAS_PROHIBIDAS.some((p) => p.patron.test(e)), e).toBe(true);
    }
  });

  it('hay archivos para revisar (lib/finanzas existe)', () => {
    expect(archivos.length).toBeGreaterThan(0);
  });
});

describe('finanzasV2.palabras · vocabulario único en el texto visible (§2.6)', () => {
  it('ningún texto visible usa un término prohibido', () => {
    const hallazgos: Hallazgo[] = [];
    for (const f of archivos) {
      if (f.split(sep).join('/').endsWith('lib/finanzas/palabras.ts')) continue; // define los prohibidos
      const codigo = readFileSync(f, 'utf8');
      const permitidas = new Set(
        codigo.split('\n').map((l, i) => (l.includes('palabras-lint: ok') ? i : -1)).filter((i) => i >= 0),
      );
      codigo.split('\n').forEach((linea, i) => {
        if (permitidas.has(i)) return;
        for (const t of textoVisible(linea)) {
          for (const p of PALABRAS_PROHIBIDAS) {
            if (p.patron.test(t)) {
              hallazgos.push({ archivo: rel(f), linea: i + 1, texto: t.trim().slice(0, 80), motivo: `usa «${p.usar}»` });
            }
          }
        }
      });
    }
    expect(hallazgos, JSON.stringify(hallazgos, null, 2)).toEqual([]);
  });
});

describe('finanzasV2.palabras · trampas de código en dinero (§2.3, §2.4, §2.5)', () => {
  const recorrer = (regla: RegExp, soloComponentes = false): Hallazgo[] => {
    const out: Hallazgo[] = [];
    for (const f of archivos) {
      if (soloComponentes && !rel(f).startsWith(CARPETA_COMPONENTES)) continue;
      const original = readFileSync(f, 'utf8').split('\n');
      lineasDe(readFileSync(f, 'utf8')).forEach((l, i) => {
        if (original[i]?.includes('palabras-lint: ok')) return;
        if (regla.test(l)) out.push({ archivo: rel(f), linea: i + 1, texto: l.trim().slice(0, 100), motivo: '' });
      });
    }
    return out;
  };

  it('no hay `?? 0` (un monto de red nunca se inventa en cero)', () => {
    // `.length ?? 0` es un conteo de filas, no un monto: se exime. Todo lo demás se anota
    // con `palabras-lint: ok` (y la razón) o se resuelve con <MoneyState>.
    const h = recorrer(/(?<!\.length\s)(?<!\.length)\s*\?\?\s*0(?![\d.])/);
    expect(h, 'Usa <MoneyState>: children solo recibe datos reales.\n' + JSON.stringify(h, null, 2)).toEqual([]);
  });

  it('no hay fecha UTC: toISOString().slice(0,10) / split("T")[0] (usar todayColombia / dayToLocalDate)', () => {
    const h = recorrer(/toISOString\(\)\s*\.\s*(slice|substring|substr)\(\s*0\s*,\s*\d+\s*\)|toISOString\(\)\s*\.\s*split\(\s*['"]T['"]\s*\)\s*\[\s*0\s*\]/);
    expect(h, JSON.stringify(h, null, 2)).toEqual([]);
  });

  it('los componentes V2 no usan size="sm" ni h-7 (objetivo táctil >= 44 px)', () => {
    const h = recorrer(/size=["']sm["']|size:\s*['"]sm['"]|<[Bb]utton[^>]*\bh-7\b/, true);
    expect(h, JSON.stringify(h, null, 2)).toEqual([]);
  });
});
