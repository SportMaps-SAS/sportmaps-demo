/**
 * Versión VIGENTE de los documentos legales, del lado del servidor.
 *
 * Espejo de `frontend/src/lib/legalVersions.ts`. El BFF valida contra esta tabla la
 * versión que declara el cliente: nunca guarda una versión arbitraria como aceptada.
 * `legal-versions.test.ts` falla si los dos archivos difieren.
 *
 * Subir de versión = editar los DOS archivos y el texto de la página. Sube versión
 * (y fuerza la reaceptación de ESE documento) solo si cambian finalidades,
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
