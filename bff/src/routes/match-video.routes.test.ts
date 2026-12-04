/**
 * /api/v1/match-video (spec video-partidos-bunny F0/F1): validación de enlaces,
 * paso de la sesión a las RPCs, mapeo de errores y lectura tolerante a la
 * migración sin aplicar. La base va MOCKEADA (services/video/db): las RPCs y la
 * RLS de verdad se probaron en el gemelo local; acá se prueba la capa del BFF.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const MATCH = '00000000-0000-4000-8000-00000000a001';
const MATCH2 = '00000000-0000-4000-8000-00000000a002';
const EVENT = '00000000-0000-4000-8000-00000000e001';
const SCHOOL = '00000000-0000-4000-8000-00000000c001';
const REC = '00000000-0000-4000-8000-00000000d001';

const st = vi.hoisted(() => ({
  rpcs: [] as { name: string; args: any }[],
  rpcResult: { data: null as any, error: null as any },
  tables: {} as Record<string, any[]>,
  tableError: null as any,
  queries: [] as { table: string; filters: string[] }[],
}));

vi.mock('../services/video/db', () => {
  function builder(table: string) {
    const filters: string[] = [];
    const preds: ((r: any) => boolean)[] = [];
    const q = { table, filters };
    st.queries.push(q);
    const api: any = {
      select: () => api,
      in: (c: string, vs: string[]) => { filters.push(`${c} in ${vs.join('|')}`); preds.push((r) => vs.includes(r[c])); return api; },
      is: (c: string, v: unknown) => { filters.push(`${c} is ${v}`); preds.push((r) => (r[c] ?? null) === v); return api; },
      order: () => api,
      then: (ok: any, ko: any) => Promise.resolve(
        st.tableError ? { data: null, error: st.tableError } : { data: (st.tables[table] ?? []).filter((r) => preds.every((p) => p(r))), error: null },
      ).then(ok, ko),
    };
    return api;
  }
  return {
    bearerToken: () => 'tok',
    userDb: () => ({
      from: (t: string) => builder(t),
      rpc: async (name: string, args: any) => { st.rpcs.push({ name, args }); return st.rpcResult; },
    }),
    serviceDb: () => { throw new Error('match-video no debe usar service_role'); },
  };
});

vi.mock('../middlewares/authMiddleware', async () => {
  const actual = await vi.importActual<any>('../middlewares/authMiddleware');
  return {
    ...actual,
    requireAuth: (req: any, _res: any, next: any) => {
      req.user = { id: 'u-1' };
      req.schoolId = SCHOOL;
      req.role = String(req.headers['x-role'] || 'coach');
      next();
    },
  };
});

const mod = await import('./match-video.routes');
const router = mod.default;
const { providerForUrl, parseIds, mapDbError } = mod;

let base = '';
let server: http.Server;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/match-video', router);
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise((r) => server.close(r)); });
beforeEach(() => {
  st.rpcs.length = 0; st.queries.length = 0; st.tables = {}; st.tableError = null;
  st.rpcResult = { data: null, error: null };
});

async function call(method: string, path: string, opts: { role?: string; body?: unknown } = {}) {
  const res = await fetch(`${base}/api/v1/match-video${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-role': opts.role ?? 'coach' },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  let json: any = null; try { json = await res.json(); } catch { /* vacío */ }
  return { status: res.status, json, headers: res.headers };
}

