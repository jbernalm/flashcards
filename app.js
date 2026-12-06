// Flashcards: pantallas, sesión de estudio, estadísticas y ajustes.
'use strict';

const $ = (id) => document.getElementById(id);
const ADELANTO = 20 * 60 * 1000; // se pueden adelantar tarjetas en aprendizaje hasta 20 min
const PRINCIPALES = ['inicio', 'stats', 'ajustes', 'ayuda'];

const AJUSTES_INICIALES = {
  url: '', clave: '', syncAlAbrir: true,
  nuevasDia: 20, maxRepasos: 200, orden: 'hoja', intervalos: true,
  tema: 'auto', ultimaSync: 0, letraRespuesta: 22
};

const S = {
  ajustes: cargarAjustes(),
  tarjetas: new Map(),
  progreso: new Map(),
  registro: [],
  pantalla: 'inicio',
  mazo: '',
  plegados: new Set(leerJSON('flashcards.plegados', [])),
  sesion: null,
  imgURLs: new Map(),
  sincronizando: false,
  errorSync: ''
};

// ═════════ Utilidades ═════════
function leerJSON(clave, defecto) {
  try { const v = JSON.parse(localStorage.getItem(clave)); return v ?? defecto; } catch (e) { return defecto; }
}
function cargarAjustes() { return { ...AJUSTES_INICIALES, ...leerJSON('flashcards.ajustes', {}) }; }
function guardarAjustes() { localStorage.setItem('flashcards.ajustes', JSON.stringify(S.ajustes)); }
function guardarPlegados() { localStorage.setItem('flashcards.plegados', JSON.stringify([...S.plegados])); }

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function formato(texto) {
  return esc(texto).replace(/\*\*(.+?)\*\*/gs, '<b>$1</b>');
}
function num(n) { return n.toLocaleString('es-ES'); }
function fecha(t) {
  const d = new Date(t), p = (x) => String(x).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}
function haceCuanto(t) {
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return 'ahora mismo';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  return `el ${fecha(t)}`;
}
function plural(n, uno, varios) { return `${num(n)} ${n === 1 ? uno : varios}`; }

let temporizadorAviso;
function aviso(texto, ms = 3500) {
  const a = $('aviso');
  a.textContent = texto;
  a.classList.add('visible');
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => a.classList.remove('visible'), ms);
}

function confirmar(texto, si = 'Aceptar', peligro = false) {
  return new Promise((resolver) => {
    $('dialogo-texto').textContent = texto;
    const bSi = $('dialogo-si'), bNo = $('dialogo-no');
    bSi.textContent = si;
    bSi.classList.toggle('peligro', peligro);
    bSi.style.background = peligro ? 'var(--peligro)' : '';
    bSi.style.color = peligro ? '#fff' : '';
    $('dialogo').hidden = false;
    const cerrar = (v) => {
      $('dialogo').hidden = true;
      bSi.onclick = bNo.onclick = null;
      resolver(v);
    };
    bSi.onclick = () => cerrar(true);
    bNo.onclick = () => cerrar(false);
  });
}

function aplicarTema() {
  const t = S.ajustes.tema;
  document.documentElement.dataset.tema = t;
  const oscuro = t === 'oscuro' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]').content = oscuro ? '#141619' : '#f4f1ea';
}

// ═════════ Datos en memoria ═════════
async function cargar() {
  const [tarjetas, progreso, registro] = await Promise.all([
    DB.todos('tarjetas'), DB.todos('progreso'), DB.todos('registro')
  ]);
  tarjetas.sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
  S.tarjetas = new Map(tarjetas.map((t) => [t.id, t]));
  S.progreso = new Map(progreso.map((p) => [p.id, p]));
  S.registro = registro;
  S.imgURLs.forEach((u) => URL.revokeObjectURL(u));
  S.imgURLs.clear();
}

function enMazo(t, ruta) {
  return !ruta || t.mazo === ruta || t.mazo.startsWith(ruta + '::');
}

function arbolMazos() {
  const raiz = { nombre: '', ruta: '', hijos: new Map() };
  for (const t of S.tarjetas.values()) {
    let nodo = raiz, ruta = '';
    for (const parte of t.mazo.split('::')) {
      ruta = ruta ? `${ruta}::${parte}` : parte;
      if (!nodo.hijos.has(parte)) nodo.hijos.set(parte, { nombre: parte, ruta, hijos: new Map() });
      nodo = nodo.hijos.get(parte);
    }
  }
  return raiz;
}

function hechasHoy(ruta, estadoAntes) {
  const hoy = SRS.inicioDia();
  let n = 0;
  for (let i = S.registro.length - 1; i >= 0; i--) {
    const r = S.registro[i];
    if (r.t < hoy) break;
    if (r.antes !== estadoAntes) continue;
    const t = S.tarjetas.get(r.id);
    if (t && enMazo(t, ruta)) n++;
  }
  return n;
}

