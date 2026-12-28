/**
 * Lo que solo DECIDE la escuela (Monster 2026-12-01): un alumno preguntó si podía ir a la sesión de hoy de Superliga
 * porque el profe ya lo había visto jugar, y el bot dio vueltas («escríbele aquí mismo a la escuela», estando ya en
 * ese chat). Un visto bueno, una excepción, un permiso o un cupo especial no los da el bot: se dice UNA vez «Le aviso
 * a la escuela y te responde por aquí» y la conversación queda en el buzón; si insiste, solo el buzón (sin repetir).
 *
 * Pura: quien llama pone el envío y el buzón.
 */
import { normalizarFrase, type FilaReciente } from './whatsapp-reglas-turno';

export const TEXTO_DECISION_DE_LA_ESCUELA = 'Le aviso a la escuela y te responde por aquí 🙌';
export const PASO_DECISION_DE_LA_ESCUELA = 'decision_de_la_escuela';

/**
 * Señal REAL de excepción: un visto bueno, un cupo especial, «ya me vio jugar», «me dejan ir». («Permiso» suelto no:
 * «¿necesito permiso para llevar a mi hijo?» es una pregunta normal; auditoría 2026-12-01, H1.)
 */
const PIDE_EXCEPCION = /\b(visto bueno|excepcion|cupo especial|me autoriz\w+|autorizacion|(el|la) (profe|profesor|profesora|entrenador|entrenadora|coach) (ya )?(me|lo|la|nos) (vio|vieron|conoce|dijo|aprobo|invito)|(ya )?me (vio|vieron|ha visto|habia visto|han visto|habian visto) jugar|a quien le (escribo|pregunto|digo) para (saber )?si (puedo|podria)|ya me conocen|me dijeron que (podia|puedo|podria)|(me|lo|la) dejan (ir|entrar|asistir|entrenar|jugar))\b/;
/** «¿Puedo ir / asistir / entrenar … hoy / mañana / a la sesión / al entreno?» */
const PUEDE_IR = /\b(puedo|podria|puede|podemos|pueden) (ir|asistir|entrenar|participar|unirme|sumarme|llegar|pasar|jugar)\b/;
const SESION_CONCRETA = /\b(hoy|manana|esta (noche|tarde)|sesion|sesiones|entreno|entrenamiento|practica|superliga)\b/;
/** Lo que es el flujo normal de un interesado (clase de prueba, ir a ver / conocer): nunca es una «decisión». */
const FLUJO_NORMAL = /\b(clases? de (prueba|cortesia)|(entrenamiento|entreno|sesion|clase|practica) de prueba|(ir|pasar|venir|asistir) a (ver|mirar|conocer)|conocer(los|las)?|visitar(los|las)?)\b/;

/**
 * ¿Pide algo que solo decide la escuela? Pura.
 *  · Una señal real de excepción (visto bueno, «ya me vio jugar», cupo especial, «me dejan ir»): sí.
 *  · «¿Puedo ir hoy a la sesión?» solo de quien YA tiene historia con el club (`conHistoria`): para un interesado
 *    nuevo es el flujo normal (clase de prueba, convocatoria).
 *  · Nunca si habla de clase de prueba, de ir a ver o conocer, ni una ausencia («no puede asistir hoy»).
 */
export function pideDecisionDeLaEscuela(texto: string | null | undefined, o: { conHistoria?: boolean } = {}): boolean {
    const t = normalizarFrase(texto);
    if (!t || FLUJO_NORMAL.test(t)) return false;
    if (PIDE_EXCEPCION.test(t)) return true;
    // «No puede asistir hoy» es una ausencia, no un pedido.
    if (/\bno (puedo|puede|podemos|pueden|podria|podre|alcanzo|alcanza|va|voy|vamos)\b/.test(t)) return false;
    return !!o.conHistoria && PUEDE_IR.test(t) && SESION_CONCRETA.test(t);
}

/** ¿El texto podría ser un pedido de sesión (sin la señal fuerte)? Para leer la historia solo cuando hace falta. Pura. */
export function podriaPedirSesion(texto: string | null | undefined): boolean {
    const t = normalizarFrase(texto);
    return !!t && !FLUJO_NORMAL.test(t) && PUEDE_IR.test(t) && SESION_CONCRETA.test(t);
}

/** ¿Ya se le dijo «Le aviso a la escuela…» en las últimas `horas`? Entonces no se repite. Pura. */
export function decisionYaAvisada(recientes: readonly FilaReciente[], ahora = Date.now(), horas = 24): boolean {
    const desde = ahora - horas * 3600_000;
    return recientes.some((f) => f.direction === 'outbound' && f.payload?.step === PASO_DECISION_DE_LA_ESCUELA
        && new Date(f.wa_timestamp || f.created_at || 0).getTime() >= desde);
}
