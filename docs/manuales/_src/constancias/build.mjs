// Manuales de Constancias (academias) como HTML + PDF, uno por perfil, 2026-12-01:
//   constancias-escuela      dueño/admin: plantillas, emitir, aprobar, anular, paz y salvo
//   constancias-padres       acudiente, celular: pedir, descargar, verificar, paz y salvo
//   constancias-deportistas  deportista adulto, celular: lo mismo con «Yo»
// Antes iban juntas con los carnets en «Carnets y constancias» (nov. 2026); los carnets quedaron en
// carnet-3d.pdf.
//
//   node docs/manuales/_src/constancias/build.mjs
//
// Capturas: ./shots/ (escuela, extraídas del PDF combinado y de carnet-3d.pdf) y las fotos limpias
// de los videos de celular (fotos-padres/, fotos-deportistas/, de video-*.mjs + foto-paz-y-salvo.mjs).
// Sistema visual: el de todos los manuales (manual.css copiado de _src/carnets-digitales/).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../..');
const { chromium } = createRequire(path.join(repo, 'frontend', 'package.json'))('playwright');
const SHOTS = path.join(here, 'shots');
const OUTDIR = path.join(repo, 'docs/manuales/academias');

// ── Piezas (mismas que los otros manuales) ──────────────────────────────────
const src64 = (f) => 'data:image/png;base64,' + fs.readFileSync(f.includes('/') ? path.join(here, f) : path.join(SHOTS, f)).toString('base64');
const img = (f, cap, style) => `<div class="shot-wrap"><img class="shot" style="${style}" src="${src64(f)}" alt="${cap}"/>${cap ? `<div class="shot-caption">${cap}</div>` : ''}</div>`;
const full = (f, cap, maxH = 300) => img(f, cap, `max-height:${maxH}px`);
const crop = (f, cap, w) => img(f, cap, `width:${w}px;max-height:none`);
const trio = (items, maxH = 330) => `<div class="pair" style="grid-template-columns:1fr 1fr 1fr">${items.map(([f, c]) => `<div>${full(f, c, maxH)}</div>`).join('')}</div>`;
const pair = (a, ca, b, cb, maxH = 300) => `<div class="pair"><div>${full(a, ca, maxH)}</div><div>${full(b, cb, maxH)}</div></div>`;
const step = (n, t, body, pic = '') => `<div class="step"><div class="step-head"><div class="step-badge">${n}</div><div class="step-title">${t}</div></div>${body}${pic}</div>`;
const p = (h, cls = '') => `<p${cls ? ` class="${cls}"` : ''}>${h}</p>`;
const tip = (tag, h) => `<div class="callout tip"><span class="tag">${tag}</span>${h}</div>`;
const warn = (tag, h) => `<div class="callout warn"><span class="tag">${tag}</span>${h}</div>`;
const side = (a, b) => `<div class="side"><div>${a}</div><div>${b}</div></div>`;
const chapter = (n, t, crumb, intro) =>
  `<div class="chapter-head"><div class="chapter-badge">${n}</div><h2 class="chapter-title">${t}</h2></div>` +
  `<div class="breadcrumb">${crumb}</div><hr class="chapter-rule" />${intro ? p(intro) : ''}`;
const v = (s) => `<code>{{${s}}}</code>`;
/** Varias capturas de celular en fila. */
const fila = (items, maxH) => `<div class="pair" style="grid-template-columns:repeat(${items.length},1fr)">${items.map(([f, c]) => `<div>${full(f, c, maxH)}</div>`).join('')}</div>`;

// ── Contenido: cada entrada es UNA página ───────────────────────────────────
const pgs = []; // escuela

