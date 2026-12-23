/**
 * Rutas que ya le prometimos a la gente.
 *
 * El BFF manda correos, WhatsApp y notificaciones con enlaces a estas rutas del
 * frontend (auditado en bff/src el 2026-12-18: `FRONTEND_URL + '/…'`). Hay
 * mensajes ya enviados que siguen en bandejas y chats, y PWAs instaladas con el
 * código anterior. Mientras se migra a V2, CADA UNA de estas rutas debe seguir
 * abriendo algo útil: la misma pantalla, una pantalla nueva en la misma URL, o
 * una redirección declarada.
 *
 * Si vas a mover o borrar una de estas rutas, deja en App.tsx un
 * `<Navigate replace>` hacia su reemplazo (conservando los parámetros) en vez de
 * quitarla, y agrega aquí la ruta nueva si el BFF empieza a mandar la nueva.
 *
 * Al agregar un enlace nuevo en el BFF, súmalo a esta lista.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { matchPath } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { destinoRetirada } from '@/lib/v2/retiradas';

/** [ruta de ejemplo, quién la manda] */
export const RUTAS_PROMETIDAS: ReadonlyArray<readonly [string, string]> = [
  ['/my-payments', 'correos de cobro y de fallo de pago, aviso de glosa'],
  ['/payments-automation', 'aviso de glosa y de fallo de pago al dueño'],
  ['/enrollments', 'banco de horas; regreso del login en reservas públicas'],
  ['/stats', 'entrega de informes a deportistas'],
  ['/children/abc123/reports/def456', 'entrega de informes a acudientes'],
  ['/facturacion/recibo/abc123', 'PDF de la factura SaaS'],
  ['/whatsapp?tab=conversaciones&conversacion=abc123', 'avisos por correo de conversaciones'],
  ['/whatsapp?tab=campanas&campana=abc123', 'reporte de campaña'],
  ['/admin/support', 'aviso de soporte'],
  ['/register?invite=abc123', 'invitaciones por WhatsApp y correo'],
  ['/login', 'bot de WhatsApp'],
  ['/join/mi-escuela', 'QR y enlaces de unión a la escuela'],
  ['/marketplace', 'vista previa al compartir'],
  ['/marketplace/product/abc123', 'vista previa al compartir'],
  ['/marketplace/service/abc123', 'vista previa al compartir'],
  ['/oauth/consent', 'conector MCP'],
];

/**
 * Enlaces YA rotos antes del rediseño (hallados el 2026-12-18). No son del V2: se
 * documentan aquí para no perderlos. Cuando se arreglen, pasan a la lista de arriba.
 *  - `/vendor/:slug`: la página de compartir del BFF (`og-preview.routes.ts`,
 *    GET /share/vendor/:slug) redirige a esta ruta, que no existe en App.tsx
 *    (las tiendas públicas viven en `/tienda/:slug`). Decidir destino.
 */
export const ROTAS_CONOCIDAS: readonly string[] = ['/vendor/:slug'];

describe('las rutas que ya prometimos siguen existiendo', () => {
  const app = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');
  // `path="*"` es la página 404: haría que cualquier enlace roto «existiera».
  const rutas = [...app.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]).filter((r) => r !== '*');

  it.each(RUTAS_PROMETIDAS)('%s (%s)', (href) => {
    const path = href.split(/[?#]/)[0];
    const viva = rutas.some((r) => !!matchPath({ path: r, end: true }, path)) || destinoRetirada(path) !== null;
    expect(viva, `La ruta ${path} ya no existe en App.tsx y no tiene redirección`).toBe(true);
  });
});

describe('enlaces rotos conocidos', () => {
  it('siguen siendo los mismos (si uno se arregla, sácalo de ROTAS_CONOCIDAS)', () => {
    const app = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');
    for (const r of ROTAS_CONOCIDAS) {
      expect(app.includes(`path="${r}"`), `${r} ya existe: sácala de ROTAS_CONOCIDAS y ponla en RUTAS_PROMETIDAS`).toBe(false);
    }
  });
});
