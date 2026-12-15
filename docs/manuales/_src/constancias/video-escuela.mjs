// Video narrado del manual «Constancias — Escuela», 2026-12-01. Desde el 2026-12-01 el manual de
// constancias va en tres, uno por perfil: escuela (este), padres y deportistas (video-padres.mjs,
// video-deportistas.mjs). Contenido base: Manual-Carnets-y-Constancias-academias.pdf (nov. 2026).
//
//   BASE_URL=http://localhost:3102 node docs/manuales/_src/constancias/video-escuela.mjs
//   ENSAYO=1 …  → sin voz, una captura por paso en trabajo/
//
// Salida: docs/manuales/video/constancias-escuela.mp4 (+ .srt) y una foto por paso en fotos-escuela/.
import path from 'node:path';
import { grabar } from '../_video/lib.mjs';
import { here, sql, ESCUELA, DUENO, ACUDIENTE, reiniciar, pedir } from './comun.mjs';

reiniciar();

const boton = (ui, n) => ui.page.getByRole('button', { name: n }).first();
const dialogo = (ui) => ui.page.getByRole('dialog').last();
const escribir = async (ui, loc, texto, ms = 40) => { await ui.clic(loc); await loc.first().fill(''); await loc.first().pressSequentially(texto, { delay: ms }); };
const cerrar = async (ui) => { const x = dialogo(ui).getByRole('button', { name: /^(Close|Cerrar)$/ }); if (await x.count()) await ui.clic(x); else await ui.page.keyboard.press('Escape'); await ui.page.getByRole('dialog').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {}); await ui.sleep(500); };
const sinSesion = async (ui) => ui.page.evaluate(() => { sessionStorage.setItem('__sesionFija', '1'); for (const k of Object.keys(localStorage)) if (k.startsWith('sb-')) localStorage.removeItem(k); });