// 1. Dónde están
pgs.push(
  chapter(1, 'Dónde están las constancias', 'Menú lateral → Documentos e Identidad → Carnets, constancias y QR → Constancias',
    'La constancia es un PDF firmado con <b>folio único</b> y un <b>código QR</b> para verificarla: de inscripción, de deportista activo, paz y salvo, de federación… La administra el dueño o un administrador de la escuela; las familias la piden desde su app.') +
  step(1, 'La sección Constancias',
    side(p('En <b>Carnets, constancias y QR</b>, la sección <b>Constancias</b> dice si hay solicitudes <b>por aprobar</b> (las que piden las familias desde la app). <b>Generar y enviar una constancia</b> la emite de una vez; <b>Plantillas</b> lleva al texto, la firma y el pie de cada tipo; <b>Ver todas las constancias</b> muestra emitidas y anuladas con su PDF.'),
      crop('c3d-p09-1.png', 'Secciones de constancias e inscripción.', 190))) +
  step(2, 'El orden que recomendamos',
    `<table class="tbl"><tr><th>Paso</th><th>Qué haces</th></tr>
      <tr><td><b>1 · Una sola vez</b></td><td>Crear las plantillas sugeridas y poner quién firma.</td></tr>
      <tr><td><b>2 · Emitir</b></td><td>Tú la emites, o la familia la pide y tú la apruebas.</td></tr>
      <tr><td><b>3 · Entregar</b></td><td>La familia recibe un aviso y la descarga en PDF.</td></tr>
      <tr><td><b>4 · Verificar</b></td><td>Quien escanea el QR del PDF ve si es válida o fue anulada.</td></tr></table>`) +
  tip('Los carnets van aparte', 'El carnet deportivo (identidad del club, generar carnets, reglas para entrar y escaneo) tiene su propia guía: <b>«Carnet 3D, identidad del club y habilitación al escanear»</b>.')
);

