/**
 * Batería de pruebas — F6: subir documentos y que la IA los lea y analice
 * (spec docs/specs/bateria-de-pruebas.md §9b, D13, D14). Montado en /api/v1/bateria/ia.
 *
 *   POST /documentos            multipart: sube hasta 5 archivos (20 MB c/u) al bucket privado
 *   POST /configurar            propuesta de batería desde documentos (admin). NO escribe en la base.
 *   POST /leer-planilla         filas deportista × prueba × valores desde una planilla o foto. NO escribe.
 *   POST /analizar              análisis del grupo de una jornada (anónimo)
 *   POST /analizar-deportista   borrador de la observación de un resultado (anónimo)
 *
 * AUTORIZACIÓN con la identidad del USUARIO (userClient → RLS y bateria_puede_ver),
 * SIEMPRE antes de tocar service_role (storage, caché, cupo). Sin sesión → 401; quien no
 * es staff de la escuela (familia, otra escuela) → 403, o 404 si ni siquiera ve el objeto.
 *
 * Sin IA primero: si el archivo es el Excel conocido de Monster responde {usar_parser: true}
 * y el frontend usa frontend/src/lib/bateria/importarExcel.ts (no se llama al modelo).
 * Cupo, caché y rate limit como la pizarra (D14). A la IA nunca le llegan nombres,
 * documentos ni teléfonos en el análisis (§9b.3).
 */
import express, { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { supabase } from '../config/supabase';
import { requireAuth, type AuthenticatedRequest } from '../middlewares/authMiddleware';
import { userClient } from '../utils/userClient';
import { requestMoreMessage } from '../services/tactical-ai.service';
import {
    MAX_ARCHIVOS, MAX_BYTES_ARCHIVO, MAX_BYTES_CUERPO, MIME, MultipartInvalidoError,
    bloqueDe, boundaryDe, esExcelMonster, parseMultipart, pesoDeBloques, tipoReal,
    type BloqueArchivo, type MimePermitido,
} from '../services/bateria-ia-archivos';
import {
    TIPOS_DOCUMENTO, TIPOS_GESTION, descargarDocumento, ejecutarIa, guardarDocumentos, purgarVencidos,
    sportDelCupo, sportParaMensaje, type ResultadoIa, type TipoDocumento,
} from '../services/bateria-ia.service';
import {
    DEPORTISTA_SCHEMA, GRUPO_SCHEMA, CONFIGURAR_SCHEMA, PLANILLA_SCHEMA,
    anonimizar, fugasDeDatos, hashDe, promptConfigurar, promptDeportista, promptGrupo, promptPlanilla,
    validarConfigurar, validarDeportista, validarGrupo, validarPlanilla,
    type CampoPrueba, type MedicionFuente, type PruebaJornada, type ResultadoFuente,
} from '../services/bateria-ia-shapes';
import { idDeModelo, type PeticionBateriaIa } from '../services/bateria-ia-llm';

const router = Router();

const NIL = '00000000-0000-0000-0000-000000000000';
const STAFF = new Set(['admin', 'metodologo', 'coach']);
const Id = z.string().uuid();
/** Tope de lo que viaja al modelo en una petición (la API acepta hasta 32 MB). */
const MAX_BYTES_AL_MODELO = 28 * 1024 * 1024;

export const BATERIA_IA_POR_MINUTO = Number(process.env.BATERIA_IA_PER_MINUTE) || 6;

const limiteIa = rateLimit({
    windowMs: 60 * 1000,
    max: BATERIA_IA_POR_MINUTO,
    standardHeaders: true,
    legacyHeaders: false,
    // Después de requireAuth: la llave es el usuario (detrás de Cloudflare la IP es la del borde).
    keyGenerator: (req: any) => `bateria-ia-${req.user?.id ?? 'anon'}`,
    validate: false,
    handler: (_req, res) => { res.status(429).json({ error: 'Vas muy rápido: espera un minuto antes de volver a usar la IA.' }); },
});
const limiteSubida = rateLimit({
    windowMs: 60 * 1000,
    max: Number(process.env.BATERIA_IA_UPLOADS_PER_MINUTE) || 10,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: any) => `bateria-docs-${req.user?.id ?? 'anon'}`,
    validate: false,
    handler: (_req, res) => { res.status(429).json({ error: 'Vas muy rápido: espera un minuto antes de subir más archivos.' }); },
});

