import { describe, expect, it, vi } from 'vitest';
import {
    armarCorreo, dentroDeHorario, DepsSilencio, escuelasConLatidoVivo, evaluarEsperado, horaColombiaNum,
    runSilencioMarcaciones, silencioMarcacionesActivo, ventanasSemanales,
} from './silencio-marcaciones.job';

// Domingo 13-dic-2026 10:40 COT = 15:40 UTC. Martes 8-dic 15:00 COT = 20:00 UTC.
const COT = (iso: string) => new Date(`${iso}-05:00`).getTime();
const MARTES_3PM = COT('2026-12-08T15:00:00');

const ESC = 'esc-dreamers';
const vivo = (ahora: number, min = 1) => new Date(ahora - min * 60_000).toISOString();

function deps(over: Partial<DepsSilencio> = {}, ahora = MARTES_3PM): { d: DepsSilencio; enviar: ReturnType<typeof vi.fn> } {
    const enviar = vi.fn(async () => 'enviado' as const);
    const d: DepsSilencio = {
        dispositivosActivos: async () => [
            { school_id: ESC, device_name: 'LECTOR ENTRADA', last_seen_at: vivo(ahora) },
            { school_id: ESC, device_name: 'LECTOR SALIDA', last_seen_at: vivo(ahora, 2) },
        ],
        escuelasConEventos: async () => new Set(),            // calladas
        ultimoEvento: async () => new Date(ahora - 30 * 3600_000).toISOString(),
        conteoEventos: async () => 12,                         // base histórica alta
        nombresDeEscuelas: async (ids) => new Map(ids.map((i) => [i, 'Dreamers Gymnastics'])),
        enviar,
        ...over,
    };
    return { d, enviar };
}

