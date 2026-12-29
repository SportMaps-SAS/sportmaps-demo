/**
 * El informe individual trae la asistencia a la jornada (`bateria_asistencias`).
 * Base en memoria; datos de ejemplo, nunca reales.
 */
import { describe, expect, it } from 'vitest';
import { armarInformeResultado } from './bateria-informe.service';

type Fila = Record<string, any>;

const ESCUELA = 'e0000000-0000-4000-8000-000000000001';
const BAT = 'b0000000-0000-4000-8000-000000000001';
const JOR = 'a1000000-0000-4000-8000-000000000001';
const RES = 'c1000000-0000-4000-8000-000000000001';
const ASP = 'd0000000-0000-4000-8000-000000000001';
const DEP = 'f0000000-0000-4000-8000-000000000001';

function fakeDb(tablas: Record<string, Fila[]>, falla: string[] = []) {
    const campo = (f: Fila, c: string) => {
        const [col, sub] = c.split('->>');
        return sub ? f[col]?.[sub] : f[c];
    };
    return {
        from(tabla: string) {
            if (falla.includes(tabla)) throw new Error(`sin acceso a ${tabla}`);
            let filas = [...(tablas[tabla] ?? [])];
            const b: any = {
                select() { return b; },
                eq(c: string, v: any) { filas = filas.filter((f) => campo(f, c) === v); return b; },
                neq(c: string, v: any) { filas = filas.filter((f) => campo(f, c) !== v); return b; },
                in(c: string, vs: any[]) { filas = filas.filter((f) => vs.includes(campo(f, c))); return b; },
                lt(c: string, v: any) { filas = filas.filter((f) => campo(f, c) < v); return b; },
                order() { return b; },
                limit(n: number) { filas = filas.slice(0, n); return b; },
                maybeSingle() { return Promise.resolve({ data: filas[0] ?? null, error: null }); },
                then(ok: any, ko: any) { return Promise.resolve({ data: filas, error: null }).then(ok, ko); },
            };
            return b;
        },
    };
}

function base(sujeto: { st: string; sid: string } = { st: 'aspirante', sid: ASP }): Record<string, Fila[]> {
    return {
        bateria_aspirantes: [{ id: ASP, school_id: ESCUELA, jornada_id: JOR, nombre: 'Mariana Ejemplo', convertido_a: null }],
        bateria_resultados: [{
            id: RES, jornada_id: JOR, school_id: ESCUELA, subject_type: sujeto.st, subject_id: sujeto.sid, posicion_key: null,
            edad: 14, categoria: 'U15', fecha_prueba: '2026-12-05', pct_tecnico: 0.7, calif_tecnico: 'medio',
            pct_fisico: 0.8, calif_fisico: 'alto', resumen: {}, observacion_general: null, estado: 'cerrado',
            cerrado_por: null, cerrado_en: '2026-12-06T15:00:00Z',
        }],
        bateria_jornadas: [{ id: JOR, school_id: ESCUELA, bateria_id: BAT, nombre: 'Convocatoria Suba', tipo: 'convocatoria', temporada: 2027, fecha_inicio: '2026-12-01', fecha_fin: null }],
        bateria_definiciones: [{ id: BAT, nombre: 'Evaluación técnica y física', sport_key: 'voleibol', visible_familia: true }],
        bateria_pruebas: [{ bateria_id: BAT, clave: 'saque', nombre: 'Saque', grupo: 'tecnica', calculo: 'conteo', unidad: '%', aplica_a: null, orden: 1, activo: true }],
        bateria_mediciones: [{ resultado_id: RES, prueba_clave: 'saque', valor: 0.7, derivado: null, nivel: 'medio' }],
        ficha_jugador_posiciones: [],
        bateria_asistencias: [],
    };
}

describe('asistencia en el informe individual', () => {
    it('sin marcar → null', async () => {
        const inf = await armarInformeResultado(fakeDb(base()), RES, { soloVisibleFamilia: true });
        expect(inf).not.toBeNull();
        expect(inf!.asistencia).toBeNull();
    });

    it('asistió / no asistió', async () => {
        for (const asistio of [true, false]) {
            const t = base();
            t.bateria_asistencias = [{ jornada_id: JOR, subject_type: 'aspirante', subject_id: ASP, asistio }];
            const inf = await armarInformeResultado(fakeDb(t), RES, { soloVisibleFamilia: true });
            expect(inf!.asistencia).toEqual({ asistio });
        }
    });

    it('la de otra jornada no cuenta', async () => {
        const t = base();
        t.bateria_asistencias = [{ jornada_id: 'otra', subject_type: 'aspirante', subject_id: ASP, asistio: true }];
        const inf = await armarInformeResultado(fakeDb(t), RES, { soloVisibleFamilia: true });
        expect(inf!.asistencia).toBeNull();
    });

    it('admitido: vale la asistencia que se marcó cuando era aspirante', async () => {
        const t = base({ st: 'unregistered', sid: DEP });
        t.bateria_aspirantes[0].convertido_a = { subject_type: 'unregistered', subject_id: DEP };
        t.bateria_asistencias = [{ jornada_id: JOR, subject_type: 'aspirante', subject_id: ASP, asistio: true }];
        const inf = await armarInformeResultado(fakeDb(t), RES, { soloVisibleFamilia: true });
        expect(inf!.asistencia).toEqual({ asistio: true });
    });

    it('días de prueba: los días distintos con mediciones, en orden', async () => {
        const t = base();
        t.bateria_mediciones = [
            { resultado_id: RES, prueba_clave: 'saque', valor: 0.7, derivado: null, nivel: 'medio', fecha: '2026-12-17' },
            { resultado_id: RES, prueba_clave: 'ataque', valor: 0.8, derivado: null, nivel: 'alto', fecha: '2026-12-16' },
            { resultado_id: RES, prueba_clave: 'defensa', valor: 0.3, derivado: null, nivel: 'bajo', fecha: '2026-12-17' },
            { resultado_id: 'otro', prueba_clave: 'saque', valor: 0.1, derivado: null, nivel: 'bajo', fecha: '2026-12-01' },
        ];
        const inf = await armarInformeResultado(fakeDb(t), RES, { soloVisibleFamilia: true });
        expect(inf!.dias_de_prueba).toEqual(['2026-12-16', '2026-12-17']);
    });

    it('si la asistencia no se puede leer, el informe sale igual', async () => {
        const inf = await armarInformeResultado(fakeDb(base(), ['bateria_asistencias']), RES, { soloVisibleFamilia: true });
        expect(inf).not.toBeNull();
        expect(inf!.asistencia).toBeNull();
    });
});
