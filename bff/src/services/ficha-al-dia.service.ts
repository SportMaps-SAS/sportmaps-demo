/**
 * «Al día» para recibir la ficha en PDF. Es la MISMA regla del paz y salvo de la base
 * (`tg_paz_y_salvo_exige_al_dia`, migración 20261125162425): un cobro está vencido si su estado es
 * 'overdue', o si está 'pending'/'partial' con `due_date` anterior a hoy (hora de Bogotá). Cuentan
 * los cobros del deportista y los de la familia sin deportista (child_id nulo con el mismo acudiente).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SubjectType } from './ficha-jugador.service';

type Fila = Record<string, any>;

export const hoyBogota = (ahora: Date = new Date()): string =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ahora);

export function esVencido(p: { status: string | null; due_date: string | null }, hoy: string): boolean {
    if (p.status === 'overdue') return true;
    return (p.status === 'pending' || p.status === 'partial') && !!p.due_date && p.due_date.slice(0, 10) < hoy;
}

async function leer(q: PromiseLike<{ data: any; error: any }>, que: string): Promise<Fila[]> {
    const { data, error } = await q;
    if (error) throw new Error(`ficha-al-dia: ${que}: ${error.message ?? error}`);
    return (data ?? []) as Fila[];
}

const COLS = 'id, status, due_date';

/** Cantidad de cobros vencidos del deportista (y de su familia sin deportista) en la escuela. */
export async function cobrosVencidos(
    db: SupabaseClient,
    o: { schoolId: string; subjectType: SubjectType; subjectId: string; hoy?: string },
): Promise<number> {
    const hoy = o.hoy ?? hoyBogota();
    let filas: Fila[] = [];
    if (o.subjectType === 'child') {
        const propios = await leer(db.from('payments').select(COLS).eq('school_id', o.schoolId).eq('child_id', o.subjectId), 'cobros del niño');
        const hijo = await leer(db.from('children').select('parent_id').eq('id', o.subjectId), 'acudiente');
        const parent = hijo[0]?.parent_id as string | null | undefined;
        const familia = parent
            ? await leer(db.from('payments').select(COLS).eq('school_id', o.schoolId).is('child_id', null).eq('parent_id', parent), 'cobros de la familia')
            : [];
        filas = [...propios, ...familia];
    } else if (o.subjectType === 'profile') {
        const propios = await leer(db.from('payments').select(COLS).eq('school_id', o.schoolId).eq('user_id', o.subjectId), 'cobros del deportista');
        const familia = await leer(db.from('payments').select(COLS).eq('school_id', o.schoolId).is('child_id', null).eq('parent_id', o.subjectId), 'cobros como acudiente');
        filas = [...propios, ...familia];
    } else {
        filas = await leer(db.from('payments').select(COLS).eq('school_id', o.schoolId).eq('unregistered_athlete_id', o.subjectId), 'cobros del deportista sin cuenta');
    }
    const vistos = new Set<string>();
    return filas.filter((p) => !vistos.has(p.id) && vistos.add(p.id) && esVencido(p as any, hoy)).length;
}
