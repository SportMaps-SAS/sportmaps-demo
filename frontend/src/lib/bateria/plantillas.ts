/**
 * Plantillas SportMaps de batería (F5, spec §10 F5 y D10): payloads listos para
 * bateria_guardar_definicion. El club las copia y las ajusta; no traen baremo (el
 * club lo carga o lo pega desde Excel).
 *
 *  - «Voleibol técnico y físico»: la MISMA estructura de la batería sembrada para el
 *    primer club (16 pruebas, campos, aplica_a y reglas: los tipos de cálculo son los
 *    del spec §3–§4.2), pero con instructivos genéricos escritos por SportMaps. Los
 *    textos y dibujos del manual de ese club son suyos y NO se copian (D10).
 *  - «Físicas generales»: para cualquier deporte, sin posiciones.
 *
 * Posiciones de voleibol: claves de ficha_jugador_posiciones (plantilla SportMaps).
 */
import type { DefinicionPayload, PruebaPayload } from './configuracion';

export interface PlantillaBateria {
  id: 'voleibol_tecnico_fisico' | 'fisicas_generales';
  nombre: string;
  descripcion: string;
  payload: DefinicionPayload;
}

const rep = (clave: string, nombre: string, instructivo: string): PruebaPayload => ({
  clave, nombre, grupo: 'fisica', calculo: 'repeticiones',
  campos: [{ clave: 'valor', etiqueta: 'Repeticiones', max: 150 }], reglas: {}, total: null, unidad: 'rep',
  aplica_a: null, por_posicion: {}, instructivo,
});

const flexibilidad = (instructivo: string): PruebaPayload => ({
  clave: 'flexibilidad', nombre: 'Flexibilidad', grupo: 'fisica', calculo: 'mejor_intento',
  campos: [
    { clave: 'intento_1', etiqueta: 'Intento 1 (cm)', min: -50, max: 60 },
    { clave: 'intento_2', etiqueta: 'Intento 2 (cm)', min: -50, max: 60 },
  ],
  reglas: {}, total: null, unidad: 'cm', aplica_a: null, por_posicion: {}, instructivo,
});

const estatura = (instructivo: string): PruebaPayload => ({
  clave: 'estatura', nombre: 'Estatura', grupo: 'medida', calculo: 'medida',
  campos: [{ clave: 'valor', etiqueta: 'Estatura (cm)', min: 60, max: 230 }],
  reglas: {}, total: null, unidad: 'cm', aplica_a: null, por_posicion: {}, instructivo,
});

const salto = (clave: string, nombre: string, intentos: number, instructivo: string): PruebaPayload => ({
  clave, nombre, grupo: 'medida', calculo: 'diferencia',
  campos: intentos === 1
    ? [{ clave: 'altura', etiqueta: 'Altura que tocó (cm)', min: 80, max: 420 }]
    : Array.from({ length: intentos }, (_, i) => ({ clave: `intento_${i + 1}`, etiqueta: `Intento ${i + 1} (cm)`, min: 80, max: 420 })),
  reglas: { ref: 'alcance' }, total: null, unidad: 'cm', aplica_a: null, por_posicion: {}, instructivo,
});

/** Orden 1..n en el orden de la lista. */
function numerar(lista: PruebaPayload[]): PruebaPayload[] {
  return lista.map((p, i) => ({ ...p, orden: i + 1 }));
}

const NO_PASADORES = ['punta', 'central', 'opuesto', 'libero'];
const ATACAN = ['armador', 'punta', 'central', 'opuesto'];