// 2. Plantillas
pgs.push(
  chapter(2, 'Plantillas de constancias', 'Constancias → Plantillas',
    'Cada plantilla es un tipo de constancia que tu escuela entrega: su título, su texto, quién la firma y el pie. Los datos del deportista (nombre, documento, equipo, fechas) se llenan solos al emitirla. <b>Mientras no haya plantillas activas, ni tú puedes emitir ni las familias pueden pedir.</b>') +
  full('p07-1.png', 'Constancias sin plantillas: la pantalla te lleva a crearlas.', 240) +
  step(1, 'Crea las plantillas sugeridas',
    p('En <b>Plantillas</b>, la primera vez aparece <b>Crear las plantillas sugeridas</b>: crea de un toque las más pedidas —<b>Constancia de inscripción</b>, <b>Constancia de deportista activo</b> y <b>Paz y salvo</b>— con un texto listo. También puedes <b>Empezar desde cero</b>.'),
    full('p07-2.png', 'Plantillas sugeridas, creadas y activas.', 210))
);
pgs.push(
  step(2, 'Edita el texto con variables',
    p(`Toca <b>Editar</b>. Escribe el texto tal como quieres que salga; donde va un dato del deportista, pon el cursor y toca la variable en el panel de la derecha (Nombre, Documento, Equipo, Desde…). Se escribe entre llaves, por ejemplo ${v('atleta.nombre')}. Si escribes mal una variable, el editor te avisa en amarillo.`),
    crop('p08-1.png', 'Editor de la plantilla: texto, variables, firma, pie y opciones.', 470)) +
  step(3, 'Firma, pie y opciones',
    p('<b>Quién firma</b>: nombre y cargo (salen bajo la línea de firma). <b>Imagen de la firma</b>: una foto de la firma sobre papel blanco, recortada, o un PNG con fondo transparente. <b>Pie de página</b>: una nota corta. <b>Activa</b>: las familias pueden pedirla. <b>Predeterminada</b>: la que aparece elegida al emitir (una por tipo).'))
);
pgs.push(
  step(4, 'Las variables disponibles',
    `<table class="tbl"><tr><th>Variable</th><th>Qué escribe</th><th>Ejemplo</th></tr>
      <tr><td>${v('atleta.nombre')}</td><td>Nombre del deportista</td><td>Sofía Herrera Gómez</td></tr>
      <tr><td>${v('atleta.identificacion')}</td><td>La frase del documento, concordada; vacía si la ficha no tiene documento</td><td>identificada con TI 1.023.456.789</td></tr>
      <tr><td>${v('atleta.tipo_doc')} · ${v('atleta.documento')}</td><td>Tipo y número de documento por separado</td><td>TI · 1.023.456.789</td></tr>
      <tr><td>${v('atleta.edad')} · ${v('atleta.fecha_nac')}</td><td>Edad cumplida y fecha de nacimiento</td><td>9 · 9 de abril de 2017</td></tr>
      <tr><td>${v('atleta.inscrito')} · ${v('atleta.activo')}</td><td>Palabra concordada con el género</td><td>inscrita · activa</td></tr>
      <tr><td>${v('equipo')} · ${v('sede')}</td><td>Equipo o categoría y sede</td><td>Natación — Infantil</td></tr>
      <tr><td>${v('inscripcion.inicio')} · ${v('inscripcion.vence')}</td><td>Desde cuándo está inscrito y hasta cuándo</td><td>1 de mayo de 2026</td></tr>
      <tr><td>${v('escuela.nombre')} · ${v('escuela.ciudad')}</td><td>Datos de la escuela (también dirección y teléfono)</td><td>Club Campestre Demo</td></tr>
      <tr><td>${v('folio')} · ${v('fecha_emision')}</td><td>Folio único y fecha de expedición</td><td>CCD-2026-00004</td></tr></table>`) +
  warn('Si falta un dato', 'Si la ficha del deportista no tiene un dato, ese espacio sale vacío y el texto se acomoda solo (por ejemplo, sin documento queda «Sofía Herrera, se encuentra inscrita…»). Al emitir te avisamos qué dato faltó para que lo completes.') +
  step(5, 'Mira la vista previa antes de usarla',
    p('<b>Vista previa</b> (en la tarjeta o dentro del editor) arma el PDF con datos de ejemplo y la marca «VISTA PREVIA». Así revisas el texto, la firma y el pie sin emitir nada.'))
);
pgs.push(
  full('p10-1.png', 'El PDF de la vista previa: datos de ejemplo, firma y marca «VISTA PREVIA».', 560) +
  step(6, 'Eliminar o desactivar',
    p('<b>Desactivar</b> esconde la plantilla para las familias y para emitir, sin borrar nada. <b>Eliminar</b> solo se puede si nunca se emitió una constancia con ella: si ya se usó, la pantalla te ofrece desactivarla, porque las constancias emitidas deben poder seguir verificándose.'))
);