const cuerpoRaw = express.raw({ type: 'multipart/form-data', limit: MAX_BYTES_CUERPO });
function cuerpoMultipart(req: Request, res: Response, next: NextFunction) {
    cuerpoRaw(req, res, (err?: any) => {
        if (err) {
            const status = err?.type === 'entity.too.large' ? 413 : 400;
            return res.status(status).json({ error: status === 413 ? `Máximo ${MAX_ARCHIVOS} archivos de 20 MB.` : 'No se pudo leer el envío.' });
        }
        next();
    });
}

// ─── Alcance ────────────────────────────────────────────────────────────────

type ClienteUsuario = ReturnType<typeof userClient>;

/**
 * Nivel del usuario en la escuela con SU identidad. bateria_puede_ver con sujeto
 * 'aspirante' responde el nivel de staff sin mirar un deportista: admin, metodologo,
 * coach (cualquier staff) o 'ninguno' (familia, otra escuela).
 */
async function nivelEnEscuela(uc: ClienteUsuario, schoolId: string): Promise<string> {
    const { data, error } = await uc.rpc('bateria_puede_ver', { p_subject_type: 'aspirante', p_subject_id: NIL, p_school_id: schoolId });
    if (error) throw error;
    return String(data ?? 'ninguno');
}

async function bateriaHabilitada(schoolId: string): Promise<boolean> {
    const { data } = await supabase.from('school_settings').select('bateria_enabled').eq('school_id', schoolId).maybeSingle();
    return !!(data as any)?.bateria_enabled;
}

const NO_HABILITADA = { error: 'La batería de pruebas no está habilitada en esta escuela.' };
const SIN_PERMISO = { error: 'No tienes permiso para usar la IA de la batería en esta escuela.' };
const noEncontrado = (res: Response, que = 'no_encontrado') => res.status(404).json({ error: que });

async function responderIa<T>(
    req: AuthenticatedRequest, res: Response, schoolId: string, sport: string,
    out: ResultadoIa<T>, cuerpo: (r: T) => Record<string, unknown>,
) {
    if (out.status === 402) {
        const request_more_message = await requestMoreMessage({
            schoolId, userId: req.user.id, sport: sportParaMensaje(sport), balance: out.body.balance,
        });
        return res.status(402).json({ ...out.body, request_more_message });
    }
    if (out.status !== 200) return res.status(out.status).json(out.body);
    return res.json({ ...cuerpo(out.body.resultado), cached: out.body.cached, balance: out.body.balance, modelo: out.body.modelo });
}

class PeticionInvalidaError extends Error {
    constructor(message: string) { super(message); this.name = 'PeticionInvalidaError'; }
}

interface DocumentoFila { id: string; school_id: string; tipo: string; nombre: string; mime: string; bytes: number; storage_path: string }

async function documentosVisibles(uc: ClienteUsuario, ids: string[]): Promise<DocumentoFila[]> {
    const { data, error } = await uc.from('bateria_documentos')
        .select('id, school_id, tipo, nombre, mime, bytes, storage_path').in('id', ids);
    if (error) throw error;
    return (data ?? []) as DocumentoFila[];
}

async function pruebasDe(uc: ClienteUsuario, bateriaId: string): Promise<PruebaJornada[]> {
    const { data, error } = await uc.from('bateria_pruebas')
        .select('clave, nombre, calculo, campos, activo, orden').eq('bateria_id', bateriaId);
    if (error) throw error;
    return ((data ?? []) as any[])
        .filter((p) => p.activo !== false)
        .sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0))
        .map((p) => ({ clave: p.clave, nombre: p.nombre, calculo: p.calculo, campos: (p.campos ?? []) as CampoPrueba[] }));
}

