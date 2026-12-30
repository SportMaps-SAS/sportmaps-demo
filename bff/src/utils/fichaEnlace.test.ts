/** Token firmado del enlace de descarga de la ficha. Puro. */
import { describe, expect, it } from 'vitest';
import { crearToken, enmascararCorreo, leerToken, VIGENCIA_ENLACE_DIAS } from './fichaEnlace';

const ENV = { SUPABASE_SERVICE_ROLE_KEY: 'llave-de-prueba-1' } as NodeJS.ProcessEnv;
const OTRO = { SUPABASE_SERVICE_ROLE_KEY: 'llave-de-prueba-2' } as NodeJS.ProcessEnv;
const S = 'd0000000-0000-4000-8000-000000000001';
const E = 'e0000000-0000-4000-8000-000000000001';
const P = 'b0000000-0000-4000-8000-000000000001';
const AHORA = new Date('2026-12-30T15:00:00Z');
const carga = { t: 'child' as const, s: S, e: E, p: P, m: true };

describe('crearToken / leerToken', () => {
    it('ida y vuelta: devuelve la carga y vence a los 7 días', () => {
        const { token, vence } = crearToken(carga, AHORA, ENV);
        expect(vence.getTime() - AHORA.getTime()).toBe(VIGENCIA_ENLACE_DIAS * 86_400_000);
        expect(leerToken(token, AHORA, ENV)).toMatchObject({ ...carga, x: Math.floor(vence.getTime() / 1000) });
    });

    it('periodo null (el más reciente) y media oculta viajan tal cual', () => {
        const { token } = crearToken({ ...carga, p: null, m: false }, AHORA, ENV);
        expect(leerToken(token, AHORA, ENV)).toMatchObject({ p: null, m: false });
    });

    it('vencido → null (justo al vencer ya no sirve)', () => {
        const { token, vence } = crearToken(carga, AHORA, ENV);
        expect(leerToken(token, new Date(vence.getTime() - 1000), ENV)).not.toBeNull();
        expect(leerToken(token, vence, ENV)).toBeNull();
        expect(leerToken(token, new Date(vence.getTime() + 86_400_000), ENV)).toBeNull();
    });

    it('con otra llave no vale', () => {
        const { token } = crearToken(carga, AHORA, ENV);
        expect(leerToken(token, AHORA, OTRO)).toBeNull();
    });

    it('si se cambia la carga (otro deportista, otro vencimiento) la firma no cuadra', () => {
        const { token } = crearToken(carga, AHORA, ENV);
        const [cuerpo, mac] = token.split('.');
        const c = JSON.parse(Buffer.from(cuerpo, 'base64url').toString());
        for (const cambio of [{ s: 'd0000000-0000-4000-8000-000000000002' }, { x: c.x + 999_999 }, { m: !c.m }]) {
            const falso = Buffer.from(JSON.stringify({ ...c, ...cambio })).toString('base64url');
            expect(leerToken(`${falso}.${mac}`, AHORA, ENV)).toBeNull();
        }
    });

    it('basura, vacío, partes de más o largo excesivo → null, sin lanzar', () => {
        for (const t of ['', 'abc', 'a.b.c', '.', 'a.', '.b', 'x'.repeat(700), '%%%.%%%']) {
            expect(leerToken(t, AHORA, ENV)).toBeNull();
        }
        expect(leerToken(undefined as unknown as string, AHORA, ENV)).toBeNull();
    });

    it('una carga firmada pero con datos inválidos (id que no es uuid, tipo raro) se rechaza', () => {
        const { token } = crearToken({ ...carga, s: 'no-es-uuid' }, AHORA, ENV);
        expect(leerToken(token, AHORA, ENV)).toBeNull();
        const raro = crearToken({ ...carga, t: 'robot' as never }, AHORA, ENV).token;
        expect(leerToken(raro, AHORA, ENV)).toBeNull();
    });

    it('sin clave de servicio no firma (no se emite un enlace falsificable)', () => {
        expect(() => crearToken(carga, AHORA, {} as NodeJS.ProcessEnv)).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
    });
});

describe('enmascararCorreo', () => {
    it('deja solo la primera letra y el dominio', () => {
        expect(enmascararCorreo('mateo.herrera@correo.com')).toBe('m***@correo.com');
    });
    it('algo que no es un correo no se devuelve', () => {
        expect(enmascararCorreo('sin-arroba')).toBe('***');
        expect(enmascararCorreo('')).toBe('***');
    });
});