describe('providerForUrl (espejo de recording_provider_for_url)', () => {
  it('acepta los hosts de la lista y deduce el provider', () => {
    expect(providerForUrl('https://app.veo.co/matches/abc')).toBe('veo');
    expect(providerForUrl('https://www.youtube.com/watch?v=1')).toBe('youtube');
    expect(providerForUrl('https://youtu.be/abc')).toBe('youtube');
    expect(providerForUrl('https://fb.watch/xyz')).toBe('link');
    expect(providerForUrl('https://vimeo.com/1')).toBe('link');
    expect(providerForUrl('  https://VIMEO.com/1  ')).toBe('link');
  });
  it('rechaza http, hosts disfrazados, puerto, usuario, espacios y largos', () => {
    for (const bad of [
      'http://youtube.com/x', 'https://youtube.com.evil.com/x', 'https://evil.com/youtube.com', 'https://notyoutube.com/x',
      'https://youtube.com@evil.com/', 'https://user@youtube.com/x', 'https://youtube.com:8443/x', 'https://twitch.tv/x',
      'https://youtube.com/a b', 'javascript:alert(1)', '', null, 42, `https://youtu.be/${'a'.repeat(500)}`,
    ]) expect(providerForUrl(bad), String(bad)).toBeNull();
  });
});