async function sportDeBateria(uc: ClienteUsuario, bateriaId: string): Promise<string | null> {
    const { data } = await uc.from('bateria_definiciones').select('sport_key').eq('id', bateriaId).maybeSingle();
    return ((data as any)?.sport_key as string) ?? null;
}

const CAMPOS_RESULTADO = 'id, jornada_id, school_id, subject_type, subject_id, team_id, posicion_key, sexo, edad, categoria, pct_tecnico, calif_tecnico, pct_fisico, calif_fisico, estado';

/** Último resultado CERRADO de cada sujeto en una jornada anterior de la misma batería (lo que el usuario ve). */
async function anterioresDe(
    uc: ClienteUsuario, jornada: { bateria_id: string; fecha_inicio: string }, actuales: ResultadoFuente[],
): Promise<Map<string, { resultado: ResultadoFuente; mediciones: MedicionFuente[] }>> {
    const out = new Map<string, { resultado: ResultadoFuente; mediciones: MedicionFuente[] }>();
    const { data: previas } = await uc.from('bateria_jornadas').select('id, fecha_inicio')
        .eq('bateria_id', jornada.bateria_id).lt('fecha_inicio', jornada.fecha_inicio)
        .order('fecha_inicio', { ascending: false }).limit(4);
    const ordenJornada = new Map(((previas ?? []) as any[]).map((j, i) => [j.id as string, i]));
    if (ordenJornada.size === 0 || actuales.length === 0) return out;
    const { data: res } = await uc.from('bateria_resultados').select(CAMPOS_RESULTADO)
        .in('jornada_id', [...ordenJornada.keys()]).eq('estado', 'cerrado')
        .in('subject_id', [...new Set(actuales.map((r) => r.subject_id))]);
    const sujetos = new Set(actuales.map((r) => `${r.subject_type}:${r.subject_id}`));
    const elegido = new Map<string, any>();
    for (const r of (res ?? []) as any[]) {
        const k = `${r.subject_type}:${r.subject_id}`;
        if (!sujetos.has(k)) continue;
        const previo = elegido.get(k);
        if (!previo || ordenJornada.get(r.jornada_id)! < ordenJornada.get(previo.jornada_id)!) elegido.set(k, r);
    }
    if (elegido.size === 0) return out;
    const { data: meds } = await uc.from('bateria_mediciones').select('resultado_id, prueba_clave, valor, derivado, nivel')
        .in('resultado_id', [...elegido.values()].map((r) => r.id));
    for (const [k, r] of elegido) {
        out.set(k, { resultado: r as ResultadoFuente, mediciones: ((meds ?? []) as MedicionFuente[]).filter((m) => m.resultado_id === r.id) });
    }
    return out;
}

function revisarPrompt(p: PeticionBateriaIa): string | null {
    return fugasDeDatos(`${p.system}\n${p.user}`).length
        ? 'Los resultados traen datos personales que no se pueden enviar a la IA. Avísanos para revisarlo.'
        : null;
}