// 3. Emitir desde la escuela
pgs.push(
  chapter(3, 'Emitir una constancia desde la escuela', 'Constancias → Nueva constancia',
    'Cuando una familia te pide una constancia por WhatsApp o en la recepción, no hace falta que la pida en la app: la emites tú directamente.') +
  step(1, 'Elige el deportista y la plantilla',
    p('Toca <b>Nueva constancia</b>, escribe el nombre del deportista, elígelo y escoge la plantilla. Toca <b>Emitir constancia</b>: sale emitida de una vez, con su PDF, y la familia la ve en su app con un aviso.'),
    full('p11-1.png', 'Nueva constancia: deportista y plantilla.', 340)) +
  tip('Fichas sin cuenta', 'Un deportista que aparece como «Ficha sin cuenta» no se puede elegir: invita a la familia para que tenga su app y luego emítele la constancia.')
);
pgs.push(
  step(2, 'Revisa el aviso de datos faltantes',
    p('Si la ficha no tenía algún dato que usa la plantilla, el aviso lo dice («Faltaron datos en la ficha: tipo de documento y número de documento»). Complétalo en la ficha del deportista y toca <b>Actualizar datos</b> en la fila: el PDF se vuelve a generar con los datos al día, <b>mismo folio</b>.'),
    full('p12-1.png', 'Constancia emitida y aviso de los datos que faltaron.', 560))
);
pgs.push(
  step(3, 'Así sale el PDF',
    side(p('Encabezado con el color y el logo de la escuela, el folio y la fecha; el título; el texto con los datos del deportista; la firma; y abajo un <b>código QR</b> con el link para verificarla.') +
      p('El folio tiene las iniciales de tu escuela, el año y un consecutivo (por ejemplo <b>CCD-2026-00004</b>): nunca se repite.') +
      p('En la fila de cada constancia emitida tienes: <b>PDF</b> (descargar), <b>Actualizar datos</b>, copiar el <b>link de verificación</b> y <b>anular</b>.'),
      crop('p13-1.png', 'Constancia real emitida para Sofía Herrera.', 300))) +
  warn('El logo', 'El logo y los colores propios de la escuela salen en el PDF cuando tu plan incluye <b>marca propia</b>. Si no, el encabezado sale con los colores de SportMaps y el nombre de tu escuela.')
);
pgs.push(
// 4. Lo que piden las familias
  chapter(4, 'Lo que piden las familias y los deportistas', 'Constancias → filtro Por aprobar',
    'El acudiente pide las constancias de sus hijos y el deportista adulto las suyas, desde la app (<b>Más → Constancias</b>); cada uno tiene su propia guía. A ti te llega el aviso «Nueva solicitud de constancia» y la solicitud queda en <b>Por aprobar</b>. Si la piden dos veces, no se duplica.') +
  step(1, 'Tú la apruebas',
    p('En <b>Constancias</b>, el filtro <b>Por aprobar</b> muestra las solicitudes. <b>Emitir</b> la aprueba, genera el PDF y le avisa a la familia («Constancia lista»). <b>No aprobar</b> la cierra con un motivo que le llega a la familia.'),
    full('p15-1.png', 'Solicitud de Tomás Herrera por aprobar.', 260) + full('p15-2.png', 'Aprobada: emitida, con PDF y la familia avisada.', 300))
);

// 5. Anular y verificar
pgs.push(
  chapter(5, 'Anular y verificar una constancia', 'Constancias → Emitidas · Página pública de verificación',
    'Una constancia con un error se <b>anula</b> (no se borra): queda registrada como anulada y cualquiera que la verifique lo ve.') +
  pair('p16-1.png', 'Anular con motivo: le llega a la familia.', 'p16-2.png', 'Listado: emitidas, por aprobar y anuladas.', 230) +
  step(1, 'Anular',
    p('En la fila de la constancia emitida toca el ícono de <b>anular</b>, escribe el motivo (opcional) y confirma. La familia recibe el aviso con el motivo y ya no puede descargarla. Si el error era de datos, corrige la ficha y emite una nueva.')) +
  step(2, 'Verificar: con el QR o con el folio',
    p('Quien recibe la constancia (un colegio, una liga, un club) escanea el QR del PDF y ve si es <b>válida</b> o fue <b>anulada</b>, con el nombre completo. También puede digitar el <b>folio</b> en la misma página: por privacidad, con el folio solo ve el primer nombre y las iniciales.'))
);
pgs.push(
  trio([['p17-1.png', 'Con el QR: nombre completo.'], ['p17-2.png', 'Con el folio: «Sofía H.».'], ['p17-3.png', 'Anulada: ya no es válida.']], 420) +
  tip('Copiar el link', 'El ícono de copiar en la fila de la constancia copia el link de verificación, para mandarlo junto con el PDF.') +

// 6. Paz y salvo
  chapter(6, 'Paz y salvo', 'Constancias → Plantillas · App de la familia → Más → Constancias',
    'El paz y salvo es una constancia más, con una regla propia: <b>solo sale si la familia está al día</b>. Si tiene cobros vencidos, ni la familia lo puede pedir ni la escuela lo puede emitir hasta que pague.')
);
pgs.push(
  step(1, 'Tener la plantilla activa',
    p('En <b>Constancias → Plantillas</b> usa la de tipo <b>Paz y salvo</b> (viene entre las sugeridas) o crea una. Revisa quién firma y déjala <b>Activa</b>: así les aparece a las familias.') +
    p(`Texto sugerido: «${v('escuela.nombre')} certifica que ${v('atleta.nombre')}, ${v('atleta.identificacion')}, ${v('atleta.inscrito')} en ${v('equipo')}, se encuentra a paz y salvo por todo concepto con la institución a la fecha.»`)) +
  step(2, 'Cuando la familia o el deportista lo pide',
    p('Lo piden desde la app como cualquier constancia. Si están al día, queda <b>En revisión</b> y te llega el aviso. Si tienen cobros vencidos, la app no los deja: les dice cuántos tienen y que paguen en <b>Pagos</b> (ver las guías de padres y de deportistas).')) +
  step(3, 'Cómo lo emite la escuela',
    p('Igual que cualquier constancia: <b>Emitir</b> en «Por aprobar» o <b>Nueva constancia</b> → plantilla «Paz y salvo». Si entre la solicitud y la emisión vence un cobro, la pantalla lo frena con el mensaje «No se puede dar el paz y salvo: hay N cobro(s) vencido(s)».')) +
  `<table class="tbl"><tr><th>Situación de la familia</th><th>Qué pasa</th></tr>
    <tr><td>Todo pagado o cobros que aún no vencen</td><td>Se pide y se emite normal.</td></tr>
    <tr><td>Un cobro vencido (de ese deportista o de la familia)</td><td>No se puede pedir ni emitir. La familia ve cuántos cobros tiene vencidos.</td></tr>
    <tr><td>Pagó lo vencido</td><td>Ya lo puede pedir de nuevo, al instante.</td></tr></table>`
);