describe('parseIds y mapDbError', () => {
  it('parseIds: vacío → [], inválido o > 50 → null, dedup', () => {
    expect(parseIds(undefined)).toEqual([]);
    expect(parseIds(`${MATCH},${MATCH}`)).toEqual([MATCH]);
    expect(parseIds('nope')).toBeNull();
    expect(parseIds(Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`).join(','))).toBeNull();
  });
  it('mapea códigos de Postgres', () => {
    expect(mapDbError({ code: '42501', message: 'Sin permiso sobre esta escuela' })).toEqual({ status: 403, body: { error: 'Sin permiso sobre esta escuela' } });
    expect(mapDbError({ code: '42501', message: 'permission denied for function x' }).body.error).toBe('No tienes permiso para hacer esto en esta escuela.');
    expect(mapDbError({ code: 'P0002', message: 'x' }, 'No está.').status).toBe(404);
    expect(mapDbError({ code: '22023', message: 'Ese enlace ya está cargado en este partido' })).toEqual({ status: 422, body: { error: 'Ese enlace ya está cargado en este partido' } });
    expect(mapDbError({ code: 'PGRST202', message: 'x' }).body.code).toBe('VIDEO_NOT_READY');
    expect(mapDbError({ code: 'XX000', message: 'boom' }).status).toBe(500);
  });
});

describe('GET /match-video', () => {
  it('sin ids → vacío, sin tocar la base', async () => {
    const r = await call('GET', '/');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ available: true, items: [], tournament: [] });
    expect(st.queries).toHaveLength(0);
  });
  it('ids inválidos → 422', async () => {
    expect((await call('GET', '/?match_ids=1,2')).status).toBe(422);
  });
  it('junta transmisión y grabaciones por partido (lo que devuelve la RLS), no-store', async () => {
    st.tables = {
      match_results: [
        { id: MATCH, calendar_event_id: EVENT, team_id: 't', stream_url: 'https://www.youtube.com/live/abc' },
        { id: MATCH2, calendar_event_id: null, team_id: 't', stream_url: null },
      ],
      recordings: [
        { id: REC, match_id: MATCH, provider: 'veo', external_url: 'https://app.veo.co/m/1', visibility: 'team', title: 'Completo', created_at: '2026-11-27', deleted_at: null },
        { id: 'x', match_id: MATCH, provider: 'bunny', external_url: 'https://secreto', visibility: 'staff', created_at: '2026-11-27', deleted_at: null },
      ],
    };
    const r = await call('GET', `/?match_ids=${MATCH},${MATCH2}&calendar_event_ids=${EVENT}`, { role: 'parent' });
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toContain('no-store');
    expect(r.json.available).toBe(true);
    expect(r.json.items).toHaveLength(2); // MATCH no se duplica aunque llegue por evento
    const m1 = r.json.items.find((i: any) => i.match_id === MATCH);
    expect(m1.stream_url).toBe('https://www.youtube.com/live/abc');
    expect(m1.recordings.map((x: any) => x.provider)).toEqual(['veo', 'bunny']);
    expect(m1.recordings[1].external_url).toBeNull(); // un asset propio nunca sale con URL
    expect(st.queries.find((q) => q.table === 'recordings')!.filters).toContain('deleted_at is null');
  });
  it('stream_url que no pasa la validación no se devuelve', async () => {
    st.tables = { match_results: [{ id: MATCH, calendar_event_id: null, stream_url: 'https://evil.com/x' }], recordings: [] };
    const r = await call('GET', `/?match_ids=${MATCH}`);
    expect(r.json.items[0].stream_url).toBeNull();
  });
  it('migración sin aplicar (columna/tabla inexistente) → available:false, 200', async () => {
    st.tableError = { code: '42703', message: 'column match_results.stream_url does not exist' };
    const r = await call('GET', `/?match_ids=${MATCH}`);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ available: false, items: [], tournament: [] });
  });
});

describe('POST /match-video/recordings', () => {
  const body = { match_id: MATCH, url: ' https://app.veo.co/matches/abc ', title: ' Partido ', part_label: '1T', visibility: 'team' };
  it('coach crea: llama create_recording con la sesión y responde 201', async () => {
    st.rpcResult = { data: REC, error: null };
    const r = await call('POST', '/recordings', { body });
    expect(r.status).toBe(201);
    expect(r.json).toEqual({ id: REC });
    expect(st.rpcs).toEqual([{ name: 'create_recording', args: {
      p_match_id: MATCH, p_tournament_match_id: null, p_external_url: 'https://app.veo.co/matches/abc',
      p_title: 'Partido', p_part_label: '1T', p_visibility: 'team',
    } }]);
  });
  it('acudiente → 403 sin llegar a la RPC', async () => {
    const r = await call('POST', '/recordings', { role: 'parent', body });
    expect(r.status).toBe(403);
    expect(st.rpcs).toHaveLength(0);
  });
  it('validaciones previas: enlace, partido, visibilidad, título', async () => {
    expect((await call('POST', '/recordings', { body: { ...body, url: 'https://twitch.tv/x' } })).status).toBe(422);
    expect((await call('POST', '/recordings', { body: { ...body, match_id: null } })).status).toBe(422);
    expect((await call('POST', '/recordings', { body: { ...body, tournament_match_id: MATCH2 } })).status).toBe(422);
    expect((await call('POST', '/recordings', { body: { ...body, match_id: 'x' } })).status).toBe(422);
    expect((await call('POST', '/recordings', { body: { ...body, visibility: 'public' } })).status).toBe(422);
    expect((await call('POST', '/recordings', { body: { ...body, title: 'a'.repeat(121) } })).status).toBe(422);
    expect(st.rpcs).toHaveLength(0);
  });
  it('partido de torneo: pasa tournament_match_id', async () => {
    st.rpcResult = { data: REC, error: null };
    await call('POST', '/recordings', { body: { tournament_match_id: MATCH2, url: 'https://youtu.be/x' } });
    expect(st.rpcs[0].args).toMatchObject({ p_match_id: null, p_tournament_match_id: MATCH2, p_visibility: 'staff' });
  });
  it('errores de la RPC: 42501 → 403 con el mensaje; duplicado → 422', async () => {
    st.rpcResult = { data: null, error: { code: '42501', message: 'Sin permiso sobre esta escuela' } };
    const a = await call('POST', '/recordings', { body });
    expect(a).toMatchObject({ status: 403, json: { error: 'Sin permiso sobre esta escuela' } });
    st.rpcResult = { data: null, error: { code: '22023', message: 'Ese enlace ya está cargado en este partido' } };
    expect((await call('POST', '/recordings', { body })).status).toBe(422);
  });
});

describe('PATCH / DELETE /match-video/recordings/:id', () => {
  it('PATCH manda solo las claves presentes a update_recording', async () => {
    const r = await call('PATCH', `/recordings/${REC}`, { body: { visibility: 'team', title: '' } });
    expect(r.status).toBe(200);
    expect(st.rpcs[0]).toEqual({ name: 'update_recording', args: { p_recording: REC, p: { visibility: 'team', title: null } } });
  });
  it('PATCH vacío o visibilidad inválida → 422; id inválido → 404', async () => {
    expect((await call('PATCH', `/recordings/${REC}`, { body: {} })).status).toBe(422);
    expect((await call('PATCH', `/recordings/${REC}`, { body: { visibility: 'all' } })).status).toBe(422);
    expect((await call('PATCH', '/recordings/nope', { body: { title: 'x' } })).status).toBe(404);
  });
  it('DELETE llama soft_delete_recording; P0002 → 404', async () => {
    expect((await call('DELETE', `/recordings/${REC}`)).status).toBe(200);
    expect(st.rpcs[0]).toEqual({ name: 'soft_delete_recording', args: { p_recording: REC } });
    st.rpcResult = { data: null, error: { code: 'P0002', message: 'Grabación no encontrada' } };
    expect((await call('DELETE', `/recordings/${REC}`)).json).toEqual({ error: 'Grabación no encontrada.' });
  });
  it('atleta → 403', async () => {
    expect((await call('DELETE', `/recordings/${REC}`, { role: 'athlete' })).status).toBe(403);
  });
});

describe('PUT /match-video/matches/:id/stream-url', () => {
  it('guarda un enlace válido; vacío o null lo quita', async () => {
    st.rpcResult = { data: 'https://youtu.be/x', error: null };
    const r = await call('PUT', `/matches/${MATCH}/stream-url`, { body: { url: ' https://youtu.be/x ' } });
    expect(r).toMatchObject({ status: 200, json: { stream_url: 'https://youtu.be/x' } });
    expect(st.rpcs[0]).toEqual({ name: 'set_match_stream_url', args: { p_match: MATCH, p_url: 'https://youtu.be/x' } });
    st.rpcResult = { data: null, error: null };
    await call('PUT', `/matches/${MATCH}/stream-url`, { body: { url: '' } });
    await call('PUT', `/matches/${MATCH}/stream-url`, { body: { url: null } });
    expect(st.rpcs.slice(1).map((x) => x.args.p_url)).toEqual([null, null]);
  });
  it('enlace inválido → 422 sin RPC; acudiente → 403', async () => {
    expect((await call('PUT', `/matches/${MATCH}/stream-url`, { body: { url: 'http://youtube.com/x' } })).status).toBe(422);
    expect((await call('PUT', `/matches/${MATCH}/stream-url`, { role: 'parent', body: { url: 'https://youtu.be/x' } })).status).toBe(403);
    expect(st.rpcs).toHaveLength(0);
  });
});

describe('PUT /match-video/schools/:id/live-match', () => {
  it('administración enciende: set_school_live_match con el id de la URL', async () => {
    st.rpcResult = { data: true, error: null };
    const r = await call('PUT', `/schools/${SCHOOL}/live-match`, { role: 'school_admin', body: { enabled: true } });
    expect(r).toMatchObject({ status: 200, json: { live_match_enabled: true } });
    expect(st.rpcs[0]).toEqual({ name: 'set_school_live_match', args: { p_school: SCHOOL, p_enabled: true } });
  });
  it('coach → 403 sin RPC; enabled no booleano → 422', async () => {
    expect((await call('PUT', `/schools/${SCHOOL}/live-match`, { role: 'coach', body: { enabled: true } })).status).toBe(403);
    expect((await call('PUT', `/schools/${SCHOOL}/live-match`, { role: 'school_admin', body: { enabled: 'true' } })).status).toBe(422);
    expect(st.rpcs).toHaveLength(0);
  });
  it('escuela ajena: la RPC responde 42501 → 403', async () => {
    st.rpcResult = { data: null, error: { code: '42501', message: 'Sin permiso sobre esta escuela' } };
    expect((await call('PUT', `/schools/${SCHOOL}/live-match`, { role: 'school_admin', body: { enabled: false } })).status).toBe(403);
  });
});