const VOLEIBOL: PruebaPayload[] = numerar([
  {
    clave: 'saque', nombre: 'Saque con dirección', grupo: 'tecnica', calculo: 'aciertos',
    campos: [
      { clave: 'z1', etiqueta: 'Zona 1', max: 5 },
      { clave: 'z6', etiqueta: 'Zona 6', max: 5 },
      { clave: 'z5', etiqueta: 'Zona 5', max: 5 },
      { clave: 'adelante', etiqueta: 'Adelante 2-3-4', max: 5 },
    ],
    reglas: {}, total: 20, unidad: '%', aplica_a: null, por_posicion: {},
    instructivo: 'Marca en la cancha contraria tres zonas de fondo (1, 6 y 5) y una zona de adelante. El deportista hace 5 saques a cada zona, desde detrás de la línea de fondo. Anota cuántos cayeron en la zona pedida (de 0 a 5 por zona).',
  },
  {
    clave: 'recepcion', nombre: 'Recepción', grupo: 'tecnica', calculo: 'calidad_ponderada',
    campos: [
      { clave: 'dp', etiqueta: 'Doble positiva (DP)', max: 20, peso: 1 },
      { clave: 'p', etiqueta: 'Positiva (P)', max: 20, peso: 0.5 },
      { clave: 'e', etiqueta: 'Exclamativa (E)', max: 20, peso: 0.5 },
    ],
    reglas: {}, total: 20, unidad: '%', aplica_a: null, por_posicion: {},
    instructivo: 'Recibe 20 saques. Dibuja junto a la red un objetivo pequeño (doble positiva), uno más grande alrededor (positiva) y el resto de la zona de ataque (exclamativa). Lo que sale de ahí es negativa y no se anota: sale sola.',
  },
  {
    clave: 'armado', nombre: 'Armado', grupo: 'tecnica', calculo: 'aciertos',
    campos: [
      { clave: 'z4', etiqueta: 'Zona 4', max: 7 },
      { clave: 'z3', etiqueta: 'Zona 3', max: 6 },
      { clave: 'z2', etiqueta: 'Zona 2', max: 7 },
    ],
    reglas: {}, total: 20, unidad: '%', aplica_a: ['armador'], por_posicion: {},
    instructivo: 'Solo para armadores. Pon un objetivo cerca de la red en las zonas 4, 3 y 2. Arma 7 balones a la 4, 6 a la 3 y 7 a la 2. Anota los que caen en el objetivo.',
  },
  {
    clave: 'levantada', nombre: 'Levantada', grupo: 'tecnica', calculo: 'calidad_ponderada',
    campos: [
      { clave: 'dentro_z5', etiqueta: 'Desde zona 5 · dentro', max: 7, peso: 1, grupo: 'z5' },
      { clave: 'cerca_z5', etiqueta: 'Desde zona 5 · cerca', max: 7, peso: 0.5, grupo: 'z5' },
      { clave: 'dentro_z6', etiqueta: 'Desde zona 6 · dentro', max: 6, peso: 1, grupo: 'z6' },
      { clave: 'cerca_z6', etiqueta: 'Desde zona 6 · cerca', max: 6, peso: 0.5, grupo: 'z6' },
      { clave: 'dentro_z1', etiqueta: 'Desde zona 1 · dentro', max: 7, peso: 1, grupo: 'z1' },
      { clave: 'cerca_z1', etiqueta: 'Desde zona 1 · cerca', max: 7, peso: 0.5, grupo: 'z1' },
    ],
    reglas: { grupos: { z5: 7, z6: 6, z1: 7 } }, total: 20, unidad: '%', aplica_a: NO_PASADORES, por_posicion: {},
    instructivo: 'Para todos menos los armadores. Desde el fondo (zonas 5, 6 y 1) el deportista levanta hacia un objetivo junto a la red. Por cada zona anota cuántas cayeron dentro del objetivo y cuántas cerca. Dentro + cerca no pasa de los balones de esa zona.',
  },
  {
    clave: 'ataque', nombre: 'Ataque', grupo: 'tecnica', calculo: 'aciertos',
    campos: [{ clave: 'si', etiqueta: 'Remates en la zona buena', max: 20 }],
    reglas: {}, total: 20, unidad: '%', aplica_a: ATACAN,
    por_posicion: { armador: 'Desde zona 2', punta: 'Desde zona 4', central: 'Desde zona 3', opuesto: 'Desde zona 2' },
    instructivo: 'Ataca 20 balones desde la zona de su posición. Marca en la cancha contraria las zonas buenas y las malas antes de empezar, y que sean siempre las mismas. Anota cuántos remates cayeron en zona buena. El líbero no hace esta prueba.',
  },
  {
    clave: 'defensa', nombre: 'Defensa', grupo: 'tecnica', calculo: 'calidad_ponderada',
    campos: [
      { clave: 'positiva', etiqueta: 'Positiva', max: 20, peso: 1 },
      { clave: 'exclamativa', etiqueta: 'Exclamativa', max: 20, peso: 0.5 },
    ],
    reglas: {}, total: 20, unidad: '%', aplica_a: null,
    por_posicion: { armador: 'Zona 1', punta: 'Zona 6', central: 'Zona 5', opuesto: 'Zona 1', libero: 'Zona 5' },
    instructivo: 'Defiende 20 balones atacados desde la red, siempre por el mismo entrenador. Positiva: el balón queda jugable cerca de la red. Exclamativa: queda en juego pero lejos. Lo demás es negativa y sale sola.',
  },
  rep('abdominales', 'Abdominales (1 min)', 'Boca arriba, rodillas dobladas y pies sujetos. Cuenta las repeticiones completas en 1 minuto.'),
  rep('flexiones', 'Flexiones de brazos (1 min)', 'Cuerpo recto, baja hasta que el codo quede en ángulo recto. Cuenta las completas en 1 minuto. Si apoya las rodillas, anótalo en la observación.'),
  rep('lumbares', 'Lumbares (1 min)', 'Boca abajo, piernas sujetas, manos detrás de la cabeza. Sube hasta quedar recto y vuelve a bajar. Cuenta las completas en 1 minuto.'),
  rep('sentadillas', 'Sentadillas (1 min)', 'De pie frente a una silla o banco, manos en la cintura. Baja hasta tocar el asiento y sube estirando todo el cuerpo. Cuenta las completas en 1 minuto.'),
  flexibilidad('Sentado con las piernas estiradas y las plantas contra un cajón. La punta de los pies es 0: si no llega es negativo, si pasa es positivo. Sin rebotes. Dos intentos: cuenta el mejor.'),
  estatura('Descalzo, de espaldas a la pared, talones juntos y mirada al frente. Mide en lo más alto de la cabeza.'),
  {
    clave: 'alcance', nombre: 'Alcance', grupo: 'medida', calculo: 'medida',
    campos: [
      { clave: 'derecha', etiqueta: 'Alcance derecha (cm)', min: 80, max: 330 },
      { clave: 'izquierda', etiqueta: 'Alcance izquierda (cm)', min: 80, max: 330 },
    ],
    reglas: { ref: 'estatura' }, total: null, unidad: 'cm', aplica_a: null, por_posicion: {},
    instructivo: 'De lado a la pared, pies planos. Estira un brazo lo más alto posible y marca la punta de los dedos; luego el otro. Cuenta el mejor. La app calcula cuánto alcanza por encima de su estatura.',
  },
  salto('salto_estatico', 'Salto estático', 1, 'De lado a la pared, sin pasos previos. Dobla las rodillas, salta y toca lo más alto que pueda con una mano. La app resta el alcance para saber cuántos centímetros saltó.'),
  salto('salto_carrera', 'Salto con carrera', 2, 'Con su carrera de ataque, salta y toca lo más alto posible con la mano de ataque. Dos intentos: cuenta el mejor.'),
  salto('salto_bloqueo', 'Salto de bloqueo', 2, 'De frente a la pared o a la red, sin carrera. Salta con las dos manos arriba como si bloqueara. Dos intentos: cuenta el mejor.'),
]);