// 7. Preguntas frecuentes
pgs.push(
  chapter(7, 'Preguntas frecuentes', 'Checklist cuando algo no sale', '') +
  `<table class="tbl"><tr><th>Pasa esto</th><th>Haz esto</th></tr>
    <tr><td>La familia no ve «Pedir una constancia» o le dice «La escuela aún no ofrece constancias».</td><td>Revisa que tengas al menos una plantilla <b>Activa</b> en Constancias → Plantillas.</td></tr>
    <tr><td>El botón «Nueva constancia» está apagado.</td><td>No hay plantillas activas: crea las sugeridas.</td></tr>
    <tr><td>En la constancia falta el documento o el equipo.</td><td>Completa la ficha del deportista y toca <b>Actualizar datos</b> en la fila de la constancia.</td></tr>
    <tr><td>No sale la firma.</td><td>Sube la imagen otra vez (foto o PNG) y mira la <b>Vista previa</b>.</td></tr>
    <tr><td>No sale el logo de la escuela.</td><td>El logo propio depende de que tu plan incluya marca propia.</td></tr>
    <tr><td>Un deportista aparece como «Ficha sin cuenta» y no se puede elegir.</td><td>Invita a la familia para que tenga cuenta; luego ya se le puede emitir.</td></tr>
    <tr><td>¿Se cobra la constancia?</td><td>No: hoy las constancias no tienen costo.</td></tr>
    <tr><td>La familia no puede pedir el paz y salvo.</td><td>Tiene cobros vencidos: cuando pague, lo puede pedir. Si no aparece en la lista, revisa que la plantilla «Paz y salvo» esté <b>Activa</b>.</td></tr>
    <tr><td>Se emitió con un error.</td><td>Anúlala con el motivo y emite una nueva.</td></tr>
    <tr><td>Alguien no puede escanear el QR.</td><td>Que digite el <b>folio</b> en la página de verificación.</td></tr></table>`
);