// Tarjetas pendientes de un mazo (incluye submazos).
function pendientes(ruta, ahora = Date.now()) {
  const finHoy = SRS.dentroDeDias(1, ahora);
  const nuevas = [], aprend = [], repasos = [];
  let aprendLuego = 0, total = 0, maduras = 0, sinVer = 0, proxima = Infinity;
  for (const t of S.tarjetas.values()) {
    if (!enMazo(t, ruta)) continue;
    total++;
    const p = S.progreso.get(t.id);
    if (!p || p.estado === 'nueva') { nuevas.push(t); sinVer++; continue; }
    if (p.estado === 'repaso') {
      if (p.intervalo >= 21) maduras++;
      if (p.vence <= ahora) repasos.push(t);
    } else if (p.vence <= ahora + ADELANTO) aprend.push(t);
    else if (p.vence < finHoy) { aprendLuego++; proxima = Math.min(proxima, p.vence); }
  }
  if (S.ajustes.orden === 'azar') nuevas.sort((a, b) => Datos.hash(a.id).localeCompare(Datos.hash(b.id)));
  const limNuevas = Math.max(0, S.ajustes.nuevasDia - hechasHoy(ruta, 'nueva'));
  const limRepasos = Math.max(0, S.ajustes.maxRepasos - hechasHoy(ruta, 'repaso'));
  repasos.sort((a, b) => S.progreso.get(a.id).vence - S.progreso.get(b.id).vence);
  aprend.sort((a, b) => S.progreso.get(a.id).vence - S.progreso.get(b.id).vence);
  return {
    nuevas: nuevas.slice(0, limNuevas), aprend, repasos: repasos.slice(0, limRepasos),
    aprendLuego, proxima, total, maduras, sinVer
  };
}

function htmlCuentas(e) {
  const c = (n, cls) => `<span class="cuenta ${cls}${n ? '' : ' cero'}">${num(n)}</span>`;
  return `<span class="cuentas">${c(e.nuevas.length, 'nuevas')}${c(e.aprend.length, 'aprend')}${c(e.repasos.length, 'repaso')}</span>`;
}

// ═════════ Navegación ═════════
function navegar(p, datos = {}, reemplazar = false) {
  const estado = { p, ...datos };
  if (reemplazar) history.replaceState(estado, ''); else history.pushState(estado, '');
  aplicarEstado(estado);
}

function irPestana(p) {
  const actual = history.state?.p || 'inicio';
  if (p === actual) { pintar(); return; }
  if (p === 'inicio') { history.back(); return; }
  navegar(p, {}, actual !== 'inicio');
}

function aplicarEstado(estado) {
  const p = estado?.p || 'inicio';
  if (p !== 'estudio') S.sesion = null;
  if (p === 'estudio' && !S.sesion) { navegar('inicio', {}, true); return; }
  if (p === 'mazo') S.mazo = estado.ruta || '';
  S.pantalla = p;
  document.querySelectorAll('.pantalla').forEach((s) => { s.hidden = s.id !== `p-${p}`; });
  const principal = PRINCIPALES.includes(p);
  $('pestanas').hidden = !principal;
  document.querySelectorAll('#pestanas button').forEach((b) => b.classList.toggle('activa', b.dataset.ir === p));
  window.scrollTo(0, 0);
  pintar();
}

function pintar() {
  switch (S.pantalla) {
    case 'inicio': return pintarInicio();
    case 'mazo': return pintarMazo();
    case 'estudio': return siguienteTarjeta();
    case 'stats': return pintarStats();
    case 'ajustes': return pintarAjustes();
  }
}

// ═════════ Inicio ═════════
function pintarEstadoSync() {
  const e = $('estado-sync');
  e.classList.toggle('error', !!S.errorSync && !S.sincronizando);
  if (S.sincronizando) return;
  if (S.errorSync) e.textContent = `No se pudo sincronizar: ${S.errorSync}`;
  else if (S.ajustes.ultimaSync) e.textContent = `Sincronizado ${haceCuanto(S.ajustes.ultimaSync)}`;
  else if (S.ajustes.url) e.textContent = 'Aún no se ha sincronizado';
  else e.textContent = '';
}

function pintarInicio() {
  pintarEstadoSync();
  const lista = $('lista-mazos'), resumen = $('resumen');
  if (!S.tarjetas.size) {
    resumen.innerHTML = '';
    lista.className = '';
    lista.innerHTML = `
      <div class="vacio-inicio">
        <svg viewBox="0 0 24 24"><rect x="4" y="7" width="13" height="13" rx="2"/><path d="M8 4h10a2 2 0 0 1 2 2v10"/></svg>
        <p>Aún no tienes tarjetas.</p>
        <p>Conecta tu hoja de Google o importa un CSV desde Ajustes.</p>
        <button class="boton principal" data-accion="ajustes">Ir a Ajustes</button>
        <button class="boton" data-accion="ejemplo">Probar con tarjetas de ejemplo</button>
      </div>`;
    return;
  }
  lista.className = 'lista-mazos';
  const e = pendientes('');
  const total = e.nuevas.length + e.aprend.length + e.repasos.length;
  resumen.className = 'resumen';
  resumen.innerHTML = `
    <div class="cifras">
      <div class="cifra nuevas"><b>${num(e.nuevas.length)}</b><span>nuevas</span></div>
      <div class="cifra aprend"><b>${num(e.aprend.length)}</b><span>aprendiendo</span></div>
      <div class="cifra repaso"><b>${num(e.repasos.length)}</b><span>repasos</span></div>
    </div>
    ${total
      ? '<button class="boton principal grande" data-accion="estudiar-todo">Estudiar todo</button>'
      : `<p class="terminado">¡Al día! ${e.aprendLuego ? `Quedan ${plural(e.aprendLuego, 'tarjeta', 'tarjetas')} en aprendizaje para más tarde.` : 'No tienes nada pendiente hoy.'}</p>`}`;
  lista.innerHTML = filasMazos(arbolMazos(), 0);
}

