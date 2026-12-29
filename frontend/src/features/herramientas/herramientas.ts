import data from "./herramientas.json";

/** Metadatos de las calculadoras. Misma lista que la landing (sportmaps.co/herramientas). */
export interface HerramientaMeta {
  slug: string;
  titulo: string;
  categoria: string;
  deporte: string;
  seoTitle: string;
  descripcion: string;
  intro: string;
  faq: [string, string][];
  blog: string | null;
}

export const HERRAMIENTAS = data as unknown as HerramientaMeta[];
export const getHerramienta = (slug: string | undefined) => HERRAMIENTAS.find((h) => h.slug === slug);
export const CATEGORIAS_HERRAMIENTAS = [...new Set(HERRAMIENTAS.map((h) => h.categoria))];
