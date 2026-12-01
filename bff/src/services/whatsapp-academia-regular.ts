/**
 * La academia REGULAR no es la convocatoria (Monster 2026-12-01). Quien pregunta por las clases de todo el año, la
 * mensualidad o «entrenar normal» no busca una convocatoria: el bot no lo empuja a ella. Le da lo público (sedes y su
 * dirección registrada) y los valores de la mensualidad SOLO si están en los datos de la escuela; si no, la escuela
 * los confirma por el chat (y se le avisa). El modelo no redacta nada de esto: el código pone los datos.
 *
 * Pura: quien llama lee las sedes y los precios, envía y abre el buzón.
 */
import { normalizarFrase } from './whatsapp-reglas-turno';

export const PASO_ACADEMIA_REGULAR = 'academia_regular';

/** «academia regular», «clases normales», «entrenar todo el año», «la mensualidad», «no quiero la convocatoria». */
const PIDE_REGULAR = [
    /\b(academia|clases?|entrenamientos?|entrenos?|escuela|grupos?|programa)\b.{0,25}\b(regular(es)?|normal(es)?|permanente(s)?|todo el ano|de siempre|mensual(es)?|fij[oa]s?)\b/,
    /\b(entrenar|entrene|entrenara|clases)\b.{0,20}\b(todo el ano|cada semana|semanalmente|de forma permanente)\b/,
    /\bno (quiero|busco|me interesa|es|era)\b.{0,15}\b(la |las |una |unas )?convocatorias?\b/,
    /\b(cuanto|valor|precio|costo)\b.{0,25}\b(mensualidad|mes de clases|clases al mes)\b/,
];

/** ¿Pide la academia regular (no la convocatoria)? Pura. */
export function pideAcademiaRegular(texto: string | null | undefined): boolean {
    const t = normalizarFrase(texto);
    return !!t && PIDE_REGULAR.some((re) => re.test(t));
}

/**
 * «Además de las convocatorias, la escuela tiene la academia regular 🙌 Sedes: … » + los valores de los datos, o «Los
 * valores de la mensualidad y los horarios te los confirma la escuela por aquí». Nunca inventa ni cotiza. Pura.
 */
export function textoAcademiaRegular(d: {
    sedes: { name: string | null; address: string | null }[];
    precios: string | null;
}): string {
    const sedes = d.sedes.filter((s) => s.name?.trim())
        .map((s) => `• *${s.name!.trim()}*${s.address?.trim() ? ` — ${s.address.trim()}` : ''}`);
    const partes = ['Además de las convocatorias, la escuela tiene la academia regular 🙌'];
    if (sedes.length) partes.push(`Sedes:\n${sedes.join('\n')}`);
    partes.push(d.precios?.trim()
        ? `${d.precios.trim()}\n\nLos horarios y el grupo que te corresponde te los confirma la escuela por aquí.`
        : 'Los valores de la mensualidad y los horarios te los confirma la escuela por aquí; ya le pasé tu mensaje.');
    return partes.join('\n\n');
}