function filasMazos(nodo, nivel) {
  let html = '';
  for (const hijo of nodo.hijos.values()) {
    const tieneHijos = hijo.hijos.size > 0;
    const abierto = !S.plegados.has(hijo.ruta);
    html += `
      <div class="mazo-fila${nivel ? ' sub' : ''}" data-ruta="${esc(hijo.ruta)}" style="padding-left:${6 + nivel * 18}px">
        <button class="plegar${tieneHijos ? (abierto ? ' abierto' : '') : ' vacio'}" data-plegar="${esc(hijo.ruta)}" aria-label="Mostrar u ocultar submazos">
          <svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>
        </button>
        <span class="nombre">${esc(hijo.nombre)}</span>
        ${htmlCuentas(pendientes(hijo.ruta))}
      </div>`;
    if (tieneHijos && abierto) html += filasMazos(hijo, nivel + 1);
  }
  return html;
}

// ═════════ Mazo ═════════
function nodoDe(ruta) {
  let nodo = arbolMazos();
  for (const parte of ruta.split('::')) {
    nodo = nodo.hijos.get(parte);
    if (!nodo) return null;
  }
  return nodo;
}

function pintarMazo() {
  const nodo = nodoDe(S.mazo);
  if (!nodo) { history.back(); return; }
  const partes = S.mazo.split('::');
  $('mazo-titulo').textContent = partes[partes.length - 1];
  const e = pendientes(S.mazo);
  const total = e.nuevas.length + e.aprend.length + e.repasos.length;
  let html = partes.length > 1 ? `<p class="mazo-ruta">${esc(partes.slice(0, -1).join(' › '))}</p>` : '';
  html += `
    <div class="resumen">
      <div class="cifras">
        <div class="cifra nuevas"><b>${num(e.nuevas.length)}</b><span>nuevas</span></div>
        <div class="cifra aprend"><b>${num(e.aprend.length)}</b><span>aprendiendo</span></div>
        <div class="cifra repaso"><b>${num(e.repasos.length)}</b><span>repasos</span></div>
      </div>
      <div class="mazo-acciones">
        ${total
          ? '<button class="boton principal grande" data-accion="estudiar">Estudiar</button>'
          : `<p class="terminado">¡Al día con este mazo! ${e.aprendLuego ? `Quedan ${plural(e.aprendLuego, 'tarjeta', 'tarjetas')} en aprendizaje; vuelve ${textoProxima(e.proxima)}.` : ''}</p>`}
        <button class="boton" data-accion="repasar-todo">Repasar todo (sin programar)</button>
      </div>
    </div>
    <div class="mazo-info">
      <p>${plural(e.total, 'tarjeta', 'tarjetas')} · ${num(e.sinVer)} sin ver · ${num(e.maduras)} dominadas</p>
    </div>`;
  if (nodo.hijos.size) html += `<h2>Submazos</h2><div class="lista-mazos">${filasMazos(nodo, 0)}</div>`;
  $('mazo-contenido').innerHTML = html;
}

