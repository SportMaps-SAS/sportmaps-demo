// Video narrado del manual «Carnets» (carnet 3D, identidad del club y habilitación al
// escanear), 2026-12-01. Contenido: carnet-3d.pdf (guía de uso de academias, nov. 2026).
// Graba contra el GEMELO con el build de origin/develop (worktree sportmaps-wt-manuales).
//
//   BASE_URL=http://localhost:3102 node docs/manuales/_src/carnets-3d/video.mjs
//   ENSAYO=1 …  → sin voz, una captura por paso en trabajo/
//
// Salida: docs/manuales/video/carnets.mp4 (+ .srt) y una foto limpia por paso en fotos/.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { grabar, sql } from '../_video/lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ESCUELA = '25a123f0-6d57-48a4-9800-7b1531d61cd2'; // Club Campestre Demo (is_demo)
const DUENO = 'gerencia@demo.sportmaps.co';
const ENTRENADOR = 'entrenador.futbol@demo.sportmaps.co';
const ACUDIENTE = 'mherrera@demo.sportmaps.co';
const TOKEN = '4a47dd62-cccd-4a3e-8894-c5385273191a'; // carnet vigente de Tomás Herrera (Sub-15)
const CODIGO = 'SM-2026-00008-9ZDA';
const ESCUDO = path.join(here, 'archivos', 'escudo-club-campestre.png');
const SEGURO = path.join(here, 'archivos', 'seguro-deportivo-tomas.pdf');

// Estado de partida repetible: identidad original, sin reglas, sin documentos y el Sub-12 sin carnets.
sql(`
update public.schools set logo_url = 'https://luebjarufsiadojhvxgi.supabase.co/storage/v1/object/public/school-assets/logos/${ESCUELA}/logo.jpg',
  branding_settings = '{"primary_color": "#1f6f3f", "secondary_color": "#c9a227", "show_sportmaps_watermark": true}'
  where id = '${ESCUELA}';
delete from public.athlete_documents where school_id = '${ESCUELA}';
-- Los ensayos cuentan para el tope de 10 cambios de marca por hora: se limpian (solo gemelo).
delete from public.branding_change_log where school_id = '${ESCUELA}' and created_at > now() - interval '2 hours';
delete from public.school_eligibility_rules where school_id = '${ESCUELA}';
delete from public.athlete_id_cards where school_id = '${ESCUELA}'
  and child_id in (select ch.id from public.children ch join public.teams t on t.id = ch.team_id where t.school_id = '${ESCUELA}' and t.name = 'Fútbol — Sub-12');
`);

const boton = (ui, n) => ui.page.getByRole('button', { name: n }).first();
const dialogo = (ui) => ui.page.getByRole('dialog').last();
const escribir = async (ui, loc, texto, ms = 45) => { await ui.clic(loc); await loc.first().fill(''); await loc.first().pressSequentially(texto, { delay: ms }); };
const color = async (ui, id, hex) => { await ui.mover(ui.page.locator(`#${id}`)); await ui.page.locator(`#${id}`).fill(hex.toLowerCase()); await ui.sleep(700); };
const cerrar = async (ui) => { const x = dialogo(ui).getByRole('button', { name: /^(Close|Cerrar)$/ }); if (await x.count()) await ui.clic(x); else await ui.page.keyboard.press('Escape'); await ui.page.getByRole('dialog').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {}); await ui.sleep(500); };

