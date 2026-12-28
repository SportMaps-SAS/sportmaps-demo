// Mediciones corporales (peso, estatura, % grasa…): dato de salud (Ley 1581).
// El BFF usa service_role y se salta RLS, así que el consentimiento y la lista
// blanca de campos se aplican AQUÍ. Spec: docs/specs/mediciones-corporales-f0-plan-migraciones.md
import { supabase } from '../config/supabase';

export type ClientTypeMedicion = 'registered' | 'child' | 'unregistered';

/** Campos numéricos que una persona puede registrar, con su rango válido. */
export const RANGOS: Record<string, [number, number]> = {
    weight_kg: [10, 300],
    height_cm: [50, 250],
    body_fat_pct: [2, 70],
    muscle_mass_kg: [5, 200],
    waist_cm: [20, 250],
    hip_cm: [20, 250],
    chest_cm: [20, 250],
    arm_cm: [5, 100],
    thigh_cm: [10, 150],
    back_cm: [10, 200],
};

export const CONDICIONES = ['ayunas', 'post_entreno', 'otro'] as const;

export interface MedicionSaneada {
    valores: Record<string, number | string | null>;
    errores: string[];
}

/**
 * Deja pasar solo columnas conocidas. Vacío/null = «no medido» (se omite en
 * inserciones y se pone en null al editar). Fuera de rango = error (sin
 * adivinar unidades: 1.70 en estatura se rechaza, no se convierte).
 */
export function sanearMedicion(body: unknown): MedicionSaneada {
    const valores: Record<string, number | string | null> = {};
    const errores: string[] = [];
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;

    for (const [campo, [min, max]] of Object.entries(RANGOS)) {
        if (!(campo in b)) continue;
        const v = b[campo];
        if (v === null || v === '' || v === undefined) { valores[campo] = null; continue; }
        const n = typeof v === 'number' ? v : Number(v);
        if (!Number.isFinite(n) || n < min || n > max) {
            errores.push(`${campo} debe estar entre ${min} y ${max}`);
            continue;
        }
        valores[campo] = n;
    }

    if ('notes' in b) {
        valores.notes = typeof b.notes === 'string' ? b.notes.slice(0, 1000) : null;
    }
    if ('condition' in b) {
        const c = b.condition;
        if (c === null || c === '' || c === undefined) valores.condition = null;
        else if (typeof c === 'string' && (CONDICIONES as readonly string[]).includes(c)) valores.condition = c;
        else errores.push('condition no es válida');
    }
    return { valores, errores };
}

/** 'YYYY-MM-DD' válido, o null. La columna measured_at es de tipo date. */
export function soloFecha(v: unknown): string | null {
    if (typeof v !== 'string') return null;
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(v);
    if (!m) return null;
    const d = new Date(`${m[1]}T00:00:00Z`);
    return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== m[1] ? null : m[1];
}

export function tieneAlgunValor(valores: Record<string, unknown>): boolean {
    return Object.keys(RANGOS).some(k => typeof valores[k] === 'number');
}

export const MENSAJE_SIN_CONSENTIMIENTO =
    'El deportista aún no autoriza compartir sus mediciones con la escuela.';

/**
 * ¿La persona tiene consentimiento vigente para esta escuela y ámbito?
 * Falla CERRADO: si la RPC no existe (migración sin aplicar) o da error, es «no».
 * Los deportistas sin cuenta (unregistered) no pueden consentir: el registro es
 * de la escuela y no se condiciona aquí.
 */
export async function consentimientoCuerpoVigente(
    schoolId: string,
    clientId: string,
    scope: 'peso' | 'composicion' | 'recuperacion' = 'peso',
    clientType: ClientTypeMedicion = 'registered',
): Promise<boolean> {
    if (clientType === 'unregistered') return true;
    const { data, error } = await supabase.rpc('body_consent_vigente', {
        p_subject: clientId,
        p_school: schoolId,
        p_scope: scope,
    });
    if (error) {
        console.error('[body-consent] no se pudo verificar el consentimiento:', error.message);
        return false;
    }
    return data === true;
}
