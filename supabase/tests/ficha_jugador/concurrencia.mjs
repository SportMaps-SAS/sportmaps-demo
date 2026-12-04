// Ficha técnica F1 con concurrencia REAL (docs/specs/ficha-tecnica-global.md §8 F1).
// Dos conexiones a la vez: la primera toma el candado (FOR UPDATE / índice único)
// y lo sostiene un momento; la segunda espera y tiene que ver el estado nuevo.
//
// SOLO el gemelo local (twinClient aborta con otra URL). Prepara con COMMIT lo
// mínimo en Academia Andes del seed (flag, entrenador del equipo Sub-13) porque
// la segunda conexión tiene que verlo, y al final lo DEJA COMO ESTABA.
//
// Correr (gemelo arriba, migración 20261126162436 aplicada en el gemelo):
//   node supabase/tests/ficha_jugador/concurrencia.mjs
import { twinClient } from '../../../scripts/qa-twin/lib.mjs';

const A = '00000000-0000-4000-b000-000000000001';
const A02 = '00000000-0000-4000-a000-000000000002'; // school_admin de Andes
const A03 = '00000000-0000-4000-a000-000000000003'; // coach de Andes
const STAFF_A03 = '4663036e-394b-4f2a-85a5-d8651c901803';
const TEAM_A1 = '1076d0e9-6fae-4dd4-803d-d9c8cabf6394';
const CF1 = '00000000-0000-4000-c000-0000000000f1'; // inscrito en A1 en el seed

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const setup = await twinClient();