// ============================================================================
// POST /documentos (multipart/form-data)
//   campos: school_id (uuid), tipo (uno por archivo, en orden, o uno para todos:
//   manual | baremo | planilla | foto | otro), jornada_id?, bateria_id?; archivos: 1–5.
// ============================================================================
router.post('/documentos', requireAuth, limiteSubida, cuerpoMultipart, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const boundary = boundaryDe(req.headers['content-type']);
        if (!boundary || !Buffer.isBuffer(req.body)) return res.status(400).json({ error: 'Envía los archivos como multipart/form-data.' });
        let cuerpo;
        try {
            cuerpo = parseMultipart(req.body, boundary);
        } catch (err) {
            return res.status(400).json({ error: err instanceof MultipartInvalidoError ? 'El envío llegó incompleto. Vuelve a intentarlo.' : 'No se pudo leer el envío.' });
        }
        const schoolId = Id.safeParse(cuerpo.campos.school_id?.[0]);
        if (!schoolId.success) return res.status(400).json({ error: 'Falta la escuela (school_id).' });
        const archivos = cuerpo.archivos.filter((a) => a.datos.length > 0);
        if (archivos.length === 0) return res.status(400).json({ error: 'Sube al menos un archivo.' });
        if (archivos.length > MAX_ARCHIVOS) return res.status(400).json({ error: `Máximo ${MAX_ARCHIVOS} archivos por vez.` });

        const tiposPedidos = cuerpo.campos.tipo ?? [];
        if (tiposPedidos.length > 1 && tiposPedidos.length !== archivos.length) {
            return res.status(400).json({ error: 'Indica un tipo por archivo, o uno solo para todos.' });
        }
        const nuevos: { nombre: string; tipo: TipoDocumento; mime: MimePermitido; datos: Buffer }[] = [];
        for (const [i, a] of archivos.entries()) {
            if (a.datos.length > MAX_BYTES_ARCHIVO) return res.status(413).json({ error: `«${a.nombre}» pesa más de 20 MB.` });
            const mime = tipoReal(a.datos);
            if (!mime) return res.status(415).json({ error: `«${a.nombre}» no es un formato que podamos leer. Sube PDF, Excel (.xlsx), Word (.docx) o fotos (JPG, PNG, WebP, HEIC).` });
            const pedido = tiposPedidos.length === 1 ? tiposPedidos[0] : tiposPedidos[i];
            let tipo: TipoDocumento;
            if (pedido) {
                if (!(TIPOS_DOCUMENTO as readonly string[]).includes(pedido)) return res.status(400).json({ error: `Tipo de documento inválido: ${pedido}.` });
                tipo = pedido as TipoDocumento;
            } else {
                tipo = mime.startsWith('image/') ? 'foto' : mime === MIME.xlsx ? 'planilla' : 'manual';
            }
            nuevos.push({ nombre: a.nombre, tipo, mime, datos: a.datos });
        }

        // Alcance con la identidad del usuario.
        const uc = userClient(req);
        const nivel = await nivelEnEscuela(uc, schoolId.data);
        if (!STAFF.has(nivel)) return res.status(403).json(SIN_PERMISO);
        if (nivel === 'coach' && nuevos.some((n) => TIPOS_GESTION.has(n.tipo))) {
            return res.status(403).json({ error: 'Los manuales y baremos los sube el administrador o el metodólogo.' });
        }
        const jornadaId = cuerpo.campos.jornada_id?.[0] || null;
        const bateriaId = cuerpo.campos.bateria_id?.[0] || null;
        if (jornadaId) {
            if (!Id.safeParse(jornadaId).success) return noEncontrado(res, 'jornada_no_encontrada');
            const { data: j } = await uc.from('bateria_jornadas').select('id, school_id').eq('id', jornadaId).maybeSingle();
            if (!j || (j as any).school_id !== schoolId.data) return noEncontrado(res, 'jornada_no_encontrada');
        }
        if (bateriaId) {
            if (!Id.safeParse(bateriaId).success) return noEncontrado(res, 'bateria_no_encontrada');
            const { data: b } = await uc.from('bateria_definiciones').select('id, school_id').eq('id', bateriaId).maybeSingle();
            if (!b || (b as any).school_id !== schoolId.data) return noEncontrado(res, 'bateria_no_encontrada');
        }
        if (!(await bateriaHabilitada(schoolId.data))) return res.status(403).json(NO_HABILITADA);

        // Autorizado: service_role. Primero se purgan los vencidos de ESA escuela (§9b.4).
        const purgados = await purgarVencidos(schoolId.data, req.log as any);
        const guardados = await guardarDocumentos({
            schoolId: schoolId.data, userId: req.user.id, bateriaId, jornadaId, archivos: nuevos, log: req.log as any,
        });
        return res.status(201).json({
            documentos: guardados.map((g, i) => ({
                id: g.id, nombre: g.nombre, tipo: g.tipo, mime: g.mime, bytes: g.bytes, borrar_despues: g.borrar_despues,
                usar_parser: nuevos[i].mime === MIME.xlsx && esExcelMonster(nuevos[i].datos),
            })),
            purgados,
        });
    } catch (err: any) {
        req.log?.error({ err }, 'bateria/ia/documentos unhandled error');
        return res.status(500).json({ error: 'Error interno del servidor.' });
    }
});

