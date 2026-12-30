import { describe, expect, it } from 'vitest';
import { BFFError } from '@/lib/api/bffClient';
import { mensajePdf, nombreArchivoPdf, rutaPdfCategoria, rutaPdfFicha } from './pdfApi';

describe('pdfApi', () => {
  it('arma las rutas con la escuela y el periodo', () => {
    expect(rutaPdfFicha('child', 'c1', 's1')).toBe('/api/v1/fichas/child/c1/pdf?school_id=s1');
    expect(rutaPdfFicha('profile', 'u1', 's1', 'p1')).toBe('/api/v1/fichas/profile/u1/pdf?school_id=s1&periodo=p1');
    expect(rutaPdfCategoria('p1', 's1')).toBe('/api/v1/fichas/periodo/p1/categoria/pdf?school_id=s1');
  });

  it('nombre de archivo sin tildes ni símbolos', () => {
    expect(nombreArchivoPdf('Ficha', 'Mateo Peña', 'T3 2026')).toBe('ficha-mateo-pena-t3-2026.pdf');
    expect(nombreArchivoPdf(null, '')).toBe('ficha.pdf');
  });

  it('mensajes: sin permiso, sin evaluación y falla genérica', () => {
    expect(mensajePdf(new BFFError(403, 'descarga_por_envio', null))).toMatch(/rol/);
    expect(mensajePdf(new BFFError(404, 'no_encontrado', null))).toMatch(/evaluación/);
    expect(mensajePdf(new Error('red'))).toMatch(/No se pudo descargar/);
  });
});