function textoProxima(t) {
  const min = Math.max(1, Math.round((t - Date.now()) / 60000));
  if (min < 60) return `en ${min} min`;
  const d = new Date(t);
  return `a las ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ═════════ Estudio ═════════
function barajar(lista) {
  const a = [...lista];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function empezar(ruta, libre = false) {
  const ids = [...S.tarjetas.values()].filter((t) => enMazo(t, ruta)).map((t) => t.id);
  S.sesion = {
    ruta, libre, actual: null, tipo: '', volteada: false, ocupado: false,
    historial: [], hechas: 0, inicio: Date.now(), ultimoId: null, mostradaEn: 0,
    cola: libre ? barajar(ids) : null, totalLibre: ids.length
  };
  navegar('estudio', { ruta });
}

function elegir() {
  const s = S.sesion, ahora = Date.now();
  const e = pendientes(s.ruta, ahora);
  s.estado = e;
  const distinto = (lista) => lista.find((t) => t.id !== s.ultimoId) || lista[0];
  const aprendYa = e.aprend.filter((t) => S.progreso.get(t.id).vence <= ahora);
  if (aprendYa.length && (aprendYa[0].id !== s.ultimoId || (!e.nuevas.length && !e.repasos.length))) {
    return [aprendYa[0], 'aprend'];
  }
  const nN = e.nuevas.length, nR = e.repasos.length;
  if (nN || nR) {
    const tocaNueva = nR === 0 || (nN > 0 && Math.random() < nN / (nN + nR));
    return tocaNueva ? [distinto(e.nuevas), 'nuevas'] : [distinto(e.repasos), 'repaso'];
  }
  if (e.aprend.length) return [distinto(e.aprend), 'aprend'];
  return [null, ''];
}

function pintarContadores() {
  const s = S.sesion;
  if (s.libre) {
    $('est-contadores').innerHTML = `<span>${num(s.cola.length)} de ${num(s.totalLibre)}</span>`;
    return;
  }
  const e = s.estado;
  const c = (n, cls) => `<span class="cuenta ${cls}${s.tipo === cls ? ' actual' : ''}">${num(n)}</span>`;
  $('est-contadores').innerHTML = c(e.nuevas.length, 'nuevas') + c(e.aprend.length, 'aprend') + c(e.repasos.length, 'repaso');
}

function siguienteTarjeta() {
  const s = S.sesion;
  if (!s) return;
  let t = null, tipo = '';
  if (s.libre) t = s.cola.length ? S.tarjetas.get(s.cola[0]) : null;
  else [t, tipo] = elegir();
  s.actual = t;
  s.tipo = tipo;
  $('btn-deshacer').disabled = !s.historial.length;
  pintarContadores();
  if (!t) return pintarFin();
  mostrarTarjeta(t);
}

function htmlCara(texto, img) {
  let h = '';
  if (texto) h += `<div class="txt">${formato(texto)}</div>`;
  if (img) {
    h += `<span class="img-caja"><img class="img-tarjeta" data-img="${esc(img)}" alt="">`
      + '<button class="lupa" aria-label="Ampliar imagen"><svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5M10.5 8v5M8 10.5h5"/></svg></button></span>';
  }
  return h;
}

function mostrarTarjeta(t) {
  const s = S.sesion;
  $('est-fin').hidden = true;
  const tarjeta = $('tarjeta');
  tarjeta.hidden = false;
  tarjeta.classList.add('sin-animacion');
  tarjeta.classList.remove('volteada');
  const largo = (texto) => (texto || '').length > 160 || (texto || '').split('\n').length > 4;
  $('cara-frente').innerHTML = `<div class="centrado${largo(t.pregunta) ? ' largo' : ''}">${htmlCara(t.pregunta, t.imgP)}</div>`;
  $('cara-dorso').innerHTML = `<div class="centrado"><div class="pregunta-peq">${htmlCara(t.pregunta, t.imgP)}</div>`
    + `<div class="resp${largo(t.respuesta) ? ' largo' : ''}">${htmlCara(t.respuesta, t.imgR) || '<div class="txt">—</div>'}</div></div>`;
  $('cara-frente').scrollTop = 0;
  $('cara-dorso').scrollTop = 0;
  void tarjeta.offsetWidth;
  tarjeta.classList.remove('sin-animacion');
  cargarImagenes(tarjeta);
  const partes = t.mazo.split('::');
  $('est-mazo').textContent = partes.join(' › ');
  s.volteada = false;
  s.mostradaEn = Date.now();
  $('btn-girar').hidden = false;
  $('notas').hidden = true;
  $('notas-libre').hidden = true;
  mostrarBotonesLetra(false);
  if (!s.libre) {
    const p = S.progreso.get(t.id) || SRS.nuevo(t.id);
    document.querySelectorAll('#notas .nota').forEach((b) => {
      b.querySelector('.iv').textContent = S.ajustes.intervalos ? SRS.textoIntervalo(p, +b.dataset.nota) : '';
    });
  }
}

const TAMANOS_LETRA = [14, 16, 18, 20, 22, 24, 26, 28];

function aplicarLetra() {
  const t = S.ajustes.letraRespuesta;
  document.documentElement.style.setProperty('--letra-resp', `${t}px`);
  $('btn-letra-menos').disabled = t <= TAMANOS_LETRA[0];
  $('btn-letra-mas').disabled = t >= TAMANOS_LETRA[TAMANOS_LETRA.length - 1];
}

function cambiarLetra(paso) {
  const actual = S.ajustes.letraRespuesta;
  let i = TAMANOS_LETRA.findIndex((x) => x >= actual);
  if (i < 0) i = TAMANOS_LETRA.length - 1;
  i = Math.max(0, Math.min(TAMANOS_LETRA.length - 1, i + paso));
  S.ajustes.letraRespuesta = TAMANOS_LETRA[i];
  guardarAjustes();
  aplicarLetra();
}

function mostrarBotonesLetra(visible) {
  $('btn-letra-menos').hidden = !visible;
  $('btn-letra-mas').hidden = !visible;
}

function girar() {
  const s = S.sesion;
  if (!s || !s.actual) return;
  s.volteada = !s.volteada;
  $('tarjeta').classList.toggle('volteada', s.volteada);
  if (s.volteada) {
    $('btn-girar').hidden = true;
    $(s.libre ? 'notas-libre' : 'notas').hidden = false;
    mostrarBotonesLetra(true);
  }
}

async function responder(nota) {
  const s = S.sesion;
  if (!s || !s.actual || s.ocupado || $('btn-girar').hidden === false) return;
  s.ocupado = true;
  try {
    const t = s.actual, ahora = Date.now();
    const antes = S.progreso.get(t.id) || null;
    const base = antes || SRS.nuevo(t.id);
    const nuevo = SRS.responder(base, nota, ahora);
    await DB.poner('progreso', nuevo);
    S.progreso.set(t.id, nuevo);
    const reg = { t: ahora, id: t.id, nota, antes: base.estado, iv: nuevo.intervalo, ms: Math.min(ahora - s.mostradaEn, 600000) };
    const [k] = await DB.poner('registro', reg);
    reg.k = k;
    S.registro.push(reg);
    s.historial.push({ id: t.id, antes, k });
    s.hechas++;
    s.ultimoId = t.id;
    siguienteTarjeta();
  } catch (e) {
    aviso('No se pudo guardar la respuesta: ' + e.message);
  } finally {
    s.ocupado = false;
  }
}

function responderLibre(sabia) {
  const s = S.sesion;
  if (!s || !s.actual || $('btn-girar').hidden === false) return;
  s.historial.push({ cola: [...s.cola] });
  const id = s.cola.shift();
  if (!sabia) s.cola.splice(Math.min(s.cola.length, 4), 0, id);
  s.hechas++;
  siguienteTarjeta();
}

async function deshacer() {
  const s = S.sesion;
  if (!s || !s.historial.length || s.ocupado) return;
  s.ocupado = true;
  try {
    const h = s.historial.pop();
    s.hechas = Math.max(0, s.hechas - 1);
    if (s.libre) {
      s.cola = h.cola;
    } else {
      if (h.antes) { await DB.poner('progreso', h.antes); S.progreso.set(h.id, h.antes); }
      else { await DB.borrar('progreso', h.id); S.progreso.delete(h.id); }
      await DB.borrar('registro', h.k);
      S.registro = S.registro.filter((r) => r.k !== h.k);
      s.ultimoId = null;
      const t = S.tarjetas.get(h.id);
      s.estado = pendientes(s.ruta);
      s.actual = t;
      const p = S.progreso.get(h.id);
      s.tipo = !p || p.estado === 'nueva' ? 'nuevas' : p.estado === 'repaso' ? 'repaso' : 'aprend';
      $('btn-deshacer').disabled = !s.historial.length;
      pintarContadores();
      mostrarTarjeta(t);
      return;
    }
    siguienteTarjeta();
  } finally {
    s.ocupado = false;
  }
}

function pintarFin() {
  const s = S.sesion;
  $('tarjeta').hidden = true;
  $('btn-girar').hidden = true;
  $('notas').hidden = true;
  $('notas-libre').hidden = true;
  $('est-mazo').textContent = '';
  mostrarBotonesLetra(false);
  const minutos = Math.max(1, Math.round((Date.now() - s.inicio) / 60000));
  let texto;
  if (s.libre) texto = s.totalLibre ? 'Has repasado todo el mazo.' : 'Este mazo no tiene tarjetas.';
  else if (s.estado.aprendLuego) texto = `Quedan ${plural(s.estado.aprendLuego, 'tarjeta', 'tarjetas')} en aprendizaje. Vuelve ${textoProxima(s.estado.proxima)}.`;
  else texto = 'No queda nada pendiente en este mazo por hoy.';
  const fin = $('est-fin');
  fin.hidden = false;
  fin.innerHTML = `
    <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16.5 9"/></svg>
    <h2>${s.hechas ? '¡Bien hecho!' : '¡Al día!'}</h2>
    ${s.hechas ? `<p>${plural(s.hechas, 'respuesta', 'respuestas')} en ${plural(minutos, 'minuto', 'minutos')}.</p>` : ''}
    <p>${texto}</p>
    <button class="boton principal" data-accion="salir-estudio">Volver</button>`;
}

// ═════════ Imágenes ═════════
async function urlImagen(nombre) {
  if (Datos.esURL(nombre)) return nombre;
  if (S.imgURLs.has(nombre)) return S.imgURLs.get(nombre);
  const img = await DB.obtener('imagenes', nombre);
  if (!img) return null;
  const u = URL.createObjectURL(img.blob);
  S.imgURLs.set(nombre, u);
  return u;
}

function cargarImagenes(contenedor) {
  contenedor.querySelectorAll('img[data-img]').forEach(async (el) => {
    const nombre = el.dataset.img;
    const falta = (msg) => {
      const span = document.createElement('span');
      span.className = 'img-falta';
      span.textContent = msg;
      (el.closest('.img-caja') || el).replaceWith(span);
    };
    const u = await urlImagen(nombre);
    if (!u) return falta(`Falta la imagen «${nombre}». Sincroniza para descargarla.`);
    el.onerror = () => falta(`No se puede cargar «${nombre}»${navigator.onLine ? '' : ' sin conexión'}.`);
    el.src = u;
  });
}

function abrirVisor(src) {
  const v = $('visor');
  v.querySelector('img').src = src;
  v.classList.remove('ampliado');
  v.hidden = false;
  history.pushState({ ...history.state, visor: true }, '');
}

// ═════════ Estadísticas ═════════
function pintarStats() {
  const sel = $('stats-mazo');
  const actual = sel.value;
  const opciones = ['<option value="">Todos los mazos</option>'];
  const recorrer = (nodo, nivel) => {
    for (const h of nodo.hijos.values()) {
      opciones.push(`<option value="${esc(h.ruta)}">${' '.repeat(nivel)}${esc(h.nombre)}</option>`);
      recorrer(h, nivel + 1);
    }
  };
  recorrer(arbolMazos(), 0);
  sel.innerHTML = opciones.join('');
  sel.value = [...sel.options].some((o) => o.value === actual) ? actual : '';
  const ruta = sel.value;

  const ids = new Set([...S.tarjetas.values()].filter((t) => enMazo(t, ruta)).map((t) => t.id));
  const reg = S.registro.filter((r) => ids.has(r.id));
  const ahora = Date.now(), hoy = SRS.inicioDia(ahora);

  // Hoy
  const deHoy = reg.filter((r) => r.t >= hoy);
  const aciertosHoy = deHoy.length ? Math.round(100 * deHoy.filter((r) => r.nota > 1).length / deHoy.length) : null;
  const minutosHoy = Math.round(deHoy.reduce((a, r) => a + (r.ms || 0), 0) / 60000);

  // Racha de días seguidos estudiando
  const dias = new Set(S.registro.map((r) => SRS.claveDia(r.t)));
  let racha = 0;
  let cursor = dias.has(SRS.claveDia(ahora)) ? ahora : ahora - 86400000;
  while (dias.has(SRS.claveDia(cursor))) { racha++; cursor = SRS.inicioDia(cursor) - 3600000; }

  // Acierto en repasos (30 días)
  const hace30 = SRS.dentroDeDias(-29, ahora);
  const rep30 = reg.filter((r) => r.t >= hace30 && r.antes === 'repaso');
  const acierto30 = rep30.length ? Math.round(100 * rep30.filter((r) => r.nota > 1).length / rep30.length) : null;

  // Estado de las tarjetas
  let nuevas = 0, aprend = 0, jovenes = 0, maduras = 0;
  const previsión = Array(7).fill(0);
  const dificiles = [];
  for (const id of ids) {
    const p = S.progreso.get(id);
    if (!p || p.estado === 'nueva') { nuevas++; continue; }
    if (p.estado === 'repaso') {
      if (p.intervalo >= 21) maduras++; else jovenes++;
      const d = Math.max(0, Math.floor((p.vence - hoy) / 86400000 + 0.01));
      if (d < 7) previsión[d]++;
    } else { aprend++; previsión[0]++; }
    if (p.fallos) dificiles.push([p.fallos, S.tarjetas.get(id)]);
  }
  dificiles.sort((a, b) => b[0] - a[0]);

  // Actividad de los últimos 14 días
  const actividad = [];
  for (let i = 13; i >= 0; i--) {
    const ini = SRS.dentroDeDias(-i, ahora), fin = SRS.dentroDeDias(-i + 1, ahora);
    actividad.push([new Date(ini), reg.filter((r) => r.t >= ini && r.t < fin).length]);
  }

  const total = ids.size;
  const barras = (datos, etiqueta, finas) => {
    const max = Math.max(1, ...datos.map((d) => d[1]));
    return `<div class="barras${finas ? ' finas' : ''}">${datos.map(([e, n]) => `
      <div class="col">${finas ? '' : `<span class="n">${n}</span>`}
        <div class="b${n ? '' : ' cero'}" style="height:${Math.round(100 * n / max)}%" title="${n}"></div>
        <span class="e">${etiqueta(e)}</span></div>`).join('')}</div>`;
  };
  const DIAS = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
  const pct = (n) => (total ? (100 * n / total).toFixed(2) : 0);

  $('stats-contenido').innerHTML = `
    <div class="tarjetas-stats">
      <div class="stat"><b>${num(deHoy.length)}</b><span>respuestas hoy${minutosHoy ? ` · ${minutosHoy} min` : ''}</span></div>
      <div class="stat"><b>${aciertosHoy === null ? '—' : aciertosHoy + ' %'}</b><span>aciertos hoy</span></div>
      <div class="stat"><b>${num(racha)}</b><span>${racha === 1 ? 'día seguido' : 'días seguidos'}</span></div>
      <div class="stat"><b>${acierto30 === null ? '—' : acierto30 + ' %'}</b><span>aciertos en repasos (30 días)</span></div>
    </div>
    <div class="panel">
      <h3>Previsión: repasos los próximos 7 días</h3>
      ${barras(previsión.map((n, i) => [i, n]), (i) => (i === 0 ? 'Hoy' : DIAS[new Date(SRS.dentroDeDias(i, ahora)).getDay()]))}
    </div>
    <div class="panel">
      <h3>${plural(total, 'tarjeta', 'tarjetas')}</h3>
      <div class="reparto">
        <i style="width:${pct(nuevas)}%;background:var(--c-nuevas)"></i>
        <i style="width:${pct(aprend)}%;background:var(--c-aprend)"></i>
        <i style="width:${pct(jovenes)}%;background:#7fbf8a"></i>
        <i style="width:${pct(maduras)}%;background:var(--c-repaso)"></i>
      </div>
      <div class="leyenda">
        <span style="--c:var(--c-nuevas)">Sin ver: ${num(nuevas)}</span>
        <span style="--c:var(--c-aprend)">Aprendiendo: ${num(aprend)}</span>
        <span style="--c:#7fbf8a">Jóvenes: ${num(jovenes)}</span>
        <span style="--c:var(--c-repaso)">Dominadas: ${num(maduras)}</span>
      </div>
      <p class="ayuda-campo">Jóvenes: intervalo de menos de 21 días. Dominadas: 21 días o más.</p>
    </div>
    <div class="panel">
      <h3>Actividad (14 días)</h3>
      ${barras(actividad, (d) => d.getDate(), true)}
    </div>
    <div class="panel">
      <h3>Las que más fallas</h3>
      ${dificiles.length ? `<ul class="dificiles">${dificiles.slice(0, 8).map(([f, t]) => `
        <li><span class="q">${esc(t.pregunta || t.imgP)}</span><span class="f">${f}×</span></li>`).join('')}</ul>`
        : '<p class="nada">Todavía no has fallado ninguna tarjeta en repaso.</p>'}
    </div>`;
}

// ═════════ Ajustes ═════════
function pintarAjustes() {
  const a = S.ajustes;
  $('aj-url').value = a.url;
  $('aj-clave').value = a.clave;
  $('aj-sync-abrir').checked = a.syncAlAbrir;
  $('aj-nuevas').value = a.nuevasDia;
  $('aj-repasos').value = a.maxRepasos;
  $('aj-orden').value = a.orden;
  $('aj-intervalos').checked = a.intervalos;
  document.querySelectorAll('#aj-tema button').forEach((b) => b.classList.toggle('activo', b.dataset.tema === a.tema));
  pintarUltimaSync();
  if ('caches' in window) {
    caches.keys().then((k) => {
      const v = k.find((n) => n.startsWith('flashcards-'));
      $('aj-version').textContent = `Flashcards ${v ? v.replace('flashcards-', '') : ''}`;
    }).catch(() => {});
  }
}

function pintarUltimaSync() {
  $('aj-ultima').textContent = S.sincronizando ? 'Sincronizando…'
    : S.errorSync ? `Error: ${S.errorSync}`
      : S.ajustes.ultimaSync ? `Última sincronización: ${fecha(S.ajustes.ultimaSync)} a las ${new Date(S.ajustes.ultimaSync).toTimeString().slice(0, 5)}`
        : '';
}

// ═════════ Sincronización ═════════
async function sincronizar(silencioso = false) {
  if (S.sincronizando) return;
  if (!S.ajustes.url) {
    if (!silencioso) {
      aviso('Pega primero la dirección del script.');
      if (S.pantalla !== 'ajustes') irPestana('ajustes');
      $('aj-url').focus();
    }
    return;
  }
  S.sincronizando = true;
  $('btn-sync').classList.add('girando');
  $('aj-sync').disabled = true;
  const estado = (txt) => { $('estado-sync').textContent = txt; $('aj-ultima').textContent = txt; };
  estado('Sincronizando…');
  try {
    const r = await Datos.sincronizar(S.ajustes, estado);
    S.errorSync = '';
    S.ajustes.ultimaSync = Date.now();
    guardarAjustes();
    await cargar();
    const cambios = r.anadidas + r.cambiadas + r.eliminadas;
    const partes = [];
    if (cambios) {
      const det = [];
      if (r.anadidas) det.push(plural(r.anadidas, 'nueva', 'nuevas'));
      if (r.cambiadas) det.push(plural(r.cambiadas, 'cambiada', 'cambiadas'));
      if (r.eliminadas) det.push(plural(r.eliminadas, 'borrada', 'borradas'));
      partes.push(`${plural(r.total, 'tarjeta', 'tarjetas')}: ${det.join(', ')}.`);
    } else partes.push(`Todo al día (${plural(r.total, 'tarjeta', 'tarjetas')}).`);
    if (r.descargadas) partes.push(`${plural(r.descargadas, 'imagen descargada', 'imágenes descargadas')}.`);
    if (r.faltan.length) partes.push(`No encuentro en Drive: ${r.faltan.slice(0, 5).join(', ')}${r.faltan.length > 5 ? '…' : ''}`);
    r.avisos.forEach((a) => partes.push(a));
    if (!silencioso || cambios || r.descargadas || r.faltan.length || r.avisos.length) {
      aviso(partes.join('\n'), r.faltan.length || r.avisos.length ? 7000 : 3500);
    }
  } catch (e) {
    S.errorSync = e.message;
    if (!silencioso) aviso(e.message, 6000);
  } finally {
    S.sincronizando = false;
    $('btn-sync').classList.remove('girando');
    $('aj-sync').disabled = false;
    pintarEstadoSync();
    pintarUltimaSync();
    if (S.pantalla !== 'estudio' && S.pantalla !== 'ajustes') pintar();
  }
}

// ═════════ Tarjetas de ejemplo ═════════
async function cargarEjemplo() {
  const filas = [
    ['Ejemplo::Historia', '¿En qué año fue la batalla de Lepanto?', '1571'],
    ['Ejemplo::Historia', '¿Qué tratado puso fin a la Guerra de Sucesión española?', 'El **Tratado de Utrecht** (1713), completado con el de Rastatt (1714)'],
    ['Ejemplo::Historia', '¿Qué rey trasladó la corte a Madrid?', 'Felipe II, en 1561'],
    ['Ejemplo::Geografía', '¿Cuál es el río más largo que discurre íntegramente por España?', 'El Ebro\n(unos 930 km)'],
    ['Ejemplo::Geografía', 'Capital de Australia', 'Canberra'],
    ['Ejemplo::Geografía', '¿Cuál es el pico más alto de la península ibérica?', 'El Mulhacén (3479 m), en Sierra Nevada']
  ].map(([mazo, pregunta, respuesta]) => ({ mazo, pregunta, respuesta }));
  const tarjetas = Datos.aTarjetas(filas, 'ejemplo');
  tarjetas.forEach((t) => { t.origen = 'ejemplo'; t.id = t.id.replace(/^c/, 'e'); });
  await DB.poner('tarjetas', tarjetas);
  await cargar();
  pintar();
  aviso('Tarjetas de ejemplo cargadas. Se borrarán al sincronizar tu hoja.');
}

// ═════════ Eventos ═════════
function enlazar() {
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-accion],[data-plegar],[data-ruta],[data-ir],.lupa');
    if (!el) return;
    if (el.classList.contains('lupa')) {
      ev.stopPropagation();
      const img = el.parentElement.querySelector('img');
      if (img && img.src) abrirVisor(img.src);
      return;
    }
    if (el.dataset.plegar !== undefined) {
      ev.stopPropagation();
      const r = el.dataset.plegar;
      if (S.plegados.has(r)) S.plegados.delete(r); else S.plegados.add(r);
      guardarPlegados();
      pintar();
      return;
    }
    if (el.dataset.ir) return irPestana(el.dataset.ir);
    if (el.dataset.ruta !== undefined) return navegar('mazo', { ruta: el.dataset.ruta });
    switch (el.dataset.accion) {
      case 'estudiar-todo': return empezar('');
      case 'estudiar': return empezar(S.mazo);
      case 'repasar-todo': return empezar(S.mazo, true);
      case 'salir-estudio': return history.back();
      case 'ajustes': return irPestana('ajustes');
      case 'ejemplo': return cargarEjemplo();
    }
  }, true);

  document.querySelectorAll('.atras').forEach((b) => b.addEventListener('click', () => history.back()));
  $('btn-sync').addEventListener('click', () => sincronizar(false));
  $('tarjeta').addEventListener('click', girar);
  $('btn-girar').addEventListener('click', girar);
  $('btn-deshacer').addEventListener('click', deshacer);
  $('btn-letra-menos').addEventListener('click', () => cambiarLetra(-1));
  $('btn-letra-mas').addEventListener('click', () => cambiarLetra(1));
  document.querySelectorAll('#notas .nota').forEach((b) => b.addEventListener('click', () => responder(+b.dataset.nota)));
  document.querySelectorAll('#notas-libre .nota').forEach((b) => b.addEventListener('click', () => responderLibre(b.dataset.libre === '1')));

  document.addEventListener('keydown', (ev) => {
    if (S.pantalla !== 'estudio' || !$('dialogo').hidden || !$('visor').hidden) return;
    if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); if ($('btn-girar').hidden === false) girar(); }
    else if (/^[1-4]$/.test(ev.key) && S.sesion && !S.sesion.libre) responder(+ev.key);
    else if (ev.key === 'z' && (ev.ctrlKey || ev.metaKey)) deshacer();
  });

  // Visor de imágenes
  const visor = $('visor');
  visor.querySelector('img').addEventListener('click', (ev) => {
    ev.stopPropagation();
    visor.classList.toggle('ampliado');
  });
  visor.querySelector('.visor-cerrar').addEventListener('click', () => history.back());
  visor.addEventListener('click', () => history.back());

  window.addEventListener('popstate', (ev) => {
    if (!visor.hidden) {
      visor.hidden = true;
      if (ev.state && ev.state.p === S.pantalla) return;
    }
    aplicarEstado(ev.state || { p: 'inicio' });
  });

  // Ajustes
  const cambiar = (id, clave, conv = (v) => v) => {
    $(id).addEventListener('change', () => {
      const el = $(id);
      S.ajustes[clave] = conv(el.type === 'checkbox' ? el.checked : el.value);
      guardarAjustes();
    });
  };
  cambiar('aj-url', 'url', (v) => v.trim());
  cambiar('aj-clave', 'clave', (v) => v.trim());
  cambiar('aj-sync-abrir', 'syncAlAbrir');
  cambiar('aj-nuevas', 'nuevasDia', (v) => Math.max(0, Math.min(999, parseInt(v, 10) || 0)));
  cambiar('aj-repasos', 'maxRepasos', (v) => Math.max(1, Math.min(9999, parseInt(v, 10) || 200)));
  cambiar('aj-orden', 'orden');
  cambiar('aj-intervalos', 'intervalos');
  document.querySelectorAll('#aj-tema button').forEach((b) => b.addEventListener('click', () => {
    S.ajustes.tema = b.dataset.tema;
    guardarAjustes();
    aplicarTema();
    pintarAjustes();
  }));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', aplicarTema);

  $('aj-sync').addEventListener('click', () => {
    S.ajustes.url = $('aj-url').value.trim();
    S.ajustes.clave = $('aj-clave').value.trim();
    guardarAjustes();
    sincronizar(false);
  });

  $('aj-csv').addEventListener('click', () => $('aj-csv-archivo').click());
  $('aj-csv-archivo').addEventListener('change', async (ev) => {
    const archivo = ev.target.files[0];
    ev.target.value = '';
    if (!archivo) return;
    try {
      const r = await Datos.importarCSV(archivo);
      await cargar();
      aviso(`Importadas ${plural(r.total, 'tarjeta', 'tarjetas')} (${num(r.anadidas)} nuevas, ${num(r.actualizadas)} actualizadas).`);
    } catch (e) { aviso(e.message, 6000); }
  });

  $('aj-exportar').addEventListener('click', async () => {
    try {
      const blob = await Datos.exportar(S.ajustes);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `flashcards-copia-${fecha(Date.now()).split('/').join('-')}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      aviso('Copia guardada en Descargas.');
    } catch (e) { aviso('No se pudo exportar: ' + e.message); }
  });
  $('aj-restaurar').addEventListener('click', () => $('aj-restaurar-archivo').click());
  $('aj-restaurar-archivo').addEventListener('change', async (ev) => {
    const archivo = ev.target.files[0];
    ev.target.value = '';
    if (!archivo) return;
    if (!await confirmar('Se sustituirán todas tus tarjetas, imágenes y progreso por los de la copia. ¿Continuar?', 'Restaurar', true)) return;
    try {
      const aj = await Datos.restaurar(archivo);
      if (aj) { S.ajustes = { ...AJUSTES_INICIALES, ...aj }; guardarAjustes(); aplicarTema(); aplicarLetra(); }
      await cargar();
      pintarAjustes();
      aviso('Copia restaurada.');
    } catch (e) { aviso(e.message, 6000); }
  });

  $('aj-borrar-progreso').addEventListener('click', async () => {
    if (!await confirmar('Se borrará el progreso de todas las tarjetas y el historial de estadísticas. Las tarjetas se quedan. No se puede deshacer.', 'Borrar progreso', true)) return;
    await DB.vaciar(['progreso', 'registro']);
    await cargar();
    aviso('Progreso borrado.');
  });
  $('aj-borrar-todo').addEventListener('click', async () => {
    if (!await confirmar('Se borrarán todas las tarjetas, imágenes, progreso y estadísticas de este móvil. Tu hoja de Google no se toca y la dirección del script se mantiene. No se puede deshacer.', 'Borrar todo', true)) return;
    await DB.vaciar(['tarjetas', 'progreso', 'imagenes', 'registro']);
    S.ajustes.ultimaSync = 0;
    guardarAjustes();
    await cargar();
    pintarAjustes();
    aviso('Datos borrados.');
  });
}

// ═════════ Actualizaciones (service worker) ═════════
function registrarSW() {
  if (!('serviceWorker' in navigator)) return;
  const habiaVersion = !!navigator.serviceWorker.controller;
  let recargando = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!habiaVersion || recargando) return;
    recargando = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js').then((reg) => reg.update()).catch(() => {});
}

// ═════════ Arranque ═════════
async function iniciar() {
  aplicarTema();
  aplicarLetra();
  enlazar();
  history.replaceState({ p: 'inicio' }, '');
  try {
    await cargar();
  } catch (e) {
    aviso('No se pudieron leer los datos guardados: ' + e.message, 8000);
  }
  aplicarEstado({ p: 'inicio' });
  registrarSW();
  if (S.ajustes.syncAlAbrir && S.ajustes.url && navigator.onLine) sincronizar(true);
  // Refresca los contadores al volver a la app.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (S.pantalla === 'inicio' || S.pantalla === 'mazo')) pintar();
  });
}

iniciar();