// ============================================================================
// POST /configurar  { school_id, documento_ids: uuid[1..5], sport_key?, nombre? }  (admin)
// ============================================================================
const ConfigurarBody = z.object({
    school_id: Id,
    documento_ids: z.array(Id).min(1).max(MAX_ARCHIVOS),
    sport_key: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/).optional(),
    nombre: z.string().trim().min(3).max(120).optional(),
});

router.post('/configurar', requireAuth, limiteIa, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const body = ConfigurarBody.safeParse(req.body);
        if (!body.success) return res.status(400).json({ error: 'Petición inválida.', details: body.error.issues.slice(0, 5).map((i) => i.path.join('.')) });
        const { school_id: schoolId, sport_key: sportKey, nombre } = body.data;
        const ids = [...new Set(body.data.documento_ids)];

        const uc = userClient(req);
        const nivel = await nivelEnEscuela(uc, schoolId);
        if (nivel !== 'admin') return res.status(403).json({ error: 'Configurar la batería es del administrador de la escuela.' });
        const docs = (await documentosVisibles(uc, ids)).filter((d) => d.school_id === schoolId);
        if (docs.length !== ids.length) return noEncontrado(res, 'documento_no_encontrado');
        if (!(await bateriaHabilitada(schoolId))) return res.status(403).json(NO_HABILITADA);

        // Sin IA primero: la plantilla conocida va al parser determinístico.
        const bajados = new Map<string, Buffer>();
        for (const d of docs.filter((x) => x.mime === MIME.xlsx)) {
            const buf = await descargarDocumento(d.storage_path);
            bajados.set(d.id, buf);
            if (esExcelMonster(buf)) {
                return res.json({ usar_parser: true, documento_id: d.id, mensaje: 'Este Excel es la plantilla de la batería: se importa sin IA.' });
            }
        }

        const sport = sportDelCupo(sportKey);
        const hash = hashDe('configurar', ids.sort(), sportKey ?? null, nombre ?? null, idDeModelo('sonnet'));
        const out = await ejecutarIa({
            schoolId, userId: req.user.id, sport, tipo: 'configurar', hash, log: req.log as any,
            peticion: async () => {
                const archivos: BloqueArchivo[] = [];
                for (const d of docs) archivos.push(await bloqueDe(d.nombre, bajados.get(d.id) ?? await descargarDocumento(d.storage_path)));
                if (pesoDeBloques(archivos) > MAX_BYTES_AL_MODELO) {
                    throw new PeticionInvalidaError('Los documentos son muy grandes para leerlos juntos. Sube menos archivos o un PDF más liviano.');
                }
                const pr = promptConfigurar({ sportKey, nombre });
                return { ...pr, archivos, schema: CONFIGURAR_SCHEMA, modelo: 'sonnet', maxTokens: 16_000 };
            },
            validar: (texto) => validarConfigurar(texto, { sportKey, nombre }),
        });
        return responderIa(req, res, schoolId, sport, out, (propuesta) => ({ usar_parser: false, propuesta }));
    } catch (err: any) {
        req.log?.error({ err }, 'bateria/ia/configurar unhandled error');
        return res.status(500).json({ error: 'Error interno del servidor.' });
    }
});

// ============================================================================
// POST /leer-planilla  { jornada_id, documento_id }  (staff con alcance en la jornada)
// ============================================================================
const PlanillaBody = z.object({ jornada_id: Id, documento_id: Id });