describe('puras', () => {
    it('hora de Colombia y horario operativo (06:00–21:59)', () => {
        expect(horaColombiaNum(COT('2026-12-08T05:59:00'))).toBe(5);
        expect(dentroDeHorario(COT('2026-12-08T05:59:00'))).toBe(false);
        expect(dentroDeHorario(COT('2026-12-08T06:00:00'))).toBe(true);
        expect(dentroDeHorario(COT('2026-12-08T21:59:00'))).toBe(true);
        expect(dentroDeHorario(COT('2026-12-08T22:00:00'))).toBe(false);
        expect(dentroDeHorario(COT('2026-12-08T03:00:00'))).toBe(false);
    });

    it('latido vivo: solo lectores con last_seen_at ≤ 15 min; agrupa por escuela', () => {
        const ahora = MARTES_3PM;
        const m = escuelasConLatidoVivo([
            { school_id: 'a', device_name: 'E', last_seen_at: vivo(ahora, 5) },
            { school_id: 'a', device_name: 'S', last_seen_at: vivo(ahora, 40) },   // caído, no cuenta
            { school_id: 'b', device_name: 'E', last_seen_at: vivo(ahora, 16) },   // caído
            { school_id: 'c', device_name: 'E', last_seen_at: null },              // nunca reportó
        ], ahora);
        expect([...m.keys()]).toEqual(['a']);
        expect(m.get('a')).toEqual(['E']);
    });

    it('ventanas: 4 franjas de 3 h con el mismo día y hora, 7, 14, 21 y 28 días atrás', () => {
        const v = ventanasSemanales(MARTES_3PM);
        expect(v).toHaveLength(4);
        v.forEach((w, i) => {
            const hasta = new Date(w.hasta).getTime();
            expect(MARTES_3PM - hasta).toBe((i + 1) * 7 * 24 * 3600_000);
            expect(hasta - new Date(w.desde).getTime()).toBe(3 * 3600_000);
            expect(new Date(hasta - 5 * 3600_000).getUTCDay()).toBe(2);           // siempre martes
            expect(new Date(hasta - 5 * 3600_000).getUTCHours()).toBe(15);        // siempre las 3 p. m.
        });
    });

    it('esperado: exige promedio ≥ 5 y ≥ 2 semanas con actividad', () => {
        expect(evaluarEsperado([12, 10, 9, 14]).esperaActividad).toBe(true);
        expect(evaluarEsperado([0, 0, 0, 0]).esperaActividad).toBe(false);          // franja muerta (noche, domingo)
        expect(evaluarEsperado([20, 0, 0, 0]).esperaActividad).toBe(false);         // un solo día suelto
        expect(evaluarEsperado([2, 1, 3, 2]).esperaActividad).toBe(false);          // poco movimiento
        expect(evaluarEsperado([10, 10, 0, 0]).esperaActividad).toBe(true);         // 2 semanas, promedio 5
        expect(evaluarEsperado([]).esperaActividad).toBe(false);
    });

    it('kill-switch y entorno', () => {
        expect(silencioMarcacionesActivo({ NODE_ENV: 'production' } as any)).toBe(true);
        expect(silencioMarcacionesActivo({ NODE_ENV: 'production', DISABLE_SILENCIO_MARCACIONES: 'true' } as any)).toBe(false);
        expect(silencioMarcacionesActivo({ NODE_ENV: 'development' } as any)).toBe(false);
        expect(silencioMarcacionesActivo({ NODE_ENV: 'development', SILENCIO_MARCACIONES_FUERA_DE_PROD: 'true' } as any)).toBe(true);
    });

    it('el correo nombra la escuela, los lectores, lo esperado y cómo revisar', () => {
        const c = armarCorreo({
            schoolId: ESC, nombre: 'Dreamers Gymnastics', dispositivos: ['LECTOR ENTRADA'],
            ultimoEventoIso: COT('2026-12-02T18:03:21') ? new Date(COT('2026-12-02T18:03:21')).toISOString() : null,
            esperado: { promedio: 11.25, semanasConActividad: 4, esperaActividad: true },
        }, MARTES_3PM);
        expect(c.asunto).toContain('Dreamers Gymnastics');
        const todo = c.texto.join(' ');
        expect(todo).toContain('LECTOR ENTRADA');
        expect(todo).toContain('11.3');
        expect(todo).toContain('la última fue el 2 de dic');
        expect(todo).toContain('bridge_supervisor.log');
        expect(todo).toContain('403');
        expect(c.html).toContain('<li>');
    });

    it('el correo sin ninguna marcación previa lo dice', () => {
        const c = armarCorreo({ schoolId: ESC, nombre: 'X', dispositivos: ['E'], ultimoEventoIso: null, esperado: { promedio: 6, semanasConActividad: 3, esperaActividad: true } }, MARTES_3PM);
        expect(c.texto[0]).toContain('no hay ninguna registrada');
    });
});

