// Video narrado (celular) del manual «Constancias — Deportistas», 2026-12-01.
// El deportista adulto pide, descarga y verifica SUS constancias («Yo»). Cuenta demo:
// Valentina Cruz (Golf — Adultos), con cobros vencidos: el paz y salvo se frena.
//
//   BASE_URL=http://localhost:3102 node docs/manuales/_src/constancias/video-deportistas.mjs
//   ENSAYO=1 …  → sin voz, una captura por paso en trabajo-deportistas/
//
// Salida: docs/manuales/video/constancias-deportistas.mp4 (+ .srt) y una foto por paso en fotos-deportistas/.
import path from 'node:path';
import { grabar } from '../_video/lib.mjs';
import { here, sql, ESCUELA, DEPORTISTA, reiniciar, sembrarPlantillas, pedir, emitir } from './comun.mjs';

// Punto de partida: la escuela ya tiene sus plantillas y le emitió a Valentina la de inscripción.
reiniciar();
sembrarPlantillas();
await emitir(await pedir(DEPORTISTA, { nombre: 'Valentina Cruz', kind: 'study' }));

const boton = (ui, n) => ui.page.getByRole('button', { name: n }).first();
const dialogo = (ui) => ui.page.getByRole('dialog').last();
const elegir = async (ui, combo, opcion) => { await ui.clic(combo); await ui.clic(ui.page.getByRole('option').filter({ hasText: opcion }).first()); await ui.sleep(400); };

const pasos = [
  { dice: 'Tus constancias están en la app. Toca Más y, en Mi actividad, Constancias.',
    hace: async (ui) => {
      await ui.clic(ui.page.getByRole('link', { name: /^Más$/ }).or(ui.page.getByRole('button', { name: /^Más$/ })).last());
      await ui.clic(ui.page.getByText('Constancias', { exact: true }).first());
      await ui.page.getByText(/Pedir una constancia/).first().waitFor();
    } },
  { dice: 'Aquí ves las que ya están listas y las que la escuela está revisando, cada una con su folio.',
    hace: async (ui) => { await ui.mover(ui.page.getByText(/CONSTANCIA DE INSCRIPCIÓN/i).first()); await ui.sleep(800); } },
  { dice: 'Con Descargar guardas el PDF en el celular, para enviarlo al colegio o a la liga.',
    hace: async (ui) => { await ui.mover(ui.page.getByText('Descargar', { exact: true }).first()); await ui.sleep(900); } },
  { dice: 'Para pedir una nueva, toca Pedir una constancia.',
    hace: async (ui) => { await ui.clic(boton(ui, /Pedir una constancia/)); await ui.page.getByText('¿Para quién?').first().waitFor(); } },
  { dice: 'En Para quién elige Yo, y después qué constancia necesitas. Solo aparecen las que tu escuela ofrece.',
    hace: async (ui) => {
      const d = dialogo(ui);
      await elegir(ui, d.getByRole('combobox').first(), /^Yo/);
      await elegir(ui, d.getByRole('combobox').last(), /activ/i);
    } },
  { dice: 'Toca Pedirla. Queda En revisión y la escuela recibe el aviso. Si la pides dos veces, no se duplica.',
    hace: async (ui) => { await ui.clic(dialogo(ui).getByRole('button', { name: /^Pedir/ }).last()); await ui.page.getByText(/En revisión/).first().waitFor({ timeout: 20000 }); await ui.sleep(900); await ui.mover(ui.page.getByText(/En revisión/).first()); } },
  { dice: 'Cuando la escuela la emite, te llega un aviso y aparece como lista, con su PDF.',
    hace: async (ui) => {
      // La escuela la aprueba en su panel (manual de la escuela); aquí se hace por debajo.
      const id = sql(`select id from public.athlete_certificates where school_id = '${ESCUELA}' and status = 'pending_review' order by created_at desc limit 1`);
      await emitir(id);
      await ui.page.reload(); await ui.page.getByText(/Pedir una constancia/).first().waitFor();
      await ui.sleep(800);
      await ui.mover(ui.page.getByText(/DEPORTISTA ACTIVO/i).first());
    } },
  { dice: 'El paz y salvo solo sale si estás al día. Si tienes cobros vencidos, la app te dice cuántos y que pagues primero en Pagos.',
    hace: async (ui) => {
      await ui.clic(boton(ui, /Pedir una constancia/));
      const d = dialogo(ui);
      await elegir(ui, d.getByRole('combobox').first(), /^Yo/);
      await elegir(ui, d.getByRole('combobox').last(), /Paz y salvo/i);
      await ui.clic(d.getByRole('button', { name: /^Pedir/ }).last());
      await ui.page.getByText('Todavía no se puede dar el paz y salvo').first().waitFor({ timeout: 15000 });
      await ui.sleep(2500);
      await ui.clic(dialogo(ui).getByRole('button', { name: /^Cancelar$/ })); await ui.sleep(600);
    } },
  { dice: 'Y con Verificar, cualquiera comprueba que la constancia es válida: es la misma página que abre el código QR del PDF.',
    hace: async (ui) => {
      const href = await ui.page.getByRole('link', { name: /Verificar/ }).first().getAttribute('href');
      await ui.mover(ui.page.getByRole('link', { name: /Verificar/ }).first());
      await ui.ir(href, 'válida');
      await ui.sleep(1500);
    } },
  { dice: 'Así de fácil: pides la constancia desde el celular y la descargas apenas la escuela la emite.', pausa: 1200 },
];

await grabar({
  nombre: 'constancias-deportistas',
  usuario: DEPORTISTA,
  inicio: '/dashboard',
  esperar: 'Club Campestre Demo',
  pasos,
  movil: true,
  trabajo: path.join(here, 'trabajo-deportistas'),
  fotos: path.join(here, 'fotos-deportistas'),
});