const FISICAS: PruebaPayload[] = numerar([
  rep('abdominales', 'Abdominales (1 min)', 'Boca arriba, rodillas dobladas y pies sujetos. Cuenta las repeticiones completas en 1 minuto.'),
  rep('flexiones', 'Flexiones de brazos (1 min)', 'Cuerpo recto, baja hasta que el codo quede en ángulo recto. Cuenta las completas en 1 minuto. Si apoya las rodillas, anótalo en la observación.'),
  rep('sentadillas', 'Sentadillas (1 min)', 'Pies al ancho de los hombros, baja hasta que los muslos queden paralelos al piso y sube del todo. Cuenta las completas en 1 minuto.'),
  flexibilidad('Sentado con las piernas estiradas y las plantas contra un cajón. La punta de los pies es 0: si no llega es negativo, si pasa es positivo. Sin rebotes. Dos intentos: cuenta el mejor.'),
  {
    clave: 'salto_largo', nombre: 'Salto largo sin impulso', grupo: 'fisica', calculo: 'mejor_intento',
    campos: [
      { clave: 'intento_1', etiqueta: 'Intento 1 (cm)', min: 0, max: 400 },
      { clave: 'intento_2', etiqueta: 'Intento 2 (cm)', min: 0, max: 400 },
    ],
    reglas: {}, total: null, unidad: 'cm', aplica_a: null, por_posicion: {},
    instructivo: 'Con los dos pies detrás de la línea, sin carrera, salta lo más lejos posible. Mide desde la línea hasta el talón más cercano. Dos intentos: cuenta el mejor.',
  },
  {
    clave: 'velocidad_30m', nombre: 'Velocidad 30 m', grupo: 'medida', calculo: 'medida',
    campos: [{ clave: 'valor', etiqueta: 'Mejor tiempo (s)', min: 2, max: 20 }],
    reglas: {}, total: null, unidad: 's', aplica_a: null, por_posicion: {},
    instructivo: 'Salida de pie, 30 metros en línea recta. Toma el tiempo con cronómetro; si hace dos intentos, anota el mejor (el menor). Va como medida: en velocidad menos es mejor, así que se mira el progreso del deportista y no un nivel.',
  },
  estatura('Descalzo, de espaldas a la pared, talones juntos y mirada al frente. Mide en lo más alto de la cabeza.'),
]);