describe('runSilencioMarcaciones', () => {
    it('EL CASO: latido vivo + 3 h sin marcaciones + base histórica alta → avisa una vez', async () => {
        const { d, enviar } = deps();
        const r = await runSilencioMarcaciones({ ahora: MARTES_3PM, deps: d });
        expect(r).toEqual({ revisadas: 1, silenciosas: 1, enviados: 1 });
        expect(enviar).toHaveBeenCalledTimes(1);
        const arg = (enviar.mock.calls as any[][])[0][0];
        expect(arg.schoolId).toBe(ESC);
        // Martes 8-dic, 15:00 COT → bloque 2 (12-17)
        expect(arg.clave).toBe(`silencio-marcaciones:${ESC}:${arg.clave.split(':')[2]}:2`);
        expect(arg.asunto).toContain('Dreamers Gymnastics');
    });

    it('con marcaciones recientes NO avisa y no consulta la base histórica', async () => {
        const conteo = vi.fn(async () => 99);
        const { d, enviar } = deps({ escuelasConEventos: async (ids) => new Set(ids), conteoEventos: conteo });
        const r = await runSilencioMarcaciones({ ahora: MARTES_3PM, deps: d });
        expect(r).toEqual({ revisadas: 1, silenciosas: 0, enviados: 0 });
        expect(enviar).not.toHaveBeenCalled();
        expect(conteo).not.toHaveBeenCalled();
    });

    it('lectores CAÍDOS no se tratan aquí (ya avisan alert_offline_access_devices y el puente)', async () => {
        const { d, enviar } = deps({
            dispositivosActivos: async () => [{ school_id: ESC, device_name: 'E', last_seen_at: vivo(MARTES_3PM, 60) }],
        });
        expect(await runSilencioMarcaciones({ ahora: MARTES_3PM, deps: d })).toEqual({ revisadas: 0, silenciosas: 0, enviados: 0 });
        expect(enviar).not.toHaveBeenCalled();
    });

    it('franja que normalmente está muerta (noche/domingo/poco movimiento) NO avisa', async () => {
        const { d, enviar } = deps({ conteoEventos: async () => 1 });
        const r = await runSilencioMarcaciones({ ahora: MARTES_3PM, deps: d });
        expect(r).toEqual({ revisadas: 1, silenciosas: 0, enviados: 0 });
        expect(enviar).not.toHaveBeenCalled();
    });

    it('fuera de horario (22:00–05:59 COT) no hace ni una consulta', async () => {
        const noche = COT('2026-12-08T23:30:00');
        const dispositivos = vi.fn(async () => []);
        const { d, enviar } = deps({ dispositivosActivos: dispositivos }, noche);
        expect(await runSilencioMarcaciones({ ahora: noche, deps: d })).toEqual({ revisadas: 0, silenciosas: 0, enviados: 0 });
        expect(dispositivos).not.toHaveBeenCalled();
        expect(enviar).not.toHaveBeenCalled();
    });

    it('escuelas demo o de pruebas no entran (nombresDeEscuelas no las devuelve)', async () => {
        const { d, enviar } = deps({ nombresDeEscuelas: async () => new Map() });
        expect(await runSilencioMarcaciones({ ahora: MARTES_3PM, deps: d })).toEqual({ revisadas: 0, silenciosas: 0, enviados: 0 });
        expect(enviar).not.toHaveBeenCalled();
    });

    it('envío duplicado (otro BFF ya lo mandó) cuenta como silenciosa pero no como enviado', async () => {
        const { d } = deps({ enviar: async () => 'duplicado' as const });
        expect(await runSilencioMarcaciones({ ahora: MARTES_3PM, deps: d })).toEqual({ revisadas: 1, silenciosas: 1, enviados: 0 });
    });

    it('varias escuelas: solo avisa por las calladas, con una consulta de marcaciones recientes para todas', async () => {
        const reciente = vi.fn(async (_ids: string[]) => new Set(['sana']));
        const { d, enviar } = deps({
            dispositivosActivos: async () => [
                { school_id: 'sana', device_name: 'E', last_seen_at: vivo(MARTES_3PM) },
                { school_id: 'callada', device_name: 'E', last_seen_at: vivo(MARTES_3PM) },
            ],
            escuelasConEventos: reciente,
        });
        const r = await runSilencioMarcaciones({ ahora: MARTES_3PM, deps: d });
        expect(reciente).toHaveBeenCalledTimes(1);
        expect(r).toEqual({ revisadas: 2, silenciosas: 1, enviados: 1 });
        expect(((enviar.mock.calls as any[][])[0][0]).schoolId).toBe('callada');
    });

    it('el bloque de 6 h cambia la clave: el mismo silencio vuelve a avisar 6 h después', async () => {
        const tarde = COT('2026-12-08T19:00:00');   // bloque 3 (18-23)
        const { d, enviar } = deps({}, tarde);
        await runSilencioMarcaciones({ ahora: tarde, deps: d });
        expect(((enviar.mock.calls as any[][])[0][0]).clave.endsWith(':3')).toBe(true);
    });
});
