// Video narrado del registro de escuelas (manual interactivo + PDF, 2026-11-23).
// Un solo video largo (PAUTAS §2): correo con modelo «Ambos» → «Terminar después» →
// «Te falta» → Cobros → panel; al final, el tramo de Google simulado.
//
//   BASE_URL=http://localhost:3102 node docs/manuales/_src/registro-escuela/video.mjs          (computador)
//   MOVIL=1 BASE_URL=http://localhost:3102 node docs/manuales/_src/registro-escuela/video.mjs  (celular)
//   ENSAYO=1 …  → sin voz, una captura por paso
//
// Además de docs/manuales/video/registro-escuela[-celular].mp4 deja una foto limpia por paso
// en shots-<computador|celular>/paso-NN.png (PDF y guía interactiva).
import path from 'node:path';
import { grabar } from '../_video/lib.mjs';
import { here, reiniciar, DUENA, ACADEMIA, SEDE, EQUIPO, PLAN, ENTRENADOR, NEQUI, GOOGLE, CLAVE } from './comun.mjs';

const MOVIL = process.env.MOVIL === '1';
const SUFIJO = MOVIL ? 'celular' : 'computador';
reiniciar();

/** Escribe letra por letra, visible en el video. */
const escribir = async (ui, loc, texto, ms = 45) => { await ui.clic(loc); await loc.first().fill(''); await loc.first().pressSequentially(texto, { delay: ms }); };
const tarjeta = (ui, t) => ui.page.getByText(t, { exact: true }).first();
const boton = (ui, n) => ui.page.getByRole('button', { name: n }).first();
const ph = (ui, t) => ui.page.getByPlaceholder(t).first();
const elegirDeporte = async (ui, deporte) => {
  await ui.clic(ui.page.getByRole('combobox').filter({ hasText: /Buscar Deporte/ }));
  await ui.page.getByPlaceholder('Filtrar por nombre...').pressSequentially(deporte, { delay: 60 });
  await ui.sleep(400);
  await ui.clic(ui.page.getByRole('option', { name: deporte, exact: true }));
};

