/**
 * Lógica pura del asistente «Activar facturación electrónica» (spec finanzas-v2-front §2.8).
 * Sin React ni red: pasos, validación y mapeo al body de POST /providers/:ownerType/:ownerId.
 * Las credenciales son write-only: este módulo no las registra ni las devuelve en mensajes.
 */
import { CREDIT_NOTE_RANGE_KEY, type InvoiceProviderRow, type SaveProviderBody } from '@/lib/api/invoicing';
import { errorDeNumeroDocumento, normalizarDocumento, type TipoDocumento } from '@/lib/documentoColombia';

export const PASOS_ASISTENTE = ['facturador', 'claves', 'numeracion', 'empresa', 'prueba'] as const;
export type PasoAsistente = (typeof PASOS_ASISTENTE)[number];

export const TITULOS_PASO: Record<PasoAsistente, { titulo: string; pregunta: string }> = {
  facturador: { titulo: 'Tu facturador', pregunta: '¿Con qué empresa facturas?' },
  claves: { titulo: 'Tus claves', pregunta: 'Pega las claves que te dio tu facturador' },
  numeracion: { titulo: 'Tu numeración', pregunta: '¿Con qué consecutivo facturas?' },
  empresa: { titulo: 'Tu empresa', pregunta: '¿Desde cuándo y a quién?' },
  prueba: { titulo: 'Pruébalo', pregunta: 'Empieza en modo pruebas' },
};

export interface DatosAsistente {
  provider: string;
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
  /** Texto: se valida como entero > 0 y se manda como número. */
  numberingRangeId: string;
  creditNoteRangeId: string;
  /** STRING siempre: '05001' no puede volverse 5001. */
  municipioId: string;
  taxExcluded: boolean;
  consumidorFinal: boolean;
  /** Tope en COP para cobrar a consumidor final; opcional. */
  consumidorFinalMaxCop: string;
  /** AAAA-MM-DD o vacío. */
  facturarDesde: string;
}

export type ErroresAsistente = Partial<Record<keyof DatosAsistente, string>>;

export function datosIniciales(existente?: InvoiceProviderRow | null, supported: string[] = []): DatosAsistente {
  const cfg = existente?.config ?? {};
  const texto = (v: unknown) => (v == null ? '' : String(v));
  const desde = texto(cfg.facturar_desde);
  return {
    provider: existente?.provider ?? supported[0] ?? 'factus',
    clientId: '',
    clientSecret: '',
    username: '',
    password: '',
    numberingRangeId: texto(cfg.numbering_range_id),
    creditNoteRangeId: texto(cfg[CREDIT_NOTE_RANGE_KEY]),
    municipioId: texto(cfg.default_municipality_id),
    taxExcluded: cfg.tax_excluded !== false,
    consumidorFinal: cfg.consumidor_final === true,
    consumidorFinalMaxCop: texto(cfg.consumidor_final_max_cop),
    facturarDesde: /^\d{4}-\d{2}-\d{2}$/.test(desde) ? desde : '',
  };
}

/** Entero > 0 escrito solo con dígitos (mismo criterio que el BFF para los rangos). */
export function esEnteroPositivo(v: string): boolean {
  const t = String(v ?? '').trim();
  return /^\d+$/.test(t) && Number.isSafeInteger(Number(t)) && Number(t) > 0;
}

/** Validación del documento de una persona o empresa con la regla única de documentoColombia. */
export function validarDocumento(tipo: TipoDocumento, escrito: string): { valor: string; error: string | null } {
  const valor = normalizarDocumento(tipo, escrito);
  return { valor, error: errorDeNumeroDocumento(tipo, valor) };
}

function fechaIsoValida(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; // palabras-lint: ok · valida una fecha ya escrita (round-trip UTC), no toma "hoy"
}

export interface OpcionesValidacion {
  /** Ya hay un facturador guardado: las claves vacías significan «no las cambio». */
  tieneExistente?: boolean;
  supported?: string[];
}

export function validarPaso(paso: PasoAsistente, d: DatosAsistente, op: OpcionesValidacion = {}): ErroresAsistente {
  const e: ErroresAsistente = {};
  if (paso === 'facturador') {
    if (!d.provider.trim()) e.provider = 'Elige tu facturador.';
    else if (op.supported?.length && !op.supported.includes(d.provider)) e.provider = 'Ese facturador no está disponible todavía.';
  }
  if (paso === 'claves') {
    const campos: Array<[keyof DatosAsistente, string]> = [
      ['clientId', 'el Client ID'], ['clientSecret', 'el Client Secret'], ['username', 'el usuario'], ['password', 'la contraseña'],
    ];
    const escritas = campos.filter(([k]) => String(d[k]).trim() !== '');
    // Con un facturador ya guardado se puede dejar todo en blanco (no se cambian); a medias no.
    const todasVacias = escritas.length === 0;
    if (!(op.tieneExistente && todasVacias)) {
      for (const [k, nombre] of campos) if (!String(d[k]).trim()) e[k] = `Falta ${nombre}.`;
    }
  }
  if (paso === 'numeracion') {
    if (!d.numberingRangeId.trim()) e.numberingRangeId = 'Escribe el número de tu consecutivo de facturas.';
    else if (!esEnteroPositivo(d.numberingRangeId)) e.numberingRangeId = 'Debe ser un número entero mayor que 0.';
    if (d.creditNoteRangeId.trim() && !esEnteroPositivo(d.creditNoteRangeId)) {
      e.creditNoteRangeId = 'Debe ser un número entero mayor que 0 (o déjalo vacío).';
    }
  }
  if (paso === 'empresa') {
    if (d.facturarDesde.trim() && !fechaIsoValida(d.facturarDesde.trim())) e.facturarDesde = 'Revisa la fecha.';
    if (d.consumidorFinalMaxCop.trim() && !esEnteroPositivo(d.consumidorFinalMaxCop)) {
      e.consumidorFinalMaxCop = 'Debe ser un monto entero mayor que 0 (o déjalo vacío).';
    }
  }
  return e;
}

