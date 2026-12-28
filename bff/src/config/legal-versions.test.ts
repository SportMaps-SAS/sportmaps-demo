/**
 * Paridad frontend <-> BFF de la versión legal vigente. Si alguien sube la versión
 * en un lado y olvida el otro, el BFF rechazaría (409) a todo el que acepte.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LEGAL_DOCS, LEGAL_VERSIONS } from './legal-versions';

const FRONT = resolve(__dirname, '../../../frontend/src/lib/legalVersions.ts');

/** Lee `clave: 'valor'` dentro del bloque `export const <nombre>` del archivo del frontend. */
function bloque(src: string, nombre: string): Record<string, string> {
    const m = src.match(new RegExp(`export const ${nombre}[^=]*=\\s*\\{([^}]*)\\}`));
    if (!m) throw new Error(`No encontré ${nombre} en legalVersions.ts del frontend`);
    const out: Record<string, string> = {};
    for (const par of m[1].matchAll(/(\w+)\s*:\s*'([^']*)'/g)) out[par[1]] = par[2];
    return out;
}

describe('paridad de versiones legales', () => {
    const src = readFileSync(FRONT, 'utf8');

    it('el frontend declara las mismas versiones que el BFF', () => {
        expect(bloque(src, 'LEGAL_VERSIONS')).toEqual(LEGAL_VERSIONS);
    });

    it('el frontend declara los mismos documentos que el BFF', () => {
        const docs = [...src.matchAll(/LEGAL_DOCS\s*=\s*\[([^\]]*)\]/g)][0]?.[1] ?? '';
        const listados = [...docs.matchAll(/'(\w+)'/g)].map((x) => x[1]);
        expect(listados).toEqual([...LEGAL_DOCS]);
    });

    it('toda versión tiene el formato que exige el CHECK de la tabla', () => {
        for (const v of Object.values(LEGAL_VERSIONS)) expect(v).toMatch(/^[0-9]+\.[0-9]+$/);
    });
});
