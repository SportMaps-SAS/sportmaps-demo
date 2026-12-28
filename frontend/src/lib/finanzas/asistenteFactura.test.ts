import { describe, it, expect } from 'vitest';
import type { InvoiceProviderRow } from '@/lib/api/invoicing';
import {
  PASOS_ASISTENTE, construirBodyProvider, datosIniciales, esEnteroPositivo, evaluarFacturador,
  validarDocumento, validarPaso, validarTodo, avisoMunicipio, type DatosAsistente,
} from './asistenteFactura';

const completo = (o: Partial<DatosAsistente> = {}): DatosAsistente => ({
  ...datosIniciales(null, ['factus']),
  clientId: ' cid ', clientSecret: 'sec', username: 'u@x.co', password: ' pa ss ',
  numberingRangeId: '8', creditNoteRangeId: '9', municipioId: '05001', ...o,
});

const prov = (o: Partial<InvoiceProviderRow> = {}): InvoiceProviderRow => ({
  id: 'p1', provider: 'factus', config: { numbering_range_id: 8 }, sandbox: true, is_default: true, enabled: true,
  created_at: '', updated_at: '', ...o,
});

describe('pasos', () => {
  it('son cinco y en orden', () => {
    expect(PASOS_ASISTENTE).toEqual(['facturador', 'claves', 'numeracion', 'empresa', 'prueba']);
  });
});

describe('esEnteroPositivo', () => {
  it.each([['8', true], [' 12 ', true], ['0', false], ['-1', false], ['1.5', false], ['', false], ['abc', false], ['1e3', false]])(
    '%j -> %s', (v, r) => expect(esEnteroPositivo(v as string)).toBe(r),
  );
});

describe('validarPaso', () => {
  it('claves: exige las 4 cuando no hay facturador previo', () => {
    const e = validarPaso('claves', completo({ clientSecret: '', password: '  ' }));
    expect(Object.keys(e).sort()).toEqual(['clientSecret', 'password']);
  });
  it('claves: con facturador previo, todo vacío vale; a medias no', () => {
    const vacio = completo({ clientId: '', clientSecret: '', username: '', password: '' });
    expect(validarPaso('claves', vacio, { tieneExistente: true })).toEqual({});
    expect(Object.keys(validarPaso('claves', { ...vacio, clientId: 'x' }, { tieneExistente: true }))).toHaveLength(3);
  });
  it('numeración: rango de facturas obligatorio y entero > 0; el de correcciones es opcional', () => {
    expect(validarPaso('numeracion', completo({ numberingRangeId: '' })).numberingRangeId).toBeTruthy();
    expect(validarPaso('numeracion', completo({ numberingRangeId: '0' })).numberingRangeId).toBeTruthy();
    expect(validarPaso('numeracion', completo({ creditNoteRangeId: '' }))).toEqual({});
    expect(validarPaso('numeracion', completo({ creditNoteRangeId: '2.5' })).creditNoteRangeId).toBeTruthy();
  });
  it('empresa: fecha real y tope entero', () => {
    expect(validarPaso('empresa', completo({ facturarDesde: '2026-02-30' })).facturarDesde).toBeTruthy();
    expect(validarPaso('empresa', completo({ facturarDesde: '2026-02-28' }))).toEqual({});
    expect(validarPaso('empresa', completo({ consumidorFinalMaxCop: '-5' })).consumidorFinalMaxCop).toBeTruthy();
  });
  it('facturador: debe estar entre los soportados', () => {
    expect(validarPaso('facturador', completo({ provider: 'otro' }), { supported: ['factus'] }).provider).toBeTruthy();
  });
});

describe('validarDocumento (documentoColombia)', () => {
  it('NIT válido sin guion ni DV y NIT con letras inválido', () => {
    expect(validarDocumento('NIT', '901929705').error).toBeNull();
    expect(validarDocumento('NIT', 'ABC').error).toBeTruthy();
    expect(validarDocumento('CC', '').error).toBeTruthy();
  });
});

describe('avisoMunicipio', () => {
  it('avisa solo cuando no parece DANE', () => {
    expect(avisoMunicipio('05001')).toBeNull();
    expect(avisoMunicipio('')).toBeNull();
    expect(avisoMunicipio('1')).toBeTruthy();
  });
});

describe('construirBodyProvider', () => {
  it('arma el body: sandbox true, números como número, municipio como texto, sin enabled', () => {
    const b = construirBodyProvider(completo());
    expect(b).toEqual({
      provider: 'factus',
      credentials: { client_id: 'cid', client_secret: 'sec', username: 'u@x.co', password: ' pa ss ' },
      config: {
        numbering_range_id: 8, tax_excluded: true, consumidor_final: false,
        credit_note_numbering_range_id: 9, default_municipality_id: '05001',
      },
      sandbox: true,
      isDefault: true,
    });
    expect('enabled' in b).toBe(false);
  });
  it('consumidor_final_max_cop solo si consumidor final está activo', () => {
    expect(construirBodyProvider(completo({ consumidorFinal: true, consumidorFinalMaxCop: '500000' })).config.consumidor_final_max_cop).toBe(500000);
    expect(construirBodyProvider(completo({ consumidorFinal: false, consumidorFinalMaxCop: '500000' })).config).not.toHaveProperty('consumidor_final_max_cop');
  });
  it('con existente: credenciales vacías se omiten y una clave opcional vaciada va como null', () => {
    const ex = prov({ config: { numbering_range_id: 8, credit_note_numbering_range_id: 9, facturar_desde: '2026-01-01' } });
    const b = construirBodyProvider(completo({ clientId: '', clientSecret: '', username: '', password: '', creditNoteRangeId: '', facturarDesde: '' }), ex);
    expect(b.credentials).toEqual({});
    expect(b.config.credit_note_numbering_range_id).toBeNull();
    expect(b.config.facturar_desde).toBeNull();
  });
  it('lanza con datos inválidos en vez de armar un body a medias', () => {
    expect(() => construirBodyProvider(completo({ numberingRangeId: '0' }))).toThrow();
    expect(() => construirBodyProvider(completo({ clientSecret: '' }))).toThrow();
  });
  it('el mensaje del error no contiene secretos', () => {
    try { construirBodyProvider(completo({ numberingRangeId: 'x', clientSecret: 'TOPSECRET' })); } catch (e) {
      expect(String((e as Error).message)).not.toContain('TOPSECRET');
    }
  });
});

describe('validarTodo', () => {
  it('devuelve el primer paso con error', () => {
    expect(validarTodo(completo({ numberingRangeId: '' })).primerPaso).toBe('numeracion');
    expect(validarTodo(completo()).ok).toBe(true);
  });
});

describe('evaluarFacturador', () => {
  it('sin facturador: no configurado', () => {
    const e = evaluarFacturador(null);
    expect(e.configurado).toBe(false);
    expect(e.lista).toBe(false);
  });
  it('sin rango de correcciones: falta y lo explica', () => {
    const e = evaluarFacturador(prov());
    expect(e.lista).toBe(false);
    expect(e.faltantes.join(' ')).toMatch(/corregir una factura/);
    expect(e.modo).toBe('pruebas');
  });
  it('completo y encendido en producción: lista', () => {
    const e = evaluarFacturador(prov({ sandbox: false, config: { numbering_range_id: 8, credit_note_numbering_range_id: 9 } }));
    expect(e).toMatchObject({ lista: true, activo: true, modo: 'produccion', faltantes: [] });
  });
  it('apagado: lo dice', () => {
    expect(evaluarFacturador(prov({ enabled: false })).faltantes).toContain('Encender el facturador');
  });
});
