/**
 * Batería F6 — llamada al modelo con ARCHIVOS (spec §9b).
 *
 * `llm.service.generarJsonEstructurado` (el de la pizarra) solo manda texto y no deja
 * elegir el modelo. Aquí, con el mismo SDK de Anthropic y la misma salida estructurada
 * (`output_config.format` json_schema), se mandan bloques `document` (PDF) e `image`
 * en base64 y se elige el modelo por tarea (§9b.3):
 *   - Haiku: leer planillas y fotos, redactar la observación de un deportista.
 *   - Sonnet: configurar una batería desde documentos largos y el análisis de grupo.
 * IDs vigentes del repo (llm.service / ocr.service / mapi): claude-haiku-5-5 y
 * claude-sonnet-5-5. Se cambian sin desplegar con BATERIA_IA_MODELO_HAIKU / _SONNET.
 *
 * Respaldo: si la tarea es solo texto (análisis) y Claude falla o no hay llave, se usa
 * generarJsonEstructurado con Gemini → Groq. Con archivos no hay respaldo: Gemini y
 * Groq no están cableados para leer PDF/imágenes en el BFF.
 *
 * La salida SIEMPRE es dato no confiable: quien llama la valida.
 */
import Anthropic from '@anthropic-ai/sdk';
import { generarJsonEstructurado, type JsonEstructuradoResult, type LlmErrorTotal, type LlmFalla } from './llm.service';
import { conContextoLlm, registrarUsoLlm, tokensDeRespuesta } from './llm-usage.service';
import type { BloqueArchivo } from './bateria-ia-archivos';

export type ModeloBateria = 'haiku' | 'sonnet';

export const MODELO_HAIKU_DEFAULT = 'claude-haiku-5-5';
export const MODELO_SONNET_DEFAULT = 'claude-sonnet-5-5';

export function idDeModelo(m: ModeloBateria): string {
    const env = m === 'haiku' ? process.env.BATERIA_IA_MODELO_HAIKU : process.env.BATERIA_IA_MODELO_SONNET;
    return (env || '').trim() || (m === 'haiku' ? MODELO_HAIKU_DEFAULT : MODELO_SONNET_DEFAULT);
}

/** `effort` responde 400 en los modelos viejos (misma lista que ocr.service). */
const SIN_EFFORT = /claude-3|haiku-4|sonnet-4-5|sonnet-4-2|opus-4-1|opus-4-2/i;
function esfuerzo(modelo: string): Record<string, unknown> {
    if (SIN_EFFORT.test(modelo)) return {};
    const e = (process.env.BATERIA_IA_EFFORT || 'low').trim();
    return { effort: ['low', 'medium', 'high'].includes(e) ? e : 'low' };
}

let cliente: Anthropic | null = null;
function clienteClaude(): Anthropic {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY no configurada');
    cliente ??= new Anthropic({ maxRetries: 0 });
    return cliente;
}

export interface PeticionBateriaIa {
    system: string;
    /** Instrucción final (va DESPUÉS de los archivos). */
    user: string;
    archivos?: BloqueArchivo[];
    schema: Record<string, unknown>;
    modelo: ModeloBateria;
    maxTokens?: number;
    timeoutMs?: number;
    schoolId?: string;
}

/** Bloques de contenido de Claude: archivos primero, la instrucción al final. */
export function contenidoClaude(p: Pick<PeticionBateriaIa, 'user' | 'archivos'>): Anthropic.ContentBlockParam[] {
    const out: Anthropic.ContentBlockParam[] = [];
    for (const a of p.archivos ?? []) {
        if (a.tipo === 'pdf') {
            out.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: a.base64 }, title: a.nombre.slice(0, 200) });
        } else if (a.tipo === 'imagen') {
            out.push({ type: 'text', text: `Archivo: ${a.nombre}` });
            out.push({ type: 'image', source: { type: 'base64', media_type: a.mime, data: a.base64 } });
        } else {
            out.push({ type: 'document', source: { type: 'text', media_type: 'text/plain', data: a.texto }, title: a.nombre.slice(0, 200) });
        }
    }
    out.push({ type: 'text', text: p.user });
    return out;
}

async function conClaude(p: PeticionBateriaIa): Promise<JsonEstructuradoResult> {
    const client = clienteClaude();
    const model = idDeModelo(p.modelo);
    const body: any = {
        model,
        max_tokens: p.maxTokens ?? 8000,
        system: [{ type: 'text', text: p.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: contenidoClaude(p) }],
        output_config: { ...esfuerzo(model), format: { type: 'json_schema', schema: p.schema } },
    };
    const res: any = await client.messages.create(body, { timeout: p.timeoutMs ?? 90_000, maxRetries: 0 });
    const tokens = tokensDeRespuesta(res);
    // llm_usage.feature tiene CHECK: la batería comparte función y cupo con la pizarra (D14).
    registrarUsoLlm({ feature: 'pizarra_ia', provider: 'claude', model: res.model || model, tokens });
    if (res.stop_reason === 'refusal') throw new Error('claude_refusal');
    if (res.stop_reason === 'max_tokens') throw new Error('claude_max_tokens: respuesta cortada');
    const texto = (res.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('').trim();
    if (!texto) throw new Error('claude: respuesta vacía');
    return { texto, provider: 'claude', model: res.model || model, tokens };
}

/**
 * Una llamada con salida JSON. Lanza un error con `fallas` (mismo contrato que
 * llm.service) si no responde nadie.
 */
export async function generarJsonBateria(p: PeticionBateriaIa): Promise<JsonEstructuradoResult> {
    const correr = async (): Promise<JsonEstructuradoResult> => {
        const fallas: LlmFalla[] = [];
        const conArchivos = (p.archivos ?? []).some((a) => a.tipo !== 'texto');
        if (process.env.ANTHROPIC_API_KEY) {
            const inicio = Date.now();
            try {
                return await conClaude(p);
            } catch (err: any) {
                fallas.push({ proveedor: 'claude', error: String(err?.message ?? err).slice(0, 300), ms: Date.now() - inicio });
            }
        } else {
            fallas.push({ proveedor: 'claude', error: 'ANTHROPIC_API_KEY no configurada', ms: 0 });
        }
        if (!conArchivos) {
            const textos = (p.archivos ?? []).map((a) => (a.tipo === 'texto' ? `### ${a.nombre}\n${a.texto}` : '')).filter(Boolean);
            try {
                const r = await generarJsonEstructurado({
                    system: p.system,
                    user: [...textos, p.user].join('\n\n'),
                    schema: p.schema,
                    maxTokens: p.maxTokens,
                    timeoutMs: p.timeoutMs,
                    providers: ['gemini', 'groq'],
                });
                return { ...r, fallas: [...fallas, ...(r.fallas ?? [])] };
            } catch (err: any) {
                fallas.push(...((err as LlmErrorTotal)?.fallas ?? [{ proveedor: 'gemini', error: String(err?.message ?? err), ms: 0 }]));
            }
        }
        const total = new Error(`la IA de la batería no respondió — ${fallas.map((f) => `${f.proveedor}: ${f.error}`).join(' | ')}`) as LlmErrorTotal;
        total.fallas = fallas;
        throw total;
    };
    return p.schoolId ? conContextoLlm({ schoolId: p.schoolId, feature: 'pizarra_ia' }, correr) : correr();
}
