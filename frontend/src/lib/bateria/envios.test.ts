import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/lib/api/bffClient', () => ({ bffClient: {}, BFFError: class extends Error {} }));

import { pendientesDeEnvio, resumenDeLote, textoEnvio, ultimoEnvioPorAspirante, type Envio } from './envios';

const envio = (p: Partial<Envio>): Envio => ({
  resultado_id: 'r1', aspirante_id: 'a1', via: 'ventana', estado: 'enviado', created_at: '2026-12-17T15:00:00Z', ...p,
});

describe('envíos del informe', () => {
  it('se queda con el último envío bueno de cada aspirante; los fallidos no cuentan', () => {
    const m = ultimoEnvioPorAspirante([
      envio({ created_at: '2026-12-10T15:00:00Z', via: 'manual' }),
      envio({ created_at: '2026-12-17T15:00:00Z', via: 'plantilla' }),
      envio({ created_at: '2026-12-18T15:00:00Z', estado: 'fallido' }),
      envio({ aspirante_id: 'a2', estado: 'fallido' }),
    ]);
    expect(m.get('a1')?.via).toBe('plantilla');
    expect(m.has('a2')).toBe(false);
  });

  it('dice por dónde salió y cuándo', () => {
    expect(textoEnvio(envio({}))).toBe('Enviado por WhatsApp el 17 de dic');
    expect(textoEnvio(envio({ via: 'manual' }))).toBe('Enviado a mano el 17 de dic');
  });

  it('en lote solo van los cerrados que no se han enviado', () => {
    const lista = [
      { aspirante: { id: 'a1' }, fila: { estado: 'cerrado' } },
      { aspirante: { id: 'a2' }, fila: { estado: 'cerrado' } },
      { aspirante: { id: 'a3' }, fila: { estado: 'borrador' } },
      { aspirante: { id: 'a4' }, fila: null },
    ];
    expect(pendientesDeEnvio(lista, ultimoEnvioPorAspirante([envio({})])).map((x) => x.aspirante.id)).toEqual(['a2']);
  });

  it('resume el lote en palabras', () => {
    expect(resumenDeLote({ enviados: 3, manuales: 2, errores: 1 })).toBe('3 enviados, 2 para enviar a mano y 1 con problema.');
    expect(resumenDeLote({ enviados: 1, manuales: 0, errores: 0 })).toBe('1 enviado.');
    expect(resumenDeLote({ enviados: 0, manuales: 0, errores: 0 })).toBe('No había informes por enviar.');
  });
});
