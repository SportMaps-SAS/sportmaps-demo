import { describe, expect, it } from 'vitest';
import { BFFError } from '@/lib/api/bffClient';
import {
  estadoEnlace, esNoDisponible, mensajeCrear, rutaContacto, rutaEstado, textoMotivo, urlPdfPublico,
} from './scoutingApi';

describe('scoutingApi', () => {
  it('rutas', () => {
    expect(rutaEstado('child', 'c1')).toBe('/api/v1/scouting/child/c1/estado');
    expect(rutaContacto('s 1')).toBe('/api/v1/scouting/contacto?school_id=s%201');
  });

  it('motivos en español claro', () => {
    expect(textoMotivo('no_habilitado')).toMatch(/no está disponible para esta escuela/);
    expect(textoMotivo('edad_minima')).toMatch(/edad mínima/);
    expect(textoMotivo('sin_evaluacion_firmada')).toMatch(/evaluación firmada/);
    expect(textoMotivo('no_es_titular')).toMatch(/acudiente/);
    expect(textoMotivo('raro')).toMatch(/no se puede compartir/);
  });

  it('estado del enlace', () => {
    const ahora = new Date('2026-12-30T12:00:00Z');
    expect(estadoEnlace({ expira_en: '2027-01-10T00:00:00Z', revocado_en: null }, ahora)).toBe('vigente');
    expect(estadoEnlace({ expira_en: '2026-12-01T00:00:00Z', revocado_en: null }, ahora)).toBe('vencido');
    expect(estadoEnlace({ expira_en: '2027-01-10T00:00:00Z', revocado_en: '2026-12-29T00:00:00Z' }, ahora)).toBe('revocado');
  });

  it('url del pdf con el nombre', () => {
    expect(urlPdfPublico('https://x.co/p/t/pdf', 'Ana Ruiz')).toBe('https://x.co/p/t/pdf?nombre=Ana%20Ruiz');
    expect(urlPdfPublico('https://x.co/p?a=1', 'Ana')).toBe('https://x.co/p?a=1&nombre=Ana');
    expect(urlPdfPublico('https://x.co/p/t/pdf?nombre=Ana%20Ruiz', 'Ana Ruiz')).toBe('https://x.co/p/t/pdf?nombre=Ana%20Ruiz');
    expect(urlPdfPublico('/api/v1/public/scouting/t/pdf', 'Ana')).toMatch(/\/api\/v1\/public\/scouting\/t\/pdf\?nombre=Ana$/);
  });

  it('mensajes al crear', () => {
    expect(mensajeCrear(new BFFError(429, 'x', { error: 'demasiados_enlaces' }))).toMatch(/Revoca alguno/);
    expect(mensajeCrear(new BFFError(409, 'x', { error: 'edad_minima' }))).toMatch(/edad mínima/);
    expect(mensajeCrear(new BFFError(403, 'x'))).toMatch(/acudiente/);
    expect(mensajeCrear(new BFFError(403, 'x', { error: 'menor_con_cuenta_propia' }))).toMatch(/menor de edad/);
    expect(mensajeCrear(new Error('red'))).toMatch(/No se pudo crear/);
    expect(mensajeCrear(new BFFError(409, 'x', { error: 'vista_previa_desactualizada' }))).toMatch(/revisa de nuevo/);
    expect(esNoDisponible(new BFFError(503, 'x', { error: 'scouting_no_disponible' }))).toBe(true);
  });
});
