import { describe, expect, it } from 'vitest';
import { BFFError } from '@/lib/api/bffClient';
import { mensajeEnvio, rutaEnviar, rutaEnvio, TEXTO_NO_AL_DIA, textoEnviado } from './envioApi';

describe('envioApi', () => {
  it('rutas con la escuela y el periodo', () => {
    expect(rutaEnvio('child', 'c1', 's1')).toBe('/api/v1/fichas/child/c1/envio?school_id=s1');
    expect(rutaEnviar('child', 'c1', 's1')).toBe('/api/v1/fichas/child/c1/enviar?school_id=s1');
    expect(rutaEnviar('profile', 'u1', 's1', 'p1')).toBe('/api/v1/fichas/profile/u1/enviar?school_id=s1&periodo=p1');
  });

  it('mensajes según la respuesta del BFF', () => {
    expect(mensajeEnvio(new BFFError(409, 'no_al_dia', { error: 'no_al_dia' }))).toBe(TEXTO_NO_AL_DIA);
    expect(mensajeEnvio(new BFFError(429, 'x', { error: 'ya_enviado_hoy' }))).toMatch(/Ya te la enviamos hoy/);
    expect(mensajeEnvio(new BFFError(404, 'x', { error: 'no_encontrado' }))).toMatch(/no está firmada/);
    expect(mensajeEnvio(new BFFError(400, 'x', { error: 'sin_correo' }))).toMatch(/correo registrado/);
    expect(mensajeEnvio(new BFFError(502, 'x', { error: 'no_se_pudo_enviar' }))).toMatch(/No se pudo enviar/);
    expect(mensajeEnvio(new Error('red'))).toMatch(/No se pudo enviar/);
  });

  it('el aviso de envío nombra el correo enmascarado y la vigencia', () => {
    expect(textoEnviado({ destino: 'm***@correo.com', vigencia_dias: 7 })).toBe('Te enviamos el enlace a m***@correo.com. Funciona durante 7 días.');
  });
});