/** Aviso (no bloquea): el código DANE suele ser de 4 o 5 dígitos. */
export function avisoMunicipio(municipioId: string): string | null {
  const t = municipioId.trim();
  return t && !/^\d{4,5}$/.test(t) ? 'El código del municipio suele tener 4 o 5 dígitos. Revísalo.' : null;
}

export function validarTodo(d: DatosAsistente, op: OpcionesValidacion = {}): { ok: boolean; errores: ErroresAsistente; primerPaso: PasoAsistente | null } {
  const errores: ErroresAsistente = {};
  let primerPaso: PasoAsistente | null = null;
  for (const p of PASOS_ASISTENTE) {
    const ep = validarPaso(p, d, op);
    if (Object.keys(ep).length && !primerPaso) primerPaso = p;
    Object.assign(errores, ep);
  }
  return { ok: primerPaso === null, errores, primerPaso };
}

/**
 * Body de POST /providers/:ownerType/:ownerId. El BFF hace MERGE: aquí solo van las claves del
 * asistente. Siempre `sandbox: true` (pasar a producción es una acción aparte) y `enabled`
 * no se manda: una fila nueva nace encendida y una existente conserva su estado.
 * Lanza si los datos no son válidos (no hay forma de armar un body incompleto).
 */
export function construirBodyProvider(d: DatosAsistente, existente?: InvoiceProviderRow | null): SaveProviderBody {
  const { ok } = validarTodo(d, { tieneExistente: !!existente });
  if (!ok) throw new Error('Datos del asistente incompletos o inválidos');

  const credentials: Record<string, string> = {};
  if (d.clientId.trim()) credentials.client_id = d.clientId.trim();
  if (d.clientSecret.trim()) credentials.client_secret = d.clientSecret.trim();
  if (d.username.trim()) credentials.username = d.username.trim();
  if (d.password) credentials.password = d.password;

  const previa = existente?.config ?? {};
  // En config, null borra la clave en el BFF; solo se manda null si había algo que borrar.
  const opcional = (clave: string, valor: unknown): Record<string, unknown> =>
    valor !== undefined && valor !== '' ? { [clave]: valor } : clave in previa ? { [clave]: null } : {};

  const config: Record<string, unknown> = {
    numbering_range_id: Number(d.numberingRangeId.trim()),
    tax_excluded: d.taxExcluded,
    consumidor_final: d.consumidorFinal,
    ...opcional(CREDIT_NOTE_RANGE_KEY, d.creditNoteRangeId.trim() ? Number(d.creditNoteRangeId.trim()) : ''),
    ...opcional('default_municipality_id', d.municipioId.trim()),
    ...opcional('facturar_desde', d.facturarDesde.trim()),
    ...opcional('consumidor_final_max_cop', d.consumidorFinal && d.consumidorFinalMaxCop.trim() ? Number(d.consumidorFinalMaxCop.trim()) : ''),
  };

  return { provider: d.provider, credentials, config, sandbox: true, isDefault: true };
}

export interface EvaluacionFacturador {
  configurado: boolean;
  activo: boolean;
  modo: 'pruebas' | 'produccion' | null;
  /** Lo que falta, en frases para el dueño. */
  faltantes: string[];
  /** Configurado, con numeración de facturas y de correcciones. */
  lista: boolean;
}

export function evaluarFacturador(p: InvoiceProviderRow | null | undefined): EvaluacionFacturador {
  if (!p) return { configurado: false, activo: false, modo: null, faltantes: ['Elegir tu facturador y pegar tus claves'], lista: false };
  const faltantes: string[] = [];
  if (!esEnteroPositivo(String(p.config?.numbering_range_id ?? ''))) faltantes.push('La numeración de tus facturas');
  if (!esEnteroPositivo(String(p.config?.[CREDIT_NOTE_RANGE_KEY] ?? ''))) {
    faltantes.push('La numeración de correcciones (sin ella no podrás corregir una factura mal emitida)');
  }
  if (!p.enabled) faltantes.push('Encender el facturador');
  return {
    configurado: true,
    activo: p.enabled === true,
    modo: p.sandbox === false ? 'produccion' : 'pruebas',
    faltantes,
    lista: faltantes.length === 0,
  };
}