export const PLANTILLAS: PlantillaBateria[] = [
  {
    id: 'voleibol_tecnico_fisico',
    nombre: 'Voleibol técnico y físico',
    descripcion: '16 pruebas: 6 técnicas por posición (saque, recepción, armado o levantada, ataque y defensa), 5 físicas de 1 minuto y medidas y saltos. Sin baremo: cárgalo o pégalo desde Excel.',
    payload: {
      nombre: 'Voleibol técnico y físico', sport_key: 'voleibol', estado: 'borrador',
      corte_alto: 0.75, corte_bajo: 0.5, formula_fisico: 'con_nivel', visible_familia: true, pruebas: VOLEIBOL,
    },
  },
  {
    id: 'fisicas_generales',
    nombre: 'Físicas generales',
    descripcion: 'Para cualquier deporte: abdominales, flexiones, sentadillas, flexibilidad, salto largo, velocidad 30 m y estatura. Sin posiciones y sin baremo.',
    payload: {
      nombre: 'Pruebas físicas generales', sport_key: 'general', estado: 'borrador',
      corte_alto: 0.75, corte_bajo: 0.5, formula_fisico: 'con_nivel', visible_familia: true, pruebas: FISICAS,
    },
  },
];

/** Copia profunda de una plantilla (para que el editor no mute la constante). */
export function copiarPlantilla(id: PlantillaBateria['id'], cambios: Partial<Pick<DefinicionPayload, 'nombre' | 'sport_key'>> = {}): DefinicionPayload {
  const p = PLANTILLAS.find((x) => x.id === id);
  if (!p) throw new Error(`plantilla_desconocida: ${id}`);
  const copia = JSON.parse(JSON.stringify(p.payload)) as DefinicionPayload;
  return { ...copia, ...Object.fromEntries(Object.entries(cambios).filter(([, v]) => v !== undefined && v !== '')) };
}