const pasos = [
  // ── 1. Dónde están ──
  { dice: 'Las constancias están en Carnets, constancias y QR, en la sección Constancias. Mientras no haya plantillas, ni tú puedes emitir ni las familias pueden pedir.',
    hace: async (ui) => { await ui.mover(ui.page.getByText(/Primero crea una plantilla/).first()); } },

  // ── 2. Plantillas ──
  { dice: 'Toca Plantillas. Cada plantilla es un tipo de constancia: su título, su texto, quién la firma y el pie de página.',
    hace: async (ui) => { await ui.clic(ui.page.getByText('Plantillas', { exact: true }).first()); await ui.page.getByText(/plantillas sugeridas/i).first().waitFor(); } },
  { dice: 'La primera vez aparece Crear las plantillas sugeridas: con un toque crea las más pedidas, con un texto listo.',
    hace: async (ui) => { await ui.clic(boton(ui, /plantillas sugeridas/i)); await ui.page.getByText(/Plantillas listas/).first().waitFor({ timeout: 20000 }); await ui.sleep(800); } },
  { dice: 'Quedan creadas y activas, así que las familias ya las pueden pedir. Toca Editar en la que quieras ajustar.',
    hace: async (ui) => { await ui.mover(ui.page.getByText('Activa', { exact: true }).first()); await ui.sleep(600); await ui.clic(boton(ui, /^Editar$/)); await ui.page.getByText(/Quién firma/).first().waitFor(); } },
  { dice: 'Escribe el texto como quieres que salga. Donde va un dato del deportista, toca la variable del panel: queda entre llaves y se llena sola al emitir.',
    hace: async (ui) => { const v = dialogo(ui).getByText(/\{\{atleta\.nombre\}\}/).first(); await ui.mover((await v.count()) ? v : dialogo(ui).locator('textarea').first()); await ui.sleep(1200); } },
  { dice: 'Más abajo pones quién firma y su cargo. Si quieres, sube la imagen de la firma: una foto sobre papel blanco o un PNG con fondo transparente.',
    hace: async (ui) => {
      const d = dialogo(ui);
      const nombre = d.getByLabel(/Quién firma — nombre|Quién firma\s*$|Nombre de quien firma/).first();
      if (await nombre.count()) await escribir(ui, nombre, 'Ricardo Mendoza');
      const cargo = d.getByLabel(/Quién firma — cargo|Cargo/).first();
      if (await cargo.count()) await escribir(ui, cargo, 'Director deportivo');
      // La firma no se sube en el gemelo: el BFF solo incrusta imágenes servidas por https y el
      // almacenamiento local es http://127.0.0.1, así que el PDF avisaría «firma omitida».
      await ui.mover(d.getByText(/Imagen de la firma/).first());
    } },
  { dice: 'Activa deja que las familias la pidan; Predeterminada es la que sale elegida al emitir. Toca Guardar.',
    hace: async (ui) => {
      await ui.mover(dialogo(ui).getByText('Predeterminada').first());
      await ui.sleep(600);
      await ui.clic(dialogo(ui).getByRole('button', { name: /^Guardar/ }).last());
      await ui.page.getByText(/Plantilla actualizada/).first().waitFor({ timeout: 20000 });
    } },
  { dice: 'Con Vista previa ves el PDF con datos de ejemplo y la marca vista previa, sin emitir nada.',
    hace: async (ui) => { await ui.clic(boton(ui, /Vista previa/)); await ui.page.getByTitle('Vista previa de la constancia').waitFor({ timeout: 20000 }); await ui.sleep(3500); await cerrar(ui); } },

  // ── 3. Emitir desde la escuela ──
  { dice: 'Cuando te la piden por WhatsApp o en la recepción, la emites tú. Abre Ver todas las constancias y toca Nueva constancia.',
    hace: async (ui) => { await ui.ir('/certificates', 'Constancias'); await ui.clic(boton(ui, /Nueva constancia/)); await dialogo(ui).waitFor(); } },
  { dice: 'Escribe el nombre del deportista, elígelo y escoge la plantilla.',
    hace: async (ui) => {
      const d = dialogo(ui);
      await escribir(ui, d.getByPlaceholder('Escribe el nombre…'), 'Sofía Her', 70);
      await ui.clic(ui.page.getByText('Sofía Herrera').last());
      const tipo = d.getByRole('combobox').last();
      await ui.clic(tipo);
      await ui.clic(ui.page.getByRole('option').filter({ hasText: /inscripci/i }).first());
    } },
  { dice: 'Toca Emitir constancia: sale de una vez con su PDF y un folio que nunca se repite, y a la familia le llega el aviso.',
    hace: async (ui) => { await ui.clic(dialogo(ui).getByRole('button', { name: /Emitir/ }).last()); await ui.page.getByRole('dialog').waitFor({ state: 'detached', timeout: 30000 }).catch(() => {}); await ui.sleep(1500); } },
  { dice: 'Si a la ficha le faltaba un dato, te dice cuál. Lo completas en la ficha y tocas Actualizar datos: el PDF se rehace con el mismo folio.',
    hace: async (ui) => { const a = ui.page.getByText(/Faltaron datos|Actualizar datos/).first(); if (await a.count()) await ui.mover(a); await ui.sleep(1500); } },
  { dice: 'En cada constancia tienes el PDF, el link de verificación para copiarlo y el botón para anularla.',
    hace: async (ui) => { const c = ui.page.getByRole('button', { name: /Copiar link de verificación/ }).first(); if (await c.count()) await ui.mover(c); await ui.sleep(1500); } },

  // ── 4. Lo que piden las familias ──
  { dice: 'Las familias y los deportistas adultos también la piden desde su app. Te llega el aviso y la solicitud aparece en el filtro Por aprobar.',
    hace: async (ui) => {
      // La solicitud la hace el papá por la misma RPC de la app (ver el manual de padres).
      await pedir(ACUDIENTE, { nombre: 'Tomás Herrera', kind: 'federation' });
      await ui.ir('/certificates', 'Constancias');
      await ui.clic(ui.page.getByText('Por aprobar', { exact: true }).first());
      await ui.sleep(1200);
      await ui.mover(boton(ui, /^Emitir$/));
    } },
  { dice: 'Emitir la aprueba, genera el PDF y le avisa a la familia. No aprobar la cierra con un motivo, que también le llega.',
    hace: async (ui) => { await ui.mover(boton(ui, /^No aprobar$/)); await ui.sleep(900); await ui.clic(boton(ui, /^Emitir$/)); await ui.sleep(2500); } },

  // ── 5. Paz y salvo ──
  // Tomás Herrera tiene cobros vencidos en la escuela demo: la escuela tampoco lo puede emitir.
  { dice: 'El paz y salvo solo sale si la familia está al día. Si tiene cobros vencidos, ni la familia lo puede pedir ni tú lo puedes emitir: la pantalla te dice cuántos.',
    hace: async (ui) => {
      await ui.clic(boton(ui, /Nueva constancia/));
      const d = dialogo(ui);
      await escribir(ui, d.getByPlaceholder('Escribe el nombre…'), 'Tomás Her', 70);
      await ui.clic(ui.page.getByText('Tomás Herrera').last());
      await ui.clic(d.getByRole('combobox').last());
      await ui.clic(ui.page.getByRole('option').filter({ hasText: /Paz y salvo/i }).first());
      await ui.clic(d.getByRole('button', { name: /Emitir/ }).last());
      await ui.page.getByText(/paz y salvo: hay/i).first().waitFor({ timeout: 15000 });
      await ui.sleep(2500);
      await cerrar(ui);
    } },

  // ── 6. Anular y verificar ──
  { dice: 'Si una constancia salió con un error, no se borra: se anula. Toca anular, escribe el motivo y confirma; a la familia le llega el aviso.',
    hace: async (ui) => {
      await ui.clic(ui.page.getByText('Todas', { exact: true }).first());
      await ui.sleep(700);
      await ui.clic(ui.page.getByRole('button', { name: /^Anular$/ }).last());
      await escribir(ui, dialogo(ui).locator('textarea, input').first(), 'Datos del documento equivocados');
      await ui.clic(dialogo(ui).getByRole('button', { name: /Anular/ }).last());
      await ui.page.getByText(/Constancia anulada/).first().waitFor({ timeout: 15000 });
    } },
  { dice: 'Quien recibe la constancia, un colegio o una liga, escanea el código QR del PDF y ve si es válida o fue anulada.',
    hace: async (ui) => {
      const tok = sql(`select qr_verify_token from public.athlete_certificates where school_id = '${ESCUELA}' and status = 'revoked' order by issued_at desc limit 1`);
      await sinSesion(ui);
      await ui.ir(`/cert/${tok}`);
      await ui.sleep(2500);
    } },
  { dice: 'Así de simple: las plantillas se hacen una vez y cada constancia sale con su folio y su QR. Las familias y los deportistas tienen su propia guía.', pausa: 1200 },
];

await grabar({
  nombre: 'constancias-escuela',
  usuario: DUENO,
  inicio: '/carnets-constancias',
  esperar: 'Así se ve el carnet de tus deportistas',
  pasos,
  trabajo: path.join(here, 'trabajo'),
  fotos: path.join(here, 'fotos-escuela'),
});