// ── Padres y deportistas (celular) ──────────────────────────────────────────
function guiaApp({ carpeta, quien, ruta, paraQuien, ejemplo }) {
  const f = (n) => `${carpeta}/${n}`;
  const g = [];
  g.push(
    chapter(1, 'Dónde están tus constancias', ruta,
      `La escuela entrega constancias en PDF, con <b>folio único</b> y un <b>código QR</b> para verificarlas: de inscripción, de deportista activo, paz y salvo… ${quien} las pides desde la app y las descargas apenas están listas.`) +
    fila([[f('paso-02.png'), 'Las listas y las que están en revisión.'], [f('paso-03.png'), 'Descargar y Verificar en cada una.'], [f('paso-09.png'), 'Así la ve quien la verifica.']], 420) +
    step(1, 'Descargar', p('Toca <b>Descargar</b> y el PDF queda en el celular, listo para enviarlo al colegio, a la liga o a quien lo pida.')) +
    step(2, 'Verificar', p('<b>Verificar</b> abre la misma página que abre el código QR del PDF: dice si la constancia es <b>válida</b> o fue <b>anulada</b>, con su folio y la fecha. Quien la recibe también puede digitar el folio en esa página.'))
  );
  g.push(
    chapter(2, 'Pedir una constancia', `${ruta} → Pedir una constancia`, '') +
    fila([[f('paso-04.png'), 'Pedir una constancia.'], [f('paso-05.png'), `${paraQuien} y cuál.`], [f('paso-06.png'), 'Queda «En revisión».'], [f('paso-07.png'), 'Emitida: lista con su PDF.']], 330) +
    step(1, 'Elige para quién y cuál',
      p(`Toca <b>Pedir una constancia</b>. En <b>¿Para quién?</b> ${ejemplo} En <b>¿Qué constancia?</b> solo aparecen las que tu escuela ofrece. Toca <b>Pedirla</b>.`)) +
    step(2, 'Queda en revisión',
      p('La constancia aparece <b>En revisión</b> y a la escuela le llega el aviso. Si la pides dos veces, no se duplica.')) +
    step(3, 'Cuando la escuela la emite',
      p('Te llega un aviso y la constancia aparece como <b>Lista</b>, con <b>Descargar</b> y <b>Verificar</b>. Si la escuela no la aprueba, el aviso te dice el motivo.'))
  );
  g.push(
    chapter(3, 'Paz y salvo', `${ruta} → Pedir una constancia → Paz y salvo`,
      'El paz y salvo es una constancia más, con una regla propia: <b>solo sale si estás al día</b>.') +
    side(
      p('Si tienes cobros vencidos, la app no deja pedirlo: te dice cuántos cobros vencidos tienes y que pagues en la pestaña <b>Pagos</b>. Apenas pagues lo vencido, lo puedes pedir de nuevo, al instante.') +
      `<table class="tbl"><tr><th>Tu situación</th><th>Qué pasa</th></tr>
        <tr><td>Todo pagado, o cobros que aún no vencen</td><td>Lo pides normal y queda En revisión.</td></tr>
        <tr><td>Uno o más cobros vencidos</td><td>No se puede pedir; la app te dice cuántos.</td></tr>
        <tr><td>Pagaste lo vencido</td><td>Ya lo puedes pedir.</td></tr></table>`,
      full(f('paz-y-salvo.png'), 'Con cobros vencidos, el paz y salvo no sale.', 520))
  );
  g.push(
    chapter(4, 'Preguntas frecuentes', 'Cuando algo no sale', '') +
    `<table class="tbl"><tr><th>Pasa esto</th><th>Haz esto</th></tr>
      <tr><td>Dice «La escuela aún no ofrece constancias».</td><td>Tu escuela todavía no activó ninguna. Pregúntale por WhatsApp.</td></tr>
      <tr><td>No aparece la constancia que necesito.</td><td>Solo salen las que tu escuela ofrece. Pídele que la active.</td></tr>
      <tr><td>Lleva días En revisión.</td><td>La escuela la tiene que aprobar. Escríbele al club desde Más.</td></tr>
      <tr><td>No me deja pedir el paz y salvo.</td><td>Tienes cobros vencidos: págalos en Pagos y vuelve a pedirlo.</td></tr>
      <tr><td>La constancia tiene un dato mal.</td><td>Avísale a la escuela: la corrige y emite una nueva. La anterior queda anulada.</td></tr>
      <tr><td>¿Cuesta algo?</td><td>No: hoy las constancias no tienen costo.</td></tr>
      <tr><td>Quien la recibe no puede escanear el QR.</td><td>Que digite el folio en la página de verificación.</td></tr></table>`
  );
  return g;
}