const pasos = [
  // ── 1. La pantalla ──
  { dice: 'Todo lo de los carnets está en el menú, en Documentos e Identidad: Carnets, constancias y QR.',
    hace: async (ui) => {
      const item = ui.page.getByRole('link', { name: /Carnets, constancias y QR/ }).first();
      if (!(await item.isVisible().catch(() => false))) await ui.clic(ui.page.getByText(/Documentos e Identidad/i).first());
      await ui.clic(item);
      await ui.page.getByText('Así se ve el carnet de tus deportistas').first().waitFor();
    } },
  { dice: 'A la derecha ves cómo sale el carnet de tus deportistas. A la izquierda están los carnets, las constancias, las reglas para entrar y el QR de inscripción.',
    hace: async (ui) => { await ui.mover(ui.page.getByText('Así se ve el carnet de tus deportistas')); await ui.sleep(1500); await ui.mover(ui.page.getByText(/deportistas tienen carnet/)); await ui.sleep(900); await ui.mover(ui.page.getByText('Reglas para entrar').first()); } },

  // ── 2. Identidad del club ──
  { dice: 'Empieza por la identidad del club. Toca Identidad del club: eliges los colores y el escudo, y la vista previa cambia mientras editas.',
    hace: async (ui) => { await ui.clic(boton(ui, /Identidad del club/)); await dialogo(ui).getByText('Colores del club').waitFor(); } },
  { dice: 'El color principal es el fondo del carnet y el secundario, la banda diagonal.',
    hace: async (ui) => { await color(ui, 'color-principal', '#0E3F8C'); await color(ui, 'color-secundario', '#FFC81A'); } },
  { dice: 'El acento pinta la etiqueta de la posición. Si casi no se distingue del principal, te avisa y te propone un color que sí se lea. Con un toque queda arreglado.',
    hace: async (ui) => {
      await color(ui, 'color-acento', '#1A4C9E');
      const usar = dialogo(ui).getByRole('button', { name: /Usar (blanco|casi negro)/ });
      await usar.waitFor(); await ui.sleep(1200); await ui.clic(usar);
    } },
  { dice: 'Toca Guardar colores. Desde ese momento los carnets del club salen con estos colores, también en la app de las familias.',
    hace: async (ui) => { await ui.clic(boton(ui, /Guardar colores/)); await ui.page.getByText('Colores guardados').first().waitFor({ timeout: 15000 }); } },
  { dice: 'Ahora el escudo. Toca Elegir escudo y sube un PNG, WebP o SVG de máximo dos megas; queda mejor con fondo transparente.',
    hace: async (ui) => { await ui.mover(boton(ui, /Elegir (escudo|otro)/)); await dialogo(ui).locator('input[type=file]').setInputFiles(ESCUDO); await ui.sleep(900); } },
  { dice: 'Marca que el club tiene derecho a usar el escudo y toca Subir escudo. Sale arriba del carnet y, tenue, como marca de agua.',
    hace: async (ui) => {
      await ui.clic(ui.page.getByRole('checkbox', { name: /Confirmo que el club tiene derecho/ }));
      // El BFF limita las subidas de escudo seguidas (429): el ensayo solo lo señala.
      if (process.env.ENSAYO === '1') await ui.mover(boton(ui, /Subir escudo/));
      else { await ui.clic(boton(ui, /Subir escudo/)); await ui.page.getByText('Escudo guardado').first().waitFor({ timeout: 20000 }); }
      await ui.mover(dialogo(ui).getByText('Vista previa', { exact: true }), { dy: 3 });
    } },
  { dice: 'Si algún día quieres volver al diseño de SportMaps, Restablecer quita los colores del club; el escudo se queda. El carnet con los colores y el escudo es gratis para todas las escuelas.',
    hace: async (ui) => { await ui.mover(boton(ui, /Restablecer/)); await ui.sleep(1500); await cerrar(ui); } },

  // ── 3. Datos del carnet ──
  { dice: 'En Datos del carnet eliges qué sale en el reverso: documento, sede, vigencia, RH, EPS, talla y contacto de emergencia.',
    hace: async (ui) => { await ui.clic(boton(ui, /Datos del carnet/)); await dialogo(ui).getByText('Datos que salen en el carnet').waitFor(); await ui.sleep(600); await ui.mover(dialogo(ui).getByRole('switch').nth(1)); } },
  { dice: 'Estos datos nunca se muestran al público. Abajo ves quién ve qué al escanear. Toca Guardar.',
    hace: async (ui) => { await ui.mover(dialogo(ui).getByText('Quién ve qué al escanear')); await ui.sleep(1200); await ui.clic(dialogo(ui).getByRole('button', { name: /^Guardar$/ })); await ui.sleep(900); } },

  // ── 4. Generar y emitidos ──
  { dice: 'Para generar los carnets, toca Generar carnets y elige el equipo, o todos los equipos. La ventana te dice cuántos salen; los que ya tienen carnet no se repiten.',
    hace: async (ui) => {
      await ui.clic(boton(ui, /^Generar carnets$/));
      await ui.clic(ui.page.locator('#gen-equipo'));
      await ui.clic(ui.page.getByRole('option', { name: 'Fútbol — Sub-12' }));
      await ui.sleep(900);
    } },
  { dice: 'Toca Generar carnets. A cada familia le llega un aviso en la app, y la cobertura de la escuela sube.',
    hace: async (ui) => { await ui.clic(dialogo(ui).getByRole('button', { name: /Generar carnets/ }).last()); await ui.page.getByRole('dialog').waitFor({ state: 'detached', timeout: 30000 }).catch(() => {}); await ui.sleep(1200); await ui.mover(ui.page.getByText(/deportistas tienen carnet/)); } },
  { dice: 'En Ver emitidos está cada carnet con su estado y su código, que va impreso en el carnet. Si reemites uno, el nuevo lleva otro código y el anterior queda como no válido.',
    hace: async (ui) => { await ui.clic(boton(ui, /Ver emitidos/)); await dialogo(ui).getByText(/SM-2026-/).first().waitFor(); await ui.mover(dialogo(ui).getByText(/SM-2026-/).first()); } },
  { dice: 'Arriba, Imprimir por equipo descarga en PDF todos los carnets vigentes de un equipo, en tamaño real. Imprímelo al cien por ciento.',
    hace: async (ui) => { await ui.mover(dialogo(ui).getByText('Imprimir por equipo')); await ui.sleep(1800); await cerrar(ui); } },

  // ── 5. Reglas para entrar ──
  { dice: 'Ahora, qué se revisa en la entrada. En Al escanear el carnet, toca Reglas para entrar.',
    hace: async (ui) => { await ui.clic(ui.page.getByText('Reglas para entrar').first()); await ui.page.getByText('Avisar con').first().waitFor(); } },
  { dice: 'Enciende lo que quieres revisar: pagos al día, inscripción, seguro deportivo, certificado médico o autorización para eventos. Del certificado solo se mira la fecha, nunca diagnósticos.',
    hace: async (ui) => { await ui.clic(ui.page.locator('#regla-seguro_deportivo, [id^="regla-seguro"]').first()); await ui.sleep(500); await ui.mover(ui.page.getByText('Certificado médico vigente')); } },
  { dice: 'En Avisar con pones cuántos días antes de que algo venza se muestra amarillo. Toca Guardar reglas: se aplican desde el próximo escaneo.',
    hace: async (ui) => { await ui.mover(ui.page.locator('#regla-dias')); await ui.sleep(900); await ui.clic(boton(ui, /Guardar reglas/)); await ui.page.getByText('Reglas guardadas').first().waitFor({ timeout: 15000 }); } },

  // ── 6. Escanear ──
  { dice: 'Cuando la administración escanea el QR de un carnet, ve el semáforo en vivo: verde, amarillo o rojo, con el detalle de cada regla y su fecha.',
    hace: async (ui) => { await ui.ir(`/c/${TOKEN}`, 'Carnet verificado'); await ui.sleep(800); await ui.mover(ui.page.getByText(/No habilitado|Habilitado/).first()); } },
  { dice: 'Desde la misma vista cargas el seguro, el certificado o la autorización: eliges el documento, escribes hasta cuándo vale y adjuntas la foto o el PDF.',
    hace: async (ui) => {
      await ui.clic(boton(ui, /Cargar seguro, certificado o autorización/));
      const vence = ui.page.locator('#doc-vig-vence');
      await ui.mover(vence); await vence.fill('2027-11-30'); await ui.sleep(500);
      await ui.page.locator('input[type=file]').last().setInputFiles(SEGURO); await ui.sleep(700);
    } },
  { dice: 'Toca Guardar documento y el semáforo se actualiza al instante. Solo se guarda hasta cuándo es válido.',
    hace: async (ui) => { await ui.clic(boton(ui, /Guardar documento/)); await ui.page.getByText('Documento guardado').first().waitFor({ timeout: 20000 }); await ui.sleep(900); await ui.mover(ui.page.getByText(/Seguro deportivo/).first()); } },
  { dice: 'El entrenador ve el semáforo con el motivo en una línea, sin montos, y los datos de emergencia, porque es quien atiende una lesión en la cancha.',
    hace: async (ui) => { await ui.entrarComo(ENTRENADOR, `/c/${TOKEN}`, 'Carnet verificado'); await ui.sleep(700); await ui.mover(ui.page.getByText('Datos de emergencia').first()); } },
  { dice: 'Y cualquier persona sin sesión solo ve que el carnet es válido: foto, nombre, club y vigencia. Si es menor de edad, solo el primer nombre y la inicial del apellido.',
    hace: async (ui) => {
      await ui.page.evaluate(() => { sessionStorage.setItem('__sesionFija', '1'); for (const k of Object.keys(localStorage)) if (k.startsWith('sb-')) localStorage.removeItem(k); });
      await ui.ir(`/c/${TOKEN}`, 'Carnet verificado'); await ui.sleep(700); await ui.mover(ui.page.getByText('Tomás H.').first());
    } },
  { dice: 'Si alguien tiene el carnet impreso pero no puede escanear, toca Verificar por código y escribe el código que va debajo del nombre.',
    hace: async (ui) => {
      await ui.clic(ui.page.getByText(/Verificar por código/).first());
      const campo = ui.page.getByRole('textbox').first();
      await escribir(ui, campo, CODIGO, 60);
      await ui.clic(boton(ui, /^Verificar$/));
      await ui.sleep(1500);
    } },

  // ── 7. La familia ──
  { dice: 'La familia ve los carnets en su app, en Más, Carnets. El carnet se inclina al mover el celular, brilla y gira al tocarlo.',
    hace: async (ui) => { await ui.entrarComo(ACUDIENTE, '/my-cards', 'Todos los carnets'); await ui.sleep(600); await ui.clic(ui.page.getByText('Tomás Herrera').first()); await ui.sleep(1500); } },
  { dice: 'Al tocarlo se ve el reverso, con la zona de juego, el número, sus estadísticas y el código QR. Desde ahí lo descarga en imagen, lo imprime o lo comparte.',
    hace: async (ui) => { const c = ui.page.getByLabel(/carnet/i).first(); await ui.clic((await c.count()) ? c : ui.page.getByText('Tomás Herrera').last()); await ui.sleep(2200); } },
  { dice: 'Así de fácil: colores y escudo del club, carnets para todos y en la entrada sabes al instante quién puede pasar.', pausa: 1200 },
];

await grabar({
  nombre: 'carnets',
  usuario: DUENO,
  inicio: '/dashboard',
  esperar: 'Club Campestre Demo',
  pasos,
  trabajo: path.join(here, 'trabajo'),
  fotos: path.join(here, 'fotos'),
});