router.post('/leer-planilla', requireAuth, limiteIa, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const body = PlanillaBody.safeParse(req.body);
        if (!body.success) return res.status(400).json({ error: 'Petición inválida.' });
        const uc = userClient(req);
        const { data: j } = await uc.from('bateria_jornadas').select('id, school_id, bateria_id, estado')
            .eq('id', body.data.jornada_id).maybeSingle();
        if (!j) return noEncontrado(res, 'jornada_no_encontrada');
        const jornada = j as { id: string; school_id: string; bateria_id: string; estado: string };
        if (!STAFF.has(await nivelEnEscuela(uc, jornada.school_id))) return res.status(403).json(SIN_PERMISO);
        const [doc] = await documentosVisibles(uc, [body.data.documento_id]);
        if (!doc || doc.school_id !== jornada.school_id) return noEncontrado(res, 'documento_no_encontrado');
        if (!(await bateriaHabilitada(jornada.school_id))) return res.status(403).json(NO_HABILITADA);

        const buf = await descargarDocumento(doc.storage_path);
        if (esExcelMonster(buf)) {
            return res.json({ usar_parser: true, documento_id: doc.id, mensaje: 'Este Excel es la plantilla de la batería: se importa sin IA.' });
        }
        const pruebas = await pruebasDe(uc, jornada.bateria_id);
        if (pruebas.length === 0) return res.status(422).json({ error: 'La batería de esta jornada no tiene pruebas activas.' });
        const sport = sportDelCupo(await sportDeBateria(uc, jornada.bateria_id));
        const hash = hashDe('leer_planilla', doc.id, pruebas, idDeModelo('haiku'));
        const out = await ejecutarIa({
            schoolId: jornada.school_id, userId: req.user.id, sport, tipo: 'leer_planilla', hash, log: req.log as any,
            peticion: async () => {
                const archivo = await bloqueDe(doc.nombre, buf);
                return { ...promptPlanilla(pruebas), archivos: [archivo], schema: PLANILLA_SCHEMA, modelo: 'haiku', maxTokens: 16_000 };
            },
            validar: (texto) => validarPlanilla(texto, pruebas),
        });
        return responderIa(req, res, jornada.school_id, sport, out, (r) => ({ usar_parser: false, jornada_id: jornada.id, documento_id: doc.id, ...r }));
    } catch (err: any) {
        req.log?.error({ err }, 'bateria/ia/leer-planilla unhandled error');
        return res.status(500).json({ error: 'Error interno del servidor.' });
    }
});

// ============================================================================
// POST /analizar  { jornada_id, team_id? }  — análisis del grupo (anónimo)
// ============================================================================
const AnalizarBody = z.object({ jornada_id: Id, team_id: Id.optional() });

router.post('/analizar', requireAuth, limiteIa, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const body = AnalizarBody.safeParse(req.body);
        if (!body.success) return res.status(400).json({ error: 'Petición inválida.' });
        const uc = userClient(req);
        const { data: j } = await uc.from('bateria_jornadas').select('id, school_id, bateria_id, fecha_inicio')
            .eq('id', body.data.jornada_id).maybeSingle();
        if (!j) return noEncontrado(res, 'jornada_no_encontrada');
        const jornada = j as { id: string; school_id: string; bateria_id: string; fecha_inicio: string };
        if (!STAFF.has(await nivelEnEscuela(uc, jornada.school_id))) return res.status(403).json(SIN_PERMISO);
        if (!(await bateriaHabilitada(jornada.school_id))) return res.status(403).json(NO_HABILITADA);

        // La RLS decide qué resultados ve: el entrenador, solo los de sus grupos.
        let q = uc.from('bateria_resultados').select(CAMPOS_RESULTADO).eq('jornada_id', jornada.id).neq('estado', 'anulado');
        if (body.data.team_id) q = q.eq('team_id', body.data.team_id);
        const { data: filas, error } = await q;
        if (error) throw error;
        const actuales = (filas ?? []) as ResultadoFuente[];
        if (actuales.length === 0) return res.status(422).json({ error: 'No hay resultados que puedas ver en esa jornada.' });
        const { data: meds, error: errM } = await uc.from('bateria_mediciones')
            .select('resultado_id, prueba_clave, valor, derivado, nivel').in('resultado_id', actuales.map((r) => r.id));
        if (errM) throw errM;
        const anteriores = await anterioresDe(uc, jornada, actuales);
        const pruebas = await pruebasDe(uc, jornada.bateria_id);
        const sport = sportDelCupo(await sportDeBateria(uc, jornada.bateria_id));

        const { deportistas, ids } = anonimizar(actuales, (meds ?? []) as MedicionFuente[], anteriores);
        const pr = promptGrupo(deportistas, pruebas);
        const hash = hashDe('analizar_grupo', pr.system, pr.user, idDeModelo('sonnet'));
        const out = await ejecutarIa({
            schoolId: jornada.school_id, userId: req.user.id, sport, tipo: 'analizar_grupo', hash, log: req.log as any,
            peticion: async () => ({ ...pr, schema: GRUPO_SCHEMA, modelo: 'sonnet', maxTokens: 6000 }),
            revisar: revisarPrompt,
            validar: (texto) => validarGrupo(texto, { ids: new Set(Object.keys(ids)), pruebas: new Set(pruebas.map((p) => p.clave)) }),
        });
        return responderIa(req, res, jornada.school_id, sport, out, (analisis) => ({
            jornada_id: jornada.id, team_id: body.data.team_id ?? null, analisis, ids,
        }));
    } catch (err: any) {
        req.log?.error({ err }, 'bateria/ia/analizar unhandled error');
        return res.status(500).json({ error: 'Error interno del servidor.' });
    }
});

