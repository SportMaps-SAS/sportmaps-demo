// Bandera para mostrar Explorar solo en dev y en la deploy preview de develop.
// - Local (`npm run dev`): true por `import.meta.env.DEV`.
// - Deploy: configurar `VITE_SHOW_EXPLORE=true` en Vercel para el entorno de
//   preview/develop. En staging/prod se deja sin configurar y queda oculto.
// 2026-10-24: APAGADO PARA TODOS (también en dev) hasta terminar el rediseño de
// Explorar. Se prende solo con `VITE_SHOW_EXPLORE=true`. Con la bandera apagada
// la ruta /explorar muestra «Muy pronto» en vez de la pantalla vieja.
export const SHOW_EXPLORE = import.meta.env.VITE_SHOW_EXPLORE === 'true';

// Acudiente V2 (docs/specs/modulos-v2-definicion.md §4): las cinco pestañas
// Inicio · Calendario · Hijos · Pagos · Más. Prendido por defecto. Para volver
// a la versión anterior sin tocar código: `VITE_ACUDIENTE_V2=false` en Vercel
// y redesplegar (la variable se hornea en el build).
export const ACUDIENTE_V2 = import.meta.env.VITE_ACUDIENTE_V2 !== 'false';

// Entrenador y Deportista V2 (docs/specs/entrenador-deportista-v2.md): mismas
// reglas que el acudiente. `false` en Vercel + redesplegar = versión anterior.
export const ENTRENADOR_V2 = import.meta.env.VITE_ENTRENADOR_V2 !== 'false';
export const DEPORTISTA_V2 = import.meta.env.VITE_DEPORTISTA_V2 !== 'false';

// Glosas (aclaraciones) APAGADAS por orden del usuario (2026-11-27, incidente
// Monster): no se abren glosas nuevas desde la app (ni el botón «Glosar» ni el
// interruptor de glosa automática). Las que ya existen se siguen resolviendo en
// la pestaña Glosas. Para un comprobante que es de otro cobro va «Este
// comprobante es de otro cobro» (mover_comprobante_a_cobros). Se prende solo con
// `VITE_GLOSAS_HABILITADAS=true` (el BFF tiene su propia bandera GLOSAS_HABILITADAS).
export const GLOSAS_HABILITADAS = import.meta.env.VITE_GLOSAS_HABILITADAS === 'true';

/**
 * Pura: ¿se muestra el interruptor «Abrir glosa automática»? Con glosas
 * habilitadas, siempre; con glosas apagadas, SOLO si la escuela lo tiene
 * prendido, para que lo pueda apagar (ocultarlo lo dejaba prendido sin salida).
 */
export function mostrarInterruptorAutoGlosa(glosasHabilitadas: boolean, autoGlosaPrendida: boolean | null | undefined): boolean {
  return glosasHabilitadas || autoGlosaPrendida === true;
}

// Finanzas V2 (docs/specs/finanzas-v2-front.md): hub «Dinero» con pestañas y
// facturación electrónica con asistente. Reversa: VITE_FINANZAS_V2=false en Vercel
// y redesplegar: vuelven las páginas actuales, intactas.
export const FINANZAS_V2 = import.meta.env.VITE_FINANZAS_V2 !== 'false';

// Bloqueo por mora de la suscripción SaaS (docs/specs/bloqueo-por-mora-saas.md).
// Apagado por defecto: se enciende con `VITE_BLOQUEO_MORA_SAAS=true` en Vercel
// JUNTO con `BLOQUEO_MORA_SAAS=true` en el BFF (si solo uno está encendido, o se
// ve el muro sin cortar el servidor, o el servidor corta sin explicar).
export const BLOQUEO_MORA_SAAS = import.meta.env.VITE_BLOQUEO_MORA_SAAS === 'true';
