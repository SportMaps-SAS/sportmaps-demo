// Manual del registro de escuelas (2026-11-23): guía interactiva con ramas + PDF clásico,
// desde contenido.mjs y la grabación de video.mjs (fotos y clips sincronizados).
//
//   node docs/manuales/_src/registro-escuela/build.mjs
//
// Salida (docs/manuales/academias/):
//   registro-escuela/index.html  · guía interactiva (publicable como Artifact, rutas relativas)
//   registro-escuela/img/{computador,celular}/paso-NN.jpg · clips/{computador,celular}/paso-NN.mp4
//   registro-escuela/registro-escuela.mp4 (video completo de computador)
//   registro-escuela.pdf · manual clásico (todas las ramas)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { here } from './comun.mjs';
import { PORTADA, CAPITULOS } from './contenido.mjs';

const repo = path.resolve(here, '../../../..');
const { chromium } = createRequire(path.join(repo, 'frontend', 'package.json'))('playwright');
const LOCAL = process.env.LOCALAPPDATA || '';
const FFMPEG = fs.existsSync(path.join(LOCAL, 'ffmpeg', 'bin', 'ffmpeg.exe')) ? path.join(LOCAL, 'ffmpeg', 'bin', 'ffmpeg.exe') : 'ffmpeg';
const VID = path.join(repo, 'docs/manuales/video');
const OUT = path.join(repo, 'docs/manuales/academias/registro-escuela');
const PDF = path.join(repo, 'docs/manuales/academias/registro-escuela.pdf');
const VISTAS = { computador: { video: 'registro-escuela', ancho: 1280 }, celular: { video: 'registro-escuela-celular', ancho: 0 } };
const nn = (n) => String(n).padStart(2, '0');

// ── 1. Fotos y clips ─────────────────────────────────────────────────────────
const aSeg = (t) => { const [h, m, r] = t.split(':'); const [s, ms] = r.split(','); return +h * 3600 + +m * 60 + +s + +ms / 1000; };
function tramos(srtFile) {
  const bloques = fs.readFileSync(srtFile, 'utf8').trim().split(/\r?\n\r?\n/);
  return bloques.map((b) => aSeg(b.split(/\r?\n/)[1].split(' --> ')[0]));
}
function assets() {
  for (const [vista, v] of Object.entries(VISTAS)) {
    const fotos = path.join(here, `shots-${vista}`);
    const mp4 = path.join(VID, `${v.video}.mp4`);
    if (!fs.existsSync(mp4)) throw new Error(`Falta ${mp4}: corre video.mjs${vista === 'celular' ? ' con MOVIL=1' : ''}`);
    const inicios = tramos(path.join(VID, `${v.video}.srt`));
    const fin = Number(execFileSync(FFMPEG.replace(/ffmpeg(\.exe)?$/, 'ffprobe$1'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4], { encoding: 'utf8' }));
    const dImg = path.join(OUT, 'img', vista); const dClip = path.join(OUT, 'clips', vista);
    fs.mkdirSync(dImg, { recursive: true }); fs.mkdirSync(dClip, { recursive: true });
    inicios.forEach((ini, i) => {
      const n = nn(i + 1);
      const png = path.join(fotos, `paso-${n}.png`);
      if (!fs.existsSync(png)) throw new Error(`Falta ${png}`);
      const escala = v.ancho ? ['-vf', `scale=${v.ancho}:-2`] : [];
      execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', png, ...escala, '-q:v', '4', path.join(dImg, `paso-${n}.jpg`)]);
      const hasta = i + 1 < inicios.length ? inicios[i + 1] : fin;
      execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-ss', ini.toFixed(2), '-to', hasta.toFixed(2), '-i', mp4, ...escala,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart',
        path.join(dClip, `paso-${n}.mp4`)]);
    });
    console.log(`  ${vista}: ${inicios.length} fotos y clips`);
  }
  fs.copyFileSync(path.join(VID, 'registro-escuela.mp4'), path.join(OUT, 'registro-escuela.mp4'));
}