// ============================================================================
// POST /analizar-deportista  { resultado_id }  — borrador de la observación (anónimo)
// ============================================================================
const DeportistaBody = z.object({ resultado_id: Id });

router.post('/analizar-deportista', requireAuth, limiteIa, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const body = DeportistaBody.safeParse(req.body);
        if (!body.success) return res.status(400).json({ error: 'Petición inválida.' });
        const uc = userClient(req);
        const { data: r } = await uc.from('bateria_resultados').select(CAMPOS_RESULTADO).eq('id', body.data.resultado_id).maybeSingle();
        if (!r || (r as any).estado === 'anulado') return noEncontrado(res, 'resultado_no_encontrado');
        const resultado = r as ResultadoFuente & { jornada_id: string; school_id: string };
        const { data: nivel, error: errN } = await uc.rpc('bateria_puede_ver', {
            p_subject_type: resultado.subject_type, p_subject_id: resultado.subject_id, p_school_id: resultado.school_id,
        });
        if (errN) throw errN;
        if (!STAFF.has(String(nivel))) return res.status(403).json(SIN_PERMISO);
        if (!(await bateriaHabilitada(resultado.school_id))) return res.status(403).json(NO_HABILITADA);

        const { data: j } = await uc.from('bateria_jornadas').select('id, bateria_id, fecha_inicio').eq('id', resultado.jornada_id).maybeSingle();
        if (!j) return noEncontrado(res, 'jornada_no_encontrada');
        const jornada = j as { bateria_id: string; fecha_inicio: string };
        const { data: meds, error: errM } = await uc.from('bateria_mediciones')
            .select('resultado_id, prueba_clave, valor, derivado, nivel').eq('resultado_id', resultado.id);
        if (errM) throw errM;
        const anteriores = await anterioresDe(uc, jornada, [resultado]);
        const pruebas = await pruebasDe(uc, jornada.bateria_id);
        const sport = sportDelCupo(await sportDeBateria(uc, jornada.bateria_id));

        const { deportistas } = anonimizar([resultado], (meds ?? []) as MedicionFuente[], anteriores);
        const pr = promptDeportista(deportistas[0], pruebas);
        const hash = hashDe('analizar_deportista', pr.system, pr.user, idDeModelo('haiku'));
        const out = await ejecutarIa({
            schoolId: resultado.school_id, userId: req.user.id, sport, tipo: 'analizar_deportista', hash, log: req.log as any,
            peticion: async () => ({ ...pr, schema: DEPORTISTA_SCHEMA, modelo: 'haiku', maxTokens: 3000 }),
            revisar: revisarPrompt,
            validar: validarDeportista,
        });
        return responderIa(req, res, resultado.school_id, sport, out, (borrador) => ({ resultado_id: resultado.id, borrador }));
    } catch (err: any) {
        req.log?.error({ err }, 'bateria/ia/analizar-deportista unhandled error');
        return res.status(500).json({ error: 'Error interno del servidor.' });
    }
});

export default router;