/** Una operación en su propia conexión y transacción, como una request de la app. */
async function operacion(etiqueta, sql, params, { sub, sostener = 0, retraso = 0 } = {}) {
    await espera(retraso);
    const c = await twinClient();
    const t0 = Date.now();
    try {
        await c.query('begin');
        await c.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`,
            [JSON.stringify({ role: 'authenticated', sub }), sub]);
        await c.query('set local role authenticated');
        const r = await c.query(sql, params);
        if (sostener) await c.query('select pg_sleep($1)', [sostener / 1000]);
        await c.query('commit');
        return { etiqueta, ok: true, valor: r.rows[0] ? Object.values(r.rows[0])[0] : null, ms: Date.now() - t0 };
    } catch (e) {
        try { await c.query('rollback'); } catch { /* */ }
        return { etiqueta, ok: false, code: e.code, error: e.message, ms: Date.now() - t0 };
    } finally {
        await c.end();
    }
}

const GUARDAR = 'select public.ficha_jugador_guardar_evaluacion($1::jsonb) r';
const FIRMAR = 'select public.ficha_jugador_firmar($1::uuid, $2::int) r';
const payload = (inicio, v = 70) => ({
    school_id: A, team_id: TEAM_A1, subject_type: 'child', subject_id: CF1,
    periodo_tipo: 'trimestre', periodo_inicio: inicio, periodo_fin: inicio.replace(/-01$/, '-28'),
    sport_key: 'futbol', position_key: 'arquero',
    puntajes: ['reflejos', 'juego_aereo', 'mano_a_mano', 'juego_con_pies', 'saque_distribucion', 'ubicacion']
        .map((k) => ({ attr_key: k, puntaje: v })),
});
const unaGanaYLaOtra = (x, y, patron) => (x.ok && !y.ok && patron.test(y.error)) || (y.ok && !x.ok && patron.test(x.error));

const resultados = [];
function caso(id, descripcion, pasa, detalle) {
    resultados.push({ id, pasa });
    console.log(`${pasa ? 'PASA ' : 'FALLA'} ${id} ${descripcion}`);
    if (detalle) console.log('      ', JSON.stringify(detalle));
}

// --- Preparación (COMMIT) ---------------------------------------------------
const flagAntes = (await setup.query('select ficha_tecnica_enabled f from public.school_settings where school_id = $1', [A])).rows[0]?.f;
await setup.query('update public.school_settings set ficha_tecnica_enabled = true where school_id = $1', [A]);
const tc = await setup.query(
    `insert into public.team_coaches (team_id, coach_id, school_id)
     select $1, $2, $3 where not exists (select 1 from public.team_coaches where team_id = $1 and coach_id = $2)
     returning id`, [TEAM_A1, STAFF_A03, A]);
const tcCreado = tc.rows[0]?.id ?? null;
const borrarEvaluaciones = () => setup.query(
    `delete from public.ficha_jugador_evaluaciones where school_id = $1 and subject_type = 'child' and subject_id = $2`, [A, CF1]);
await borrarEvaluaciones();

try {
    // C1: dos creaciones del mismo periodo a la vez → una fila, la otra version_conflict.
    {
        const [x, y] = await Promise.all([
            operacion('crear-coach', GUARDAR, [JSON.stringify(payload('2026-10-01', 70))], { sub: A03, sostener: 2000 }),
            operacion('crear-admin', GUARDAR, [JSON.stringify(payload('2026-10-01', 40))], { sub: A02, retraso: 700 }),
        ]);
        const n = (await setup.query(`select count(*)::int n from public.ficha_jugador_evaluaciones where subject_id = $1 and periodo_inicio = '2026-10-01'`, [CF1])).rows[0].n;
        caso('C1', 'dos creaciones del mismo periodo → una fila, la otra version_conflict',
            unaGanaYLaOtra(x, y, /version_conflict/) && n === 1, { x: x.ok || x.error, y: y.ok || y.error, n });
    }
    const ev = (await setup.query(`select id, version from public.ficha_jugador_evaluaciones where subject_id = $1 and periodo_inicio = '2026-10-01'`, [CF1])).rows[0];

    // C2: dos guardados con la misma versión → uno gana, el otro version_conflict, sin pérdida.
    {
        const [x, y] = await Promise.all([
            operacion('pantalla-1', GUARDAR, [JSON.stringify({ id: ev.id, version: ev.version, fortalezas: 'Pantalla 1' })], { sub: A03, sostener: 2000 }),
            operacion('pantalla-2', GUARDAR, [JSON.stringify({ id: ev.id, version: ev.version, fortalezas: 'Pantalla 2' })], { sub: A02, retraso: 700 }),
        ]);
        const s = (await setup.query('select fortalezas, version from public.ficha_jugador_evaluaciones where id = $1', [ev.id])).rows[0];
        const ganador = x.ok ? 'Pantalla 1' : 'Pantalla 2';
        caso('C2', 'misma versión a la vez → uno gana, el otro version_conflict; queda lo del ganador',
            unaGanaYLaOtra(x, y, /version_conflict/) && s.fortalezas === ganador && s.version === ev.version + 1, { x: x.ok || x.error, y: y.ok || y.error, s });
    }
    const v2 = (await setup.query('select version from public.ficha_jugador_evaluaciones where id = $1', [ev.id])).rows[0].version;

    // C3: doble firma de la misma persona a la vez (doble toque) → una firma, una media.
    {
        const [x, y] = await Promise.all([
            operacion('firma-1', FIRMAR, [ev.id, v2], { sub: A03, sostener: 2000 }),
            operacion('firma-2', FIRMAR, [ev.id, v2], { sub: A03, retraso: 700 }),
        ]);
        const f = (await setup.query('select count(*)::int n from public.ficha_jugador_evaluacion_firmas where evaluacion_id = $1', [ev.id])).rows[0].n;
        const m = (await setup.query('select count(*)::int n from public.ficha_jugador_evaluacion_medias where evaluacion_id = $1', [ev.id])).rows[0].n;
        const primeras = [x, y].filter((r) => r.ok && r.valor?.primera_firma).length;
        caso('C3', 'doble firma simultánea → las dos responden ok, una sola firma y una sola media',
            x.ok && y.ok && f === 1 && m === 1 && primeras === 1, { f, m, primeras, x: x.valor ?? x.error, y: y.valor ?? y.error });
    }

    // C4: dos firmantes distintos a la vez sobre un borrador → uno congela, el otro cosigna.
    {
        const nuevo = await operacion('crear', GUARDAR, [JSON.stringify(payload('2026-07-01', 60))], { sub: A03 });
        const id = nuevo.valor.id;
        const [x, y] = await Promise.all([
            operacion('coach', FIRMAR, [id, 1], { sub: A03, sostener: 2000 }),
            operacion('admin', FIRMAR, [id, 1], { sub: A02, retraso: 700 }),
        ]);
        const f = (await setup.query('select count(*)::int n from public.ficha_jugador_evaluacion_firmas where evaluacion_id = $1', [id])).rows[0].n;
        const m = (await setup.query('select count(*)::int n from public.ficha_jugador_evaluacion_medias where evaluacion_id = $1', [id])).rows[0].n;
        caso('C4', 'dos firmantes a la vez → 2 firmas, 1 media, una sola «primera firma»',
            x.ok && y.ok && f === 2 && m === 1 && [x, y].filter((r) => r.valor?.primera_firma).length === 1, { f, m });
    }

    // C5: guardar contra firmar a la vez → si firma primero, el guardado ve evaluacion_no_editable.
    {
        const nuevo = await operacion('crear', GUARDAR, [JSON.stringify(payload('2026-04-01', 50))], { sub: A03 });
        const id = nuevo.valor.id;
        const [x, y] = await Promise.all([
            operacion('firmar', FIRMAR, [id, 1], { sub: A03, sostener: 2000 }),
            operacion('guardar', GUARDAR, [JSON.stringify({ id, version: 1, fortalezas: 'tarde' })], { sub: A02, retraso: 700 }),
        ]);
        const s = (await setup.query('select status, fortalezas from public.ficha_jugador_evaluaciones where id = $1', [id])).rows[0];
        caso('C5', 'firmar vs guardar a la vez → el guardado tardío no cambia una firmada',
            x.ok && !y.ok && /evaluacion_no_editable/.test(y.error) && s.status === 'firmada' && s.fortalezas !== 'tarde', { y: y.error, s });
    }

    // C6: muchas operaciones cruzadas → sin interbloqueos (40P01).
    {
        const ops = [];
        for (let i = 0; i < 10; i++) {
            const inicio = `2025-${String((i % 4) * 3 + 1).padStart(2, '0')}-01`;
            ops.push(operacion(`op${i}`, GUARDAR, [JSON.stringify(payload(inicio, 50 + i))], { sub: i % 2 ? A02 : A03, retraso: (i * 37) % 120, sostener: 150 }));
        }
        const rs = await Promise.all(ops);
        const deadlocks = rs.filter((r) => r.code === '40P01');
        const filas = (await setup.query(`select count(*)::int n from public.ficha_jugador_evaluaciones where subject_id = $1 and temporada = 2025`, [CF1])).rows[0].n;
        caso('C6', '10 creaciones cruzadas sobre 4 periodos → sin 40P01, 4 filas',
            deadlocks.length === 0 && filas === 4, { ok: rs.filter((r) => r.ok).length, filas, errores: [...new Set(rs.filter((r) => !r.ok).map((r) => r.error.split(':')[0]))] });
    }
} finally {
    await borrarEvaluaciones();
    if (tcCreado) await setup.query('delete from public.team_coaches where id = $1', [tcCreado]);
    await setup.query('update public.school_settings set ficha_tecnica_enabled = $2 where school_id = $1', [A, flagAntes ?? false]);
    await setup.end();
}

const fallos = resultados.filter((r) => !r.pasa).length;
console.log(`\n${resultados.length - fallos}/${resultados.length} casos de concurrencia pasan`);
process.exit(fallos ? 1 : 0);