const MANUALES = [
  { slug: 'constancias-escuela', titulo: 'Constancias · Escuela', roles: 'Dueño/Admin', paginas: pgs, capitulos: 7,
    sub: 'Cómo configurar las plantillas, emitir constancias, aprobar las que piden las familias y los deportistas, dar el paz y salvo y verificar cualquier constancia con su código QR.' },
  { slug: 'constancias-padres', titulo: 'Constancias · Padres', roles: 'Acudientes', capitulos: 4,
    sub: 'Cómo pedir las constancias de tus hijos desde la app, descargarlas, verificarlas y pedir el paz y salvo.',
    paginas: guiaApp({ carpeta: 'fotos-padres', quien: 'Tú', ruta: 'App → Más → Constancias', paraQuien: 'Para cuál hijo',
      ejemplo: 'elige a cuál de tus hijos.' }) },
  { slug: 'constancias-deportistas', titulo: 'Constancias · Deportistas', roles: 'Deportista adulto', capitulos: 4,
    sub: 'Cómo pedir tus constancias desde la app, descargarlas, verificarlas y pedir el paz y salvo.',
    paginas: guiaApp({ carpeta: 'fotos-deportistas', quien: 'Tú', ruta: 'App → Más → Mi actividad → Constancias', paraQuien: '«Yo»',
      ejemplo: 'elige <b>Yo</b>. (Si además eres acudiente, también salen tus hijos.)' }) },
];

const cover = (m) => `<div class="page cover"><div class="cover-inner">
  <div><div class="logo"><span class="pin"></span>SportMaps</div></div>
  <div>
    <div class="cover-eyebrow"><span class="dot" style="background:#4fd17a"></span>Guía de uso · Academias</div>
    <h1 class="cover-title">${m.titulo.replace(' · ', '<br/>')}</h1>
    <p class="cover-sub">${m.sub}</p>
    <div class="pills"><span class="pill">Rol: ${m.roles}</span><span class="pill">${m.capitulos} capítulos</span><span class="pill">Capturas reales del producto</span></div>
  </div>
  <div class="cover-footer">SportMaps © 2026 · diciembre</div>
</div></div>`;

const css = fs.readFileSync(path.join(here, 'manual.css'), 'utf8');
fs.mkdirSync(OUTDIR, { recursive: true });
const browser = await chromium.launch();
try {
  for (const m of MANUALES) {
    const total = m.paginas.length + 1;
    const foot = (n) => `<div class="footer"><span>SportMaps · Guía de uso</span><span>Página ${n} de ${total}</span></div>`;
    const doc = `<!doctype html><html><head><meta charset="utf-8" /><title>SportMaps — ${m.titulo} (Academias)</title><style>${css}</style></head><body>` +
      cover(m) + m.paginas.map((pg, i) => `<div class="page">${pg}${foot(i + 2)}</div>`).join('\n') + `</body></html>`;
    const out = path.join(OUTDIR, m.slug);
    fs.writeFileSync(`${out}.html`, doc, 'utf8');
    const page = await browser.newPage();
    await page.goto('file:///' + `${out}.html`.replace(/\\/g, '/'));
    await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalHeight > 0));
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.evaluate(() => [...document.querySelectorAll('.page')].map((el, i) => ({ n: i + 1, h: el.scrollHeight })).filter((x) => x.h > 1056));
    if (overflow.length) console.warn(`⚠️  ${m.slug}: páginas que desbordan 1056px →`, JSON.stringify(overflow));
    await page.pdf({ path: `${out}.pdf`, width: '816px', height: '1056px', printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
    await page.close();
    console.log(`✅ ${out}.pdf (${total} páginas)`);
  }
} finally { await browser.close(); }
