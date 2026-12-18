/**
 * Versión vigente de los documentos legales. UNA sola fuente en el frontend.
 *
 * Hay un espejo en el BFF (`bff/src/config/legal-versions.ts`) que valida la versión
 * que llega del cliente: no acepta versiones arbitrarias. Un test de paridad
 * (`bff/src/config/legal-versions.test.ts`) falla si los dos archivos difieren.
 *
 * Subir de versión = editar los DOS archivos y el texto de la página. Sube versión
 * (y por tanto fuerza la reaceptación de ESE documento) solo si cambian finalidades,
 * proveedores, derechos o cláusulas; un cambio tipográfico NO sube versión.
 *
 * Ver docs/specs/legal-acceptances-plan.md §5.
 */
export const LEGAL_DOCS = ['terms', 'privacy'] as const;
export type LegalDoc = (typeof LEGAL_DOCS)[number];

export const LEGAL_VERSIONS: Record<LegalDoc, string> = {
  terms: '3.0',
  privacy: '3.0',
};

export const LEGAL_FECHAS: Record<LegalDoc, string> = {
  terms: '16 de diciembre de 2026',
  privacy: '16 de diciembre de 2026',
};