// ── 2. Guía interactiva ──────────────────────────────────────────────────────
const esc = (s) => s.replace(/"/g, '&quot;');
const plano = (h) => h.replace(/<[^>]+>/g, '');
function guia() {
  const paso = (p) => {
    const ramaVia = p.rama?.via ?? '';
    const ramaModelo = p.rama?.modelo?.join(' ') ?? '';
    const aviso = p.aviso ? `<aside class="aviso aviso-${p.aviso.tipo}"><span class="aviso-tag">${p.aviso.tag}</span><p>${p.aviso.html}</p></aside>` : '';
    return `<li class="paso" data-via="${ramaVia}" data-modelo="${ramaModelo}" data-foto="${nn(p.foto)}">
      <div class="paso-texto">
        <h3><span class="num" aria-hidden="true"></span>${p.titulo}</h3>
        <p>${p.texto}</p>${aviso}
      </div>
      <figure class="paso-media">
        <div class="marco">
          <img loading="lazy" alt="${esc(plano(p.titulo))}" data-src-base="paso-${nn(p.foto)}" src="img/computador/paso-${nn(p.foto)}.jpg">
        </div>
        <button type="button" class="ver-clip" aria-label="Ver el clip de este paso: ${esc(plano(p.titulo))}">▶ Ver el clip de este paso</button>
      </figure>
    </li>`;
  };
  const caps = CAPITULOS.map((c, i) => `<section class="capitulo" id="${c.id}" aria-labelledby="h-${c.id}">
      <header class="cap-cabeza">
        <span class="cap-num">${i + 1}</span>
        <div><h2 id="h-${c.id}">${c.titulo}</h2><p class="ruta">${c.ruta}</p></div>
      </header>
      <p class="cap-intro">${c.intro}</p>
      <ol class="pasos">${c.pasos.map(paso).join('')}</ol>
    </section>`).join('');

  return `<title>Registro de escuelas</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@600;700;800&family=Inter:wght@400;500;600;700&display=swap">
<style>
/* Guía de cancha: columna de pasos con la pantalla real al lado; las elecciones de arriba
   recortan la lista a tu camino. Verde SportMaps + naranja de los números de paso. */
:root {
  --bg: #f5f8f4; --panel: #ffffff; --tinta: #16241a; --suave: #4d5c51; --linea: #d9e4da;
  --verde: #248223; --verde-fondo: #e6f3e6; --naranja: #e86f1c; --naranja-fondo: #fff1e5;
  --aviso: #7a4413; --sombra: 0 1px 2px rgba(22,36,26,.06), 0 8px 24px rgba(22,36,26,.06);
  --f-titulo: 'Baloo 2', 'Trebuchet MS', system-ui, sans-serif;
  --f-texto: 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --bg: #0d1a11; --panel: #13241a; --tinta: #e9f1ea; --suave: #a3b5a7; --linea: #24382a;
  --verde: #4fbf4e; --verde-fondo: #173a1b; --naranja: #ff9a4d; --naranja-fondo: #3a2413;
  --aviso: #ffd2a8; --sombra: 0 1px 2px rgba(0,0,0,.3); color-scheme: dark; } }
:root[data-theme="dark"] {
  --bg: #0d1a11; --panel: #13241a; --tinta: #e9f1ea; --suave: #a3b5a7; --linea: #24382a;
  --verde: #4fbf4e; --verde-fondo: #173a1b; --naranja: #ff9a4d; --naranja-fondo: #3a2413;
  --aviso: #ffd2a8; --sombra: 0 1px 2px rgba(0,0,0,.3); color-scheme: dark; }
* { box-sizing: border-box; }
body { background: var(--bg); color: var(--tinta); font: 400 16px/1.6 var(--f-texto);
  padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); }
.envoltura { max-width: 1120px; margin: 0 auto; padding-block: 32px 64px; display: grid; gap: 40px; }
h1, h2, h3 { font-family: var(--f-titulo); line-height: 1.15; text-wrap: balance; margin: 0; }
.portada { display: grid; gap: 14px; }
.marca { font: 700 13px/1 var(--f-texto); letter-spacing: .08em; text-transform: uppercase; color: var(--verde); }
.portada h1 { font-size: clamp(2.2rem, 5vw, 3.4rem); font-weight: 800; }
.portada p { max-width: 62ch; margin: 0; color: var(--suave); font-size: 1.05rem; }
.elecciones { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px;
  background: var(--panel); border: 1px solid var(--linea); border-radius: 16px; padding: 20px; box-shadow: var(--sombra); }
.eleccion { display: grid; gap: 10px; min-width: 0; border: 0; padding: 0; margin: 0; }
.eleccion legend { font: 600 13px/1.3 var(--f-texto); color: var(--suave); padding: 0; margin-bottom: 10px; }
.opciones { display: flex; flex-wrap: wrap; gap: 8px; }
.opciones label { position: relative; }
.opciones input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
.opciones span { display: inline-block; padding: 8px 14px; border-radius: 999px; border: 1px solid var(--linea);
  font-weight: 600; font-size: 14px; color: var(--tinta); background: var(--bg); transition: background .15s, border-color .15s; }
.opciones input:checked + span { background: var(--verde); border-color: var(--verde); color: #fff; }
.opciones input:focus-visible + span { outline: 3px solid var(--naranja); outline-offset: 2px; }
.video-completo { display: grid; gap: 12px; }
.video-completo h2 { font-size: 1.4rem; }
.video-completo video { width: 100%; max-width: 100%; border-radius: 12px; border: 1px solid var(--linea); background: #000; }
.video-completo p { margin: 0; color: var(--suave); font-size: 14px; }
.capitulo { display: grid; gap: 18px; }
.cap-cabeza { display: flex; gap: 14px; align-items: center; }
.cap-num { flex: none; width: 44px; height: 44px; border-radius: 12px; background: var(--verde); color: #fff;
  display: grid; place-items: center; font: 800 22px/1 var(--f-titulo); }
.cap-cabeza h2 { font-size: 1.8rem; }
.ruta { margin: 2px 0 0; color: var(--suave); font-size: 14px; }
.cap-intro { margin: 0; max-width: 68ch; }
.pasos { list-style: none; margin: 0; padding: 0; display: grid; gap: 20px; }
.paso { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 24px; align-items: start;
  background: var(--panel); border: 1px solid var(--linea); border-radius: 16px; padding: 22px; }
.paso[hidden] { display: none; }
.paso-texto { display: grid; gap: 10px; min-width: 0; }
.paso h3 { font-size: 1.25rem; display: flex; gap: 10px; align-items: baseline; }
.num { flex: none; min-width: 30px; height: 30px; border-radius: 999px; background: var(--naranja); color: #fff;
  font: 700 14px/30px var(--f-texto); text-align: center; font-variant-numeric: tabular-nums; }
.paso p { margin: 0; }
.aviso { border-radius: 10px; padding: 10px 14px; display: grid; gap: 4px; font-size: 14px; }
.aviso-tip { background: var(--verde-fondo); }
.aviso-warn { background: var(--naranja-fondo); color: var(--aviso); }
.aviso-tag { font-weight: 700; font-size: 11px; letter-spacing: .06em; text-transform: uppercase; }
.paso-media { margin: 0; display: grid; gap: 10px; min-width: 0; }
.marco { border: 1px solid var(--linea); border-radius: 12px; overflow: hidden; background: var(--bg); }
.marco img, .marco video { display: block; width: 100%; max-width: 100%; height: auto; }
body.vista-celular .marco { max-width: 300px; justify-self: center; }
.ver-clip { justify-self: start; border: 1px solid var(--verde); color: var(--verde); background: transparent;
  border-radius: 999px; padding: 7px 14px; font: 600 14px/1 var(--f-texto); cursor: pointer; }
.ver-clip:hover { background: var(--verde-fondo); }
.ver-clip:focus-visible { outline: 3px solid var(--naranja); outline-offset: 2px; }
.pie { color: var(--suave); font-size: 13px; border-top: 1px solid var(--linea); padding-top: 16px; }
@media (max-width: 760px) {
  .paso { grid-template-columns: minmax(0, 1fr); padding: 16px; }
  .cap-cabeza h2 { font-size: 1.5rem; }
}
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
</style>
<div class="envoltura">
  <header class="portada">
    <span class="marca">SportMaps · Guía para escuelas</span>
    <h1>${PORTADA.titulo}</h1>
    <p>${PORTADA.sub} Elige abajo cómo lo vas a hacer y la guía te muestra solo tus pasos.</p>
  </header>

  <form class="elecciones" id="elecciones" aria-label="Tu camino">
    <fieldset class="eleccion"><legend>¿Cómo creas tu cuenta?</legend>
      <div class="opciones">
        <label><input type="radio" name="via" id="via-correo" value="correo" checked><span>Con correo y contraseña</span></label>
        <label><input type="radio" name="via" id="via-google" value="google"><span>Con Google</span></label>
      </div></fieldset>
    <fieldset class="eleccion"><legend>¿Cómo organizas a tus deportistas?</legend>
      <div class="opciones">
        <label><input type="radio" name="modelo" id="modelo-teams" value="teams"><span>Equipos</span></label>
        <label><input type="radio" name="modelo" id="modelo-plans" value="plans"><span>Planes</span></label>
        <label><input type="radio" name="modelo" id="modelo-both" value="both" checked><span>Ambos</span></label>
      </div></fieldset>
    <fieldset class="eleccion"><legend>¿Desde dónde lo haces?</legend>
      <div class="opciones">
        <label><input type="radio" name="vista" id="vista-computador" value="computador" checked><span>Computador</span></label>
        <label><input type="radio" name="vista" id="vista-celular" value="celular"><span>Celular</span></label>
      </div></fieldset>
  </form>

  <section class="video-completo" aria-labelledby="h-video">
    <h2 id="h-video">El registro completo en video</h2>
    <video controls preload="none" poster="img/computador/paso-07.jpg" src="registro-escuela.mp4"></video>
    <p>3 minutos, con voz y subtítulos: correo, asistente con modelo «Ambos», «Terminar después», «Te falta», cobros y, al final, el camino con Google.</p>
  </section>

  ${caps}

  <footer class="pie">SportMaps © 2026 · ${PORTADA.fecha}. Pantallas reales de SportMaps con datos de ejemplo (Academia Los Tigres).</footer>
</div>
<script>
(() => {
  const form = document.getElementById('elecciones');
  const leer = (k, d) => { try { return localStorage.getItem('registro-escuela:' + k) || d; } catch { return d; } };
  const guardar = (k, v) => { try { localStorage.setItem('registro-escuela:' + k, v); } catch {} };
  const vistaInicial = window.matchMedia('(max-width: 760px)').matches ? 'celular' : 'computador';
  const estado = { via: leer('via', 'correo'), modelo: leer('modelo', 'both'), vista: leer('vista', vistaInicial) };
  for (const [k, v] of Object.entries(estado)) { const el = document.getElementById(k + '-' + v); if (el) el.checked = true; }

  function aplicar() {
    document.body.classList.toggle('vista-celular', estado.vista === 'celular');
    for (const cap of document.querySelectorAll('.capitulo')) {
      let n = 0;
      for (const p of cap.querySelectorAll('.paso')) {
        const via = p.dataset.via, modelos = p.dataset.modelo ? p.dataset.modelo.split(' ') : null;
        const ver = (!via || via === estado.via) && (!modelos || modelos.includes(estado.modelo));
        p.hidden = !ver;
        if (ver) p.querySelector('.num').textContent = ++n;
        const marco = p.querySelector('.marco');
        const vid = marco.querySelector('video');
        if (vid) { vid.pause(); vid.remove(); marco.querySelector('img').hidden = false; p.querySelector('.ver-clip').textContent = '▶ Ver el clip de este paso'; }
        const img = marco.querySelector('img');
        const src = 'img/' + estado.vista + '/' + img.dataset.srcBase + '.jpg';
        if (img.getAttribute('src') !== src) img.setAttribute('src', src);
      }
    }
  }
  form.addEventListener('change', (e) => { estado[e.target.name] = e.target.value; guardar(e.target.name, e.target.value); aplicar(); });
  form.addEventListener('submit', (e) => e.preventDefault());

  document.addEventListener('click', (e) => {
    const b = e.target.closest('.ver-clip'); if (!b) return;
    const p = b.closest('.paso'); const marco = p.querySelector('.marco'); const img = marco.querySelector('img');
    const actual = marco.querySelector('video');
    if (actual) { actual.pause(); actual.remove(); img.hidden = false; b.textContent = '▶ Ver el clip de este paso'; return; }
    const v = document.createElement('video');
    v.controls = true; v.playsInline = true; v.preload = 'auto';
    v.src = 'clips/' + estado.vista + '/paso-' + p.dataset.foto + '.mp4';
    v.poster = img.getAttribute('src');
    img.hidden = true; marco.appendChild(v); b.textContent = '■ Volver a la foto';
    v.play().catch(() => {});
  });
  aplicar();
})();
</script>`;
}

// ── 3. PDF clásico (sistema visual de los manuales V2) ───────────────────────
function pdfHtml() {
  const css = fs.readFileSync(path.join(here, '../manual-acudiente-v2/manual.css'), 'utf8');
  const foto = (n) => fs.readFileSync(path.join(OUT, 'img', 'computador', `paso-${nn(n)}.jpg`)).toString('base64');
  const etiquetaRama = (r) => !r ? '' : r.via ? (r.via === 'google' ? 'Si te registras con Google' : 'Si te registras con correo')
    : r.modelo.length === 2 && r.modelo.includes('both') ? `Si elegiste ${r.modelo.includes('teams') ? '«Equipos» o «Ambos»' : '«Planes» o «Ambos»'}` : '';
  const grupos = CAPITULOS.map((c, ci) => {
    let n = 0; let via = null;
    const bloques = c.pasos.map((p) => {
      // Cada rama de registro (correo / Google) numera desde 1.
      if (p.rama?.via && p.rama.via !== via) { via = p.rama.via; n = 0; }
      n++;
      const rama = etiquetaRama(p.rama);
      const aviso = p.aviso ? `<div class="callout ${p.aviso.tipo === 'warn' ? 'warn' : 'tip'}"><span class="tag">${p.aviso.tag}</span>${p.aviso.html}</div>` : '';
      return `<div class="step">${rama ? `<div class="breadcrumb" style="margin:0 0 6px;color:#c2540d;font-weight:700">${rama}</div>` : ''}<div class="step-head"><div class="step-badge">${n}</div><div class="step-title">${p.titulo}</div></div>
        <p>${p.texto}</p>${aviso}
        <div class="shot-wrap"><img class="shot" style="width:500px;max-height:none" src="data:image/jpeg;base64,${foto(p.foto)}" alt=""/></div></div>`;
    });
    return `<div class="grp" data-chapter="1"><div class="chap"><div class="chapter-head"><div class="chapter-badge">${ci + 1}</div><h2 class="chapter-title">${c.titulo}</h2></div>
      <div class="breadcrumb">${c.ruta}</div><hr class="chapter-rule" /><p>${c.intro}</p></div>${bloques.join('')}</div>`;
  }).join('');
  const portada = `<div class="page cover"><div class="cover-inner">
    <div><div class="logo"><span class="pin"></span>SportMaps</div></div>
    <div>
      <div class="cover-eyebrow"><span class="dot" style="background:#4fd17a"></span>Guía de uso · Escuelas</div>
      <h1 class="cover-title">${PORTADA.titulo}</h1>
      <p class="cover-sub">${PORTADA.sub}</p>
      <div class="pills"><span class="pill">Correo o Google</span><span class="pill">Equipos, planes o ambos</span><span class="pill">Capturas reales</span></div>
    </div>
    <div class="cover-footer">SportMaps © 2026 · ${PORTADA.fecha} · también como guía interactiva y en video</div>
  </div></div>`;
  const layout = `<script>window.addEventListener('load', async () => { await document.fonts.ready;
    const MAX = 1056; const pages = []; let cur = null;
    const nueva = () => { cur = document.createElement('div'); cur.className = 'page'; document.body.appendChild(cur); pages.push(cur); };
    for (const g of [...document.querySelectorAll('#src > .grp')]) {
      const kids = [...g.children]; nueva();
      for (let i = 0; i < kids.length; i++) {
        const unit = [kids[i]];
        if (kids[i].classList.contains('chap') && kids[i + 1]) unit.push(kids[++i]);
        unit.forEach((k) => cur.appendChild(k));
        if (cur.scrollHeight > MAX && cur.children.length > unit.length) { nueva(); unit.forEach((k) => cur.appendChild(k)); }
      }
    }
    document.getElementById('src').remove();
    const total = pages.length + 1;
    pages.forEach((pg, i) => { const f = document.createElement('div'); f.className = 'footer';
      f.innerHTML = '<span>SportMaps · Guía de uso</span><span>Página ' + (i + 2) + ' de ' + total + '</span>'; pg.appendChild(f); });
    window.__laidOut = true; });<\/script>`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"/><title>SportMaps — ${PORTADA.titulo}</title><style>${css}
    .step p { margin: 0 0 10px; } .shot-wrap { margin-top: 6px; } </style></head><body>${portada}<div id="src" style="width:816px">${grupos}</div>${layout}</body></html>`;
}

async function pdf() {
  const tmp = path.join(here, 'trabajo', 'manual-pdf.html');
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  fs.writeFileSync(tmp, pdfHtml(), 'utf8');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('file:///' + tmp.replace(/\\/g, '/'));
  await page.waitForFunction(() => window.__laidOut === true, null, { timeout: 60000 });
  const desbordan = await page.evaluate(() => [...document.querySelectorAll('.page')].map((el, i) => ({ n: i + 1, h: el.scrollHeight })).filter((x) => x.h > 1056));
  if (desbordan.length) console.warn('⚠️  páginas que desbordan:', JSON.stringify(desbordan));
  await page.pdf({ path: PDF, width: '816px', height: '1056px', printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  const n = await page.evaluate(() => document.querySelectorAll('.page').length);
  await browser.close();
  console.log(`✅ ${path.relative(repo, PDF)} (${n} páginas)`);
}

fs.mkdirSync(OUT, { recursive: true });
if (!process.argv.includes('--sin-medios')) assets();
fs.writeFileSync(path.join(OUT, 'index.html'), guia(), 'utf8');
console.log(`✅ ${path.relative(repo, path.join(OUT, 'index.html'))}`);
await pdf();