const pasos = [
  // ── Crear la cuenta ──
  { id: 'inicio', dice: 'Para crear la cuenta de tu escuela, entra a SportMaps y toca Registrarse.',
    hace: async (ui) => { await ui.clic(ui.page.getByRole('link', { name: /^Registrarse/ })); await ui.page.getByText('Crear cuenta').first().waitFor(); } },
  { id: 'correo', dice: 'Escribe tu correo y una contraseña de al menos ocho caracteres. Las barritas te muestran qué tan segura es.',
    hace: async (ui) => { await escribir(ui, ph(ui, 'tu@correo.com'), DUENA.correo, 30); await escribir(ui, ph(ui, 'Min. 8 caracteres'), CLAVE, 70); } },
  { id: 'nombre', dice: 'Escribe tu nombre completo y, si quieres, tu WhatsApp.',
    hace: async (ui) => { await escribir(ui, ph(ui, 'Ej: Carlos Ortiz'), DUENA.nombre); await escribir(ui, ph(ui, 'Número'), DUENA.whatsapp, 60); } },
  { id: 'rol', dice: 'En Soy, elige Escuela. Debajo aparecen los datos de tu academia.',
    hace: async (ui) => { await ui.clic(tarjeta(ui, 'Escuela')); await ui.sleep(500); await ui.mover(ph(ui, 'Ej: Academy Los Tigres')); } },
  { id: 'academia', dice: 'Escribe el nombre de tu academia, elige el tipo de organización y busca tu deporte principal. Lo usaremos para crear tu primer equipo.',
    hace: async (ui) => {
      await escribir(ui, ph(ui, 'Ej: Academy Los Tigres'), ACADEMIA.nombre);
      await ui.clic(ui.page.getByRole('radio', { name: ACADEMIA.tipo }));
      await elegirDeporte(ui, ACADEMIA.deporte);
    } },
  { id: 'crear', dice: 'Acepta los términos y toca Crear mi cuenta. Entras de una vez: no tienes que esperar ningún correo.',
    hace: async (ui) => {
      await ui.clic(ui.page.locator('p', { hasText: 'Acepto los' }).locator('xpath=preceding-sibling::div[1]'));
      await ui.clic(boton(ui, /Crear mi cuenta/));
      await ui.page.waitForURL(/onboarding\/school/, { timeout: 30000 });
      await ui.page.getByText(/Paso 1 de/).first().waitFor({ timeout: 20000 });
    } },

  // ── Asistente ──
  { id: 'asistente', dice: 'Ahora un asistente te guía para dejar tu academia lista. Arriba ves en qué paso vas; los que tienen chulo ya están hechos.',
    // En el celular las píldoras de pasos van sin texto: el cursor señala el título del paso.
    hace: async (ui) => { await ui.mover(ui.page.getByText(/Paso 1 de/)); await ui.sleep(600); await ui.mover(MOVIL ? ui.page.getByText('Confirma la dirección de tu sede principal').last() : ui.page.getByRole('button', { name: /Tu Sede/ })); } },
  { id: 'sede', dice: 'Primero, tu sede principal: escribe la dirección, elige la ciudad y toca Confirmar Sede.',
    hace: async (ui) => {
      await escribir(ui, ph(ui, 'Calle 123 #45-67, Barrio Centro'), SEDE.direccion);
      await ui.clic(ui.page.getByRole('combobox').first());
      await ui.page.keyboard.type(SEDE.ciudad, { delay: 70 }); await ui.sleep(700);
      await ui.clic(ui.page.getByRole('option', { name: /Bogot/ }));
      await ui.clic(boton(ui, 'Confirmar Sede'));
      await ui.page.getByText(/Paso 2 de/).first().waitFor({ timeout: 15000 });
    } },
  { id: 'modelo', dice: 'Luego, elige cómo organizas a tus deportistas: por equipos, por planes o mensualidades, o ambos. Según lo que elijas, el asistente te pide tu primer equipo, tu primer plan, o los dos.',
    hace: async (ui) => {
      await ui.mover(tarjeta(ui, 'Equipos / grupos')); await ui.sleep(700);
      await ui.mover(tarjeta(ui, 'Planes / membresías')); await ui.sleep(700);
      await ui.clic(tarjeta(ui, 'Ambos'));
      await ph(ui, 'Ej: Fútbol Sub-15, Natación Iniciación').waitFor({ timeout: 15000 });
    } },
  { id: 'equipo', dice: 'Con Ambos, primero creas tu primer equipo. El deporte ya viene con el que escogiste al registrarte: solo pones el nombre y el precio mensual.',
    hace: async (ui) => {
      await ui.mover(ui.page.getByRole('combobox').first()); await ui.sleep(500);
      await escribir(ui, ph(ui, 'Ej: Fútbol Sub-15, Natación Iniciación'), EQUIPO);
      const modalidad = ui.page.getByRole('combobox').nth(1);
      if (await modalidad.count() && /Selecciona|modalidad/i.test(await modalidad.innerText().catch(() => ''))) {
        await ui.clic(modalidad); await ui.clic(ui.page.getByRole('option').first());
      }
      await ui.clic(boton(ui, /Crear Equipo/));
      await ph(ui, 'Ej: Mensualidad ilimitada, Paquete 10 clases').waitFor({ timeout: 15000 });
    } },
  { id: 'plan', dice: 'Y después tu primer plan, por ejemplo la mensualidad: nombre, precio, cada cuánto se cobra y cuántas sesiones incluye.',
    hace: async (ui) => {
      await escribir(ui, ph(ui, 'Ej: Mensualidad ilimitada, Paquete 10 clases'), PLAN);
      await ui.clic(boton(ui, /Crear Plan/));
      await ph(ui, 'Carlos Rodriguez').waitFor({ timeout: 15000 });
    } },
  { id: 'entrenador', dice: 'Invita a tu primer entrenador con su nombre y su correo. Le llega una invitación para crear su cuenta, ya unido a tu academia.',
    hace: async (ui) => {
      await escribir(ui, ph(ui, 'Carlos Rodriguez'), ENTRENADOR.nombre);
      await escribir(ui, ph(ui, 'coach@email.com'), ENTRENADOR.correo, 25);
      await ui.clic(boton(ui, /Invitar Entrenador/));
      await ui.page.getByText(/Registra a tu primer deportista|Nombre del atleta/).first().waitFor({ timeout: 20000 });
    } },
  { id: 'atleta', dice: 'Registrar tu primer deportista es opcional: si es menor de edad, pones el correo de su acudiente para invitarlo. Puedes hacerlo ahora, o tocar Terminar después.',
    hace: async (ui) => { await ui.mover(ui.page.getByText(/El atleta es mayor de edad/)); await ui.sleep(800); await ui.mover(boton(ui, /Terminar después/)); } },

  // ── Panel ──
  { id: 'terminar', dice: 'Terminar después te lleva al panel. Arriba queda Te falta, con lo que dejaste pendiente.',
    hace: async (ui) => {
      await ui.clic(boton(ui, /Terminar después/));
      await ui.page.waitForURL(/dashboard/, { timeout: 20000 });
      await ui.page.getByText('Te falta').first().waitFor({ timeout: 20000 });
      await ui.mover(ui.page.getByText('Te falta'));
    } },
  { id: 'te-falta', dice: 'Tócalo cuando quieras para retomarlo justo en ese paso. Por ejemplo, Cobros.',
    hace: async (ui) => {
      await ui.clic(ui.page.getByText('Cobros', { exact: true }).last());
      await ui.page.waitForURL(/paso=payments/, { timeout: 15000 });
      await ph(ui, 'Número de 10 dígitos').waitFor({ timeout: 15000 });
    } },
  { id: 'cobros', dice: 'Agrega cómo te pagan las familias: tu número Nequi, una llave Bre-B o tu cuenta bancaria. Con un método basta. Toca Guardar y Finalizar.',
    hace: async (ui) => {
      await escribir(ui, ph(ui, 'Número de 10 dígitos'), NEQUI, 60);
      await ui.mover(ph(ui, 'Celular, email, NIT, CC o alias custom')); await ui.sleep(500);
      await ui.clic(boton(ui, /Guardar y Finalizar/));
      await ui.page.waitForURL(/dashboard/, { timeout: 20000 });
      await ui.page.waitForLoadState('networkidle').catch(() => {});
    } },
  { id: 'listo', dice: 'Listo: la lista desaparece y tu academia queda configurada. Tienes un mes de prueba gratis; arriba ves cuántos días te quedan, y tu información nunca se borra.',
    hace: async (ui) => { await ui.sleep(1200); const aviso = ui.page.getByText(/periodo de prueba/).first(); if (await aviso.count()) await ui.mover(aviso); } },

  // ── Rama Google (simulada: en el gemelo no hay Google) ──
  { id: 'google', dice: 'Si prefieres, también puedes crear la cuenta con Google, con el botón Registrarme con Google.',
    hace: async (ui) => {
      await ui.page.evaluate(() => { localStorage.removeItem('sb-127-auth-token'); sessionStorage.removeItem('__sesionFija'); });
      await ui.ir('/register', 'Crear cuenta');
      await ui.mover(ui.page.getByRole('button', { name: /Registrarme con Google/ }));
    } },
  { id: 'google-rol', dice: 'Al volver de Google, eliges cómo usarás SportMaps: toca Escuela o Centro, y Continuar.',
    hace: async (ui) => {
      await ui.entrarComo(GOOGLE.correo, '/onboarding/role', 'Cómo usarás');
      await ui.clic(ui.page.getByText(/Escuela \/ Centro/));
      await ui.clic(boton(ui, /Continuar/));
      await ui.page.waitForURL(/setup\/school/, { timeout: 30000 });
    } },
  { id: 'google-academia', dice: 'En Registra tu Academia escribes el nombre, el tipo y el deporte, y tocas Continuar al Dashboard.',
    hace: async (ui) => {
      await escribir(ui, ui.page.getByLabel('Nombre de la Academia'), GOOGLE.academia);
      await ui.clic(ui.page.getByRole('combobox').filter({ hasText: /Selecciona el tipo/ }));
      await ui.clic(ui.page.getByRole('option', { name: GOOGLE.tipo }));
      await elegirDeporte(ui, GOOGLE.deporte);
      await ui.clic(boton(ui, /Continuar al Dashboard/));
      await ui.page.waitForURL(/onboarding\/school/, { timeout: 30000 });
      await ui.page.getByText(/Paso 1 de/).first().waitFor({ timeout: 20000 });
    } },
  { id: 'cierre', dice: 'Y sigues el mismo asistente. Si sales a mitad del camino, al volver entras justo en el paso que te faltaba.',
    hace: async (ui) => { await ui.mover(ui.page.getByText(/Paso 1 de/)); } },
];

export const PASOS = pasos.map((p) => ({ id: p.id, dice: p.dice }));

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'))) {
  await grabar({
    nombre: MOVIL ? 'registro-escuela-celular' : 'registro-escuela',
    usuario: null,
    inicio: '/',
    esperar: 'Registrarse',
    movil: MOVIL,
    trabajo: path.join(here, 'trabajo', SUFIJO),
    fotos: path.join(here, `shots-${SUFIJO}`),
    pasos,
  });
}
