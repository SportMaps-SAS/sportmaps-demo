import { useState } from 'react';

export const MIN_YEAR = 2000;
export const MAX_YEAR = 2100;

/** Año válido (entero 2000-2100) o null si el texto está vacío / fuera de rango. Nunca Number('') = 0. */
export function parseYear(raw: string | number | null | undefined): number | null {
    if (raw === null || raw === undefined) return null;
    const t = String(raw).trim();
    if (t === '') return null;
    const n = Number(t);
    if (!Number.isInteger(n) || n < MIN_YEAR || n > MAX_YEAR) return null;
    return n;
}

/**
 * Estado de un campo «Año»: `text` es lo que se ve (se puede borrar y teclear),
 * `year` solo cambia cuando el texto es un año válido (ignora vacío/fuera de rango).
 */
export function useYearInput(initial: number) {
    const [year, setYear] = useState(initial);
    const [text, setTextRaw] = useState(String(initial));
    const setText = (v: string) => {
        setTextRaw(v);
        const y = parseYear(v);
        if (y !== null) setYear(y);
    };
    /** Al salir del campo, devuelve el texto al último año válido. */
    const onBlur = () => setTextRaw(String(year));
    return { year, text, setText, onBlur, invalid: parseYear(text) === null };
}
