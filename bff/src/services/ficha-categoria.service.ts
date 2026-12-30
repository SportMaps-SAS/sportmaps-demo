/**
 * Resumen por categoría para el PDF (U5): convierte el tablero del periodo en las filas del
 * resumen del equipo. Puro: sin red ni base (el tablero ya viene armado y autorizado).
 *
 * Reglas de privacidad:
 *  - Sin ranking: el orden lo pone el dibujo (alfabético), aquí no se ordena por nota.
 *  - Solo lo que el entrenador y la administración ya ven en el tablero; nada de salud ni documento.
 */
import { bandaDe, mediaPonderada, type Puntaje } from './ficha-jugador.service';
import type { DeportistaTablero, TableroPeriodo } from './ficha-tablero.service';
import type { CategoriaPdf, FilaCategoria } from '../utils/fichaPdf';

function mediaDe(d: DeportistaTablero, puntajes: Record<string, number | null>): number | null {
    const ps: Puntaje[] = d.atributos.map((a) => ({
        attr_key: a.attr_key, nombre: a.nombre, peso: a.peso, orden: a.orden, puntaje: puntajes[a.attr_key] ?? null,
    }));
    return mediaPonderada(ps).media;
}

export function filaDeDeportista(d: DeportistaTablero, posiciones: TableroPeriodo['posiciones']): FilaCategoria {
    const ev = d.evaluacion;
    // La media guardada al firmar manda; en borrador se calcula con la misma regla.
    const media = ev ? (ev.status === 'firmada' && ev.media !== null ? ev.media : mediaDe(d, ev.puntajes)) : null;
    const previa = d.anterior ? mediaDe(d, d.anterior.puntajes) : null;
    const sigla = posiciones.find((p) => p.position_key === d.position_key)?.sigla ?? null;
    return {
        nombre: d.nombre,
        numero: null,
        posicion: sigla,
        media,
        banda: media === null ? null : bandaDe(media),
        vs_anterior: media !== null && previa !== null ? media - previa : null,
        asistencia_pct: null,
        estado: !ev ? 'sin_evaluar' : ev.status === 'firmada' ? 'firmada' : 'borrador',
        firmada_en: ev?.status === 'firmada' ? ev.firmada_en : null,
        serie: [previa, media],
    };
}

/** Promedio del grupo por atributo, solo si TODOS los evaluados comparten los mismos atributos. */
export function promediosComunes(ds: DeportistaTablero[]): Array<{ nombre: string; valor: number }> {
    const evaluados = ds.filter((d) => d.evaluacion && Object.values(d.evaluacion.puntajes).some((v) => v !== null));
    if (evaluados.length === 0) return [];
    const claves = (d: DeportistaTablero) => d.atributos.map((a) => a.attr_key).sort().join('|');
    const base = claves(evaluados[0]);
    if (evaluados.some((d) => claves(d) !== base)) return [];
    return evaluados[0].atributos.map((a) => {
        const vs = evaluados.map((d) => d.evaluacion!.puntajes[a.attr_key]).filter((v): v is number => typeof v === 'number');
        return vs.length ? { nombre: a.nombre, valor: Math.round(vs.reduce((s, v) => s + v, 0) / vs.length) } : null;
    }).filter((x): x is { nombre: string; valor: number } => x !== null);
}

export function categoriaDesdeTablero(t: TableroPeriodo, entrenadores: string[] = []): CategoriaPdf {
    return {
        equipo: t.equipo.name,
        deporte: t.equipo.sport,
        periodo: { nombre: t.periodo.nombre, inicio: t.periodo.inicio, fin: t.periodo.fin },
        entrenadores,
        filas: t.deportistas.map((d) => filaDeDeportista(d, t.posiciones)),
        promedios: promediosComunes(t.deportistas),
    };
}
