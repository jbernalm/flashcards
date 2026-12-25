// Entrada y salida de datos: sincronización con la hoja de Google,
// importación de CSV, imágenes y copias de seguridad.
'use strict';

const Datos = (() => {
  // ── Utilidades ────────────────────────────────────────────────
  function hash(texto) {
    // cyrb53: hash corto y estable para generar identificadores.
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < texto.length; i++) {
      const c = texto.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  function normaliza(s) {
    return String(s).trim().toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '_');
  }

  const COLUMNAS = {
    id: 'id', mazo: 'mazo', tema: 'mazo',
    pregunta: 'pregunta', anverso: 'pregunta',
    respuesta: 'respuesta', reverso: 'respuesta',
    imagen_pregunta: 'imagen_pregunta', imagen_respuesta: 'imagen_respuesta',
    etiquetas: 'etiquetas', inversa: 'inversa'
  };

  function limpiaMazo(m) {
    return String(m || '').split('::').map((s) => s.trim()).filter(Boolean).join('::');
  }

  function esURL(s) { return /^https?:\/\//i.test(s || ''); }

  // ── CSV ───────────────────────────────────────────────────────
  function detectarSeparador(texto) {
    const primera = texto.split(/\r?\n/, 1)[0] || '';
    const cuenta = (c) => primera.split(c).length - 1;
    const opciones = [[';', cuenta(';')], [',', cuenta(',')], ['\t', cuenta('\t')]];
    opciones.sort((a, b) => b[1] - a[1]);
    return opciones[0][1] > 0 ? opciones[0][0] : ',';
  }

  function leerCSV(texto) {
    texto = texto.replace(/^﻿/, '');
    const sep = detectarSeparador(texto);
    const filas = [];
    let fila = [], campo = '', comillas = false;
    for (let i = 0; i < texto.length; i++) {
      const c = texto[i];
      if (comillas) {
        if (c === '"') {
          if (texto[i + 1] === '"') { campo += '"'; i++; } else comillas = false;
        } else campo += c;
      } else if (c === '"') comillas = true;
      else if (c === sep) { fila.push(campo); campo = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && texto[i + 1] === '\n') i++;
        fila.push(campo); filas.push(fila); fila = []; campo = '';
      } else campo += c;
    }
    if (campo !== '' || fila.length) { fila.push(campo); filas.push(fila); }
    return filas.filter((f) => f.some((x) => x.trim() !== ''));
  }

  // Convierte filas (con cabecera) en objetos con los nombres de columna estándar.
  function filasAObjetos(filas, mazoPorDefecto) {
    if (filas.length < 2) throw new Error('El archivo no tiene filas de tarjetas.');
    const col = {};
    filas[0].forEach((t, i) => {
      const c = COLUMNAS[normaliza(t)];
      if (c && !(c in col)) col[c] = i;
    });
    if (!('pregunta' in col) || !('respuesta' in col)) {
      throw new Error('Faltan las columnas «pregunta» y «respuesta» en la primera fila.');
    }
    return filas.slice(1).map((f) => {
      const v = (c) => (c in col ? String(f[col[c]] ?? '').trim() : '');
      return {
        id: v('id'), mazo: v('mazo') || mazoPorDefecto,
        pregunta: v('pregunta'), respuesta: v('respuesta'),
        imagen_pregunta: v('imagen_pregunta'), imagen_respuesta: v('imagen_respuesta'),
        etiquetas: v('etiquetas'), inversa: v('inversa')
      };
    });
  }

  // Objetos de fila → tarjetas definitivas (con id estable y tarjeta inversa).
  function aTarjetas(filas, origen) {
    const resultado = [];
    const usados = new Set();
    filas.forEach((f, orden) => {
      if (!f.pregunta && !f.imagen_pregunta) return;
      const mazo = limpiaMazo(f.mazo) || 'Sin mazo';
      let id = f.id ? `${origen === 'hoja' ? 'h' : 'c'}:${f.id}`
        : `${origen === 'hoja' ? 'h' : 'c'}#${hash(mazo + '|' + f.pregunta + '|' + f.imagen_pregunta)}`;
      while (usados.has(id)) id += '+';
      usados.add(id);
      const base = {
        id, origen, orden, mazo,
        pregunta: f.pregunta || '', respuesta: f.respuesta || '',
        imgP: f.imagen_pregunta || '', imgR: f.imagen_respuesta || '',
        etiquetas: (f.etiquetas || '').split(/[,;]/).map((s) => s.trim()).filter(Boolean)
      };
      resultado.push(base);
      if (/^(s[ií]|si|x|1|true|verdadero)$/i.test((f.inversa || '').trim())) {
        resultado.push({
          ...base, id: id + '~inv', inversaDe: id,
          pregunta: base.respuesta, respuesta: base.pregunta, imgP: base.imgR, imgR: base.imgP
        });
      }
    });
    return resultado;
  }

  // ── Imágenes ──────────────────────────────────────────────────
  function base64ABlob(b64, tipo) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: tipo || 'application/octet-stream' });
  }

  function blobABase64(blob) {
    return new Promise((resolver, rechazar) => {
      const r = new FileReader();
      r.onload = () => resolver(String(r.result).split(',')[1] || '');
      r.onerror = () => rechazar(r.error);
      r.readAsDataURL(blob);
    });
  }

  // Reduce las imágenes grandes para que ocupen menos en el móvil.
  async function reducir(blob) {
    const LADO = 1600;
    if (/gif|svg/.test(blob.type) || blob.size < 250 * 1024) return blob;
    try {
      const bmp = await createImageBitmap(blob);
      const escala = Math.min(1, LADO / Math.max(bmp.width, bmp.height));
      if (escala === 1 && blob.size < 600 * 1024) { bmp.close(); return blob; }
      const w = Math.round(bmp.width * escala), h = Math.round(bmp.height * escala);
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(bmp, 0, 0, w, h);
      bmp.close();
      const salida = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
      return salida && salida.size < blob.size ? salida : blob;
    } catch (e) {
      return blob;
    }
  }

  // ── Sincronización con la hoja de Google ─────────────────────
  function urlScript(ajustes, extra) {
    let u;
    try { u = new URL(ajustes.url.trim()); } catch (e) {
      throw new Error('La dirección del script no es válida.');
    }
    if (ajustes.clave) u.searchParams.set('clave', ajustes.clave);
    Object.entries(extra || {}).forEach(([k, v]) => u.searchParams.set(k, v));
    return u.toString();
  }

  async function pedir(url) {
    let r;
    try { r = await fetch(url, { redirect: 'follow', cache: 'no-store' }); } catch (e) {
      throw new Error('No hay conexión o la dirección del script no responde.');
    }
    if (!r.ok) throw new Error(`El script respondió con un error (${r.status}).`);
    let datos;
    try { datos = await r.json(); } catch (e) {
      throw new Error('La respuesta no es válida. ¿Publicaste el script con acceso para «Cualquier usuario»?');
    }
    if (datos.error) throw new Error(datos.error);
    return datos;
  }

  async function sincronizar(ajustes, progreso) {
    if (!ajustes.url) throw new Error('Primero pega la dirección del script en Ajustes.');
    progreso = progreso || (() => {});
    progreso('Leyendo la hoja…');
    const datos = await pedir(urlScript(ajustes));
    const nuevas = aTarjetas(datos.tarjetas || [], 'hoja');
    aplicarEdiciones(nuevas);

    const actuales = await DB.todos('tarjetas');
    const deHoja = new Map(actuales.filter((t) => t.origen === 'hoja').map((t) => [t.id, t]));
    const idsNuevos = new Set(nuevas.map((t) => t.id));
    const eliminar = [...deHoja.keys()].filter((id) => !idsNuevos.has(id));
    // Las tarjetas de ejemplo desaparecen con la primera sincronización.
    actuales.filter((t) => t.origen === 'ejemplo').forEach((t) => eliminar.push(t.id));
    let anadidas = 0, cambiadas = 0;
    nuevas.forEach((t) => {
      const a = deHoja.get(t.id);
      if (!a) anadidas++;
      else if (a.pregunta !== t.pregunta || a.respuesta !== t.respuesta || a.mazo !== t.mazo
        || a.imgP !== t.imgP || a.imgR !== t.imgR) cambiadas++;
    });
    await DB.poner('tarjetas', nuevas);
    if (eliminar.length) {
      await DB.borrar('tarjetas', eliminar);
      await DB.borrar('progreso', eliminar);
    }

    // Imágenes
    const enDrive = datos.imagenes || {};
    const todas = await DB.todos('tarjetas');
    const referenciadas = new Set();
    todas.forEach((t) => [t.imgP, t.imgR].forEach((n) => { if (n && !esURL(n)) referenciadas.add(n); }));
    const guardadas = new Map((await DB.todos('imagenes')).map((i) => [i.nombre, i.actualizado || 0]));
    const descargar = [...referenciadas].filter((n) => n in enDrive && (!guardadas.has(n) || guardadas.get(n) < enDrive[n]));
    const faltan = [...referenciadas].filter((n) => !(n in enDrive) && !guardadas.has(n));

    let descargadas = 0;
    const LOTE = 4;
    for (let i = 0; i < descargar.length; i += LOTE) {
      progreso(`Descargando imágenes ${Math.min(i + LOTE, descargar.length)}/${descargar.length}…`);
      const lote = descargar.slice(i, i + LOTE);
      const r = await pedir(urlScript(ajustes, { accion: 'imagenes', nombres: lote.join('|') }));
      const guardar = [];
      for (const img of r.imagenes || []) {
        if (img.error || !img.datos) { faltan.push(img.nombre); continue; }
        const blob = await reducir(base64ABlob(img.datos, img.tipo));
        guardar.push({ nombre: img.nombre, blob, actualizado: img.actualizado || Date.now() });
      }
      if (guardar.length) await DB.poner('imagenes', guardar);
      descargadas += guardar.length;
    }

    // Borra las imágenes que ya no usa ninguna tarjeta.
    const sobran = [...guardadas.keys()].filter((n) => !referenciadas.has(n));
    if (sobran.length) await DB.borrar('imagenes', sobran);

    return {
      total: nuevas.length, anadidas, cambiadas, eliminadas: eliminar.length,
      descargadas, faltan: [...new Set(faltan)], avisos: datos.avisos || [], libro: datos.libro || '',
      script: datos.script || 1
    };
  }

  // ── Progreso compartido entre dispositivos ───────────────────
  const CLAVE_DISP = 'flashcards.dispositivo';
  const CLAVE_EST = 'flashcards.syncProgreso';

  function idDispositivo() {
    let id = localStorage.getItem(CLAVE_DISP);
    if (!id) {
      id = 'd' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem(CLAVE_DISP, id);
    }
    return id;
  }

  function estadoProgreso() {
    let e = {};
    try { e = JSON.parse(localStorage.getItem(CLAVE_EST)) || {}; } catch (x) { /* vacío */ }
    return { subidoHasta: 0, kSubido: 0, desde: 0, reinicio: 0, ...e };
  }
  function guardarEstadoProgreso(e) { localStorage.setItem(CLAVE_EST, JSON.stringify(e)); }

  // Tras borrar datos o restaurar una copia: se vuelve a enviar y recibir todo.
  function reiniciarEstadoProgreso() {
    const e = estadoProgreso();
    guardarEstadoProgreso({ ...e, subidoHasta: 0, desde: 0 });
  }

  const modDe = (p) => Number(p.mod ?? p.ultima ?? 0);

  async function postScript(ajustes, cuerpo, keepalive = false) {
    const texto = JSON.stringify({ ...cuerpo, clave: ajustes.clave || '' });
    let r;
    try {
      r = await fetch(ajustes.url.trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: texto,
        redirect: 'follow',
        cache: 'no-store',
        keepalive: keepalive && texto.length < 60000
      });
    } catch (e) {
      throw new Error('No hay conexión o la dirección del script no responde.');
    }
    const respuesta = await r.text();
    let d;
    try { d = JSON.parse(respuesta); } catch (e) {
      if (/doPost/i.test(respuesta)) throw new Error('Para compartir el progreso hay que actualizar el script de la hoja (Codigo.gs).');
      throw new Error(`El script respondió con un error${r.ok ? '' : ` (${r.status})`}.`);
    }
    if (d.error) throw new Error(d.error);
    return d;
  }

  async function porEnviar() {
    const e = estadoProgreso();
    const prog = (await DB.todos('progreso')).filter((p) => !p.remoto && modDe(p) > e.subidoHasta).length;
    const reg = (await DB.todos('registro')).filter((r) => !r.disp && r.k > e.kSubido).length;
    return Math.max(prog, reg);
  }

  async function sincronizarProgreso(ajustes, keepalive = false) {
    const e = estadoProgreso();
    const progreso = (await DB.todos('progreso')).filter((p) => !p.remoto && modDe(p) > e.subidoHasta);
    const registroLocal = await DB.todos('registro');
    const registro = registroLocal.filter((r) => !r.disp && r.k > e.kSubido);
    const maxK = registroLocal.reduce((m, r) => Math.max(m, r.k || 0), e.kSubido);
    const d = await postScript(ajustes, {
      accion: 'progreso',
      dispositivo: idDispositivo(),
      reinicio: e.reinicio,
      desde: e.desde,
      progreso: progreso.map((p) => {
        const o = { ...p, mod: modDe(p) };
        delete o.remoto;
        return o;
      }),
      registro: registro.map(({ k, t, id, nota, antes, iv, ms }) => ({ k, t, id, nota, antes, iv, ms }))
    }, keepalive);

    let borrado = false;
    if (d.descartado || Number(d.reinicio) > e.reinicio) {
      // El progreso se borró desde otro dispositivo: aquí también.
      await DB.vaciar(['progreso', 'registro']);
      borrado = true;
    }

    // Lo que llega de la hoja sustituye a lo local solo si es más reciente.
    const locales = new Map((borrado ? [] : await DB.todos('progreso')).map((p) => [p.id, p]));
    const aplicar = [];
    for (const p of d.progreso || []) {
      const id = String(p.id);
      const l = locales.get(id);
      if (l && modDe(l) >= Number(p.mod)) continue;
      aplicar.push({
        id, estado: String(p.estado), paso: Number(p.paso) || 0, intervalo: Number(p.intervalo) || 0,
        facilidad: Number(p.facilidad) || SRS.CFG.facilidadInicial, vence: Number(p.vence) || 0,
        reps: Number(p.reps) || 0, fallos: Number(p.fallos) || 0, ultima: Number(p.ultima) || 0,
        mod: Number(p.mod) || 0, congelada: esSi(p.congelada), remoto: true
      });
    }
    if (aplicar.length) await DB.poner('progreso', aplicar);

    // Respuestas de los otros dispositivos, para estadísticas y racha.
    const yaEstan = new Set((borrado ? [] : registroLocal).filter((r) => r.disp).map((r) => `${r.disp}|${r.t}|${r.id}`));
    const ajenas = (d.registro || [])
      .map((r) => ({
        t: Number(r.t), id: String(r.id), nota: Number(r.nota), antes: String(r.antes),
        iv: Number(r.iv) || 0, ms: Number(r.ms) || 0, disp: String(r.disp)
      }))
      .filter((r) => !yaEstan.has(`${r.disp}|${r.t}|${r.id}`));
    if (ajenas.length) await DB.poner('registro', ajenas);

    guardarEstadoProgreso({
      subidoHasta: borrado ? Date.now() : progreso.reduce((m, p) => Math.max(m, modDe(p)), e.subidoHasta),
      kSubido: maxK,
      desde: Number(d.totalRegistro) || 0,
      reinicio: Number(d.reinicio) || 0
    });
    return { enviadas: progreso.length, recibidas: aplicar.length, ajenas: ajenas.length, borrado };
  }

  async function borrarProgresoCompartido(ajustes) {
    const d = await postScript(ajustes, { accion: 'borrarProgreso', dispositivo: idDispositivo() });
    const registro = await DB.todos('registro');
    const e = estadoProgreso();
    guardarEstadoProgreso({
      subidoHasta: Date.now(),
      kSubido: registro.reduce((m, r) => Math.max(m, r.k || 0), e.kSubido),
      desde: 0,
      reinicio: Number(d.reinicio) || Date.now()
    });
  }

  // ── Ediciones de tarjetas (desde la v5) ──────────────────────
  // Las tarjetas de la hoja se editan en el móvil y el cambio se envía a la hoja
  // (acción «editar» del script v3). Mientras no llega, se guarda en una cola y se
  // vuelve a aplicar encima de lo que baja de la hoja, para no perderlo.
  const CLAVE_EDIC = 'flashcards.ediciones';

  function esSi(v) { return v === true || v === 1 || /^(1|true|s[ií])$/i.test(String(v ?? '').trim()); }

  function leerEdiciones() {
    let e;
    try { e = JSON.parse(localStorage.getItem(CLAVE_EDIC)); } catch (x) { e = null; }
    const limpio = {};
    if (e && typeof e === 'object' && !Array.isArray(e)) {
      for (const [id, v] of Object.entries(e)) {
        if (!/^h:[^~]{1,200}$/.test(id) || !v || typeof v !== 'object') continue;
        limpio[id] = { pregunta: String(v.pregunta ?? '').slice(0, 20000), respuesta: String(v.respuesta ?? '').slice(0, 20000), t: Number(v.t) || 0 };
      }
    }
    return limpio;
  }
  function guardarEdiciones(e) { localStorage.setItem(CLAVE_EDIC, JSON.stringify(e)); }
  function edicionesPendientes() { return Object.keys(leerEdiciones()).length; }

  // ¿Se puede editar? Las de la hoja necesitan su id de la hoja (h:…).
  function editable(t) {
    if (!t) return false;
    if (t.origen !== 'hoja') return true;
    return /^h:[^~]+/.test(t.inversaDe || t.id);
  }

  // Guarda la edición en el móvil (y en la cola si es de la hoja). Devuelve las tarjetas cambiadas.
  async function editarTarjeta(t, pregunta, respuesta) {
    const baseId = t.inversaDe || t.id;
    const base = await DB.obtener('tarjetas', baseId);
    const inv = await DB.obtener('tarjetas', baseId + '~inv');
    // Texto en el sentido de la fila de la hoja
    const fila = t.inversaDe ? { pregunta: respuesta, respuesta: pregunta } : { pregunta, respuesta };
    const cambiadas = [];
    if (base) { base.pregunta = fila.pregunta; base.respuesta = fila.respuesta; cambiadas.push(base); }
    if (inv) { inv.pregunta = fila.respuesta; inv.respuesta = fila.pregunta; cambiadas.push(inv); }
    if (cambiadas.length) await DB.poner('tarjetas', cambiadas);
    if (t.origen === 'hoja') {
      const e = leerEdiciones();
      e[baseId] = { ...fila, t: Date.now() };
      guardarEdiciones(e);
    }
    return cambiadas;
  }

  // Aplica las ediciones pendientes encima de las tarjetas que bajan de la hoja.
  function aplicarEdiciones(tarjetas) {
    const e = leerEdiciones();
    for (const t of tarjetas) {
      const ed = e[t.inversaDe || t.id];
      if (!ed) continue;
      if (t.inversaDe) { t.pregunta = ed.respuesta; t.respuesta = ed.pregunta; }
      else { t.pregunta = ed.pregunta; t.respuesta = ed.respuesta; }
    }
  }

  // Envía la cola a la hoja. Devuelve cuántas se guardaron.
  async function enviarEdiciones(ajustes) {
    const e = leerEdiciones();
    const ids = Object.keys(e);
    if (!ids.length || !ajustes.url) return { enviadas: 0, faltan: 0 };
    if ((ajustes.versionScript || 0) < 3) throw new Error('Para guardar las ediciones en la hoja hay que actualizar el script (Codigo.gs).');
    const d = await postScript(ajustes, {
      accion: 'editar',
      ediciones: ids.map((id) => ({ id: id.slice(2), pregunta: e[id].pregunta, respuesta: e[id].respuesta }))
    });
    if (!(Number(d.script) >= 3)) throw new Error('Para guardar las ediciones en la hoja hay que actualizar el script (Codigo.gs).');
    const hechas = new Set((d.hechas || []).map((x) => 'h:' + x));
    const faltan = new Set((d.faltan || []).map((x) => 'h:' + x));
    const quedan = leerEdiciones();
    for (const id of ids) {
      // Solo se quita si no se ha vuelto a editar mientras tanto.
      if ((hechas.has(id) || faltan.has(id)) && quedan[id] && quedan[id].t === e[id].t) delete quedan[id];
    }
    guardarEdiciones(quedan);
    return { enviadas: hechas.size, faltan: faltan.size };
  }

  // ── Importar CSV desde el móvil ──────────────────────────────
  async function importarCSV(archivo) {
    const texto = await archivo.text();
    const mazo = archivo.name.replace(/\.[^.]+$/, '');
    const tarjetas = aTarjetas(filasAObjetos(leerCSV(texto), mazo), 'csv');
    if (!tarjetas.length) throw new Error('No he encontrado tarjetas en el archivo.');
    const existentes = new Set(await DB.claves('tarjetas'));
    const anadidas = tarjetas.filter((t) => !existentes.has(t.id)).length;
    // Las importadas por CSV van detrás de las existentes.
    const base = existentes.size;
    tarjetas.forEach((t) => { t.orden += base; });
    await DB.poner('tarjetas', tarjetas);
    return { total: tarjetas.length, anadidas, actualizadas: tarjetas.length - anadidas };
  }

  // ── Copia de seguridad ───────────────────────────────────────
  async function exportar(ajustes) {
    const imagenes = [];
    for (const img of await DB.todos('imagenes')) {
      imagenes.push({ nombre: img.nombre, actualizado: img.actualizado, tipo: img.blob.type, datos: await blobABase64(img.blob) });
    }
    const copia = {
      app: 'flashcards', formato: 1, fecha: new Date().toISOString(),
      ajustes,
      tarjetas: await DB.todos('tarjetas'),
      progreso: await DB.todos('progreso'),
      registro: await DB.todos('registro'),
      imagenes
    };
    return new Blob([JSON.stringify(copia)], { type: 'application/json' });
  }

  async function restaurar(archivo) {
    let copia;
    try { copia = JSON.parse(await archivo.text()); } catch (e) {
      throw new Error('El archivo no es una copia de seguridad válida.');
    }
    if (copia.app !== 'flashcards') throw new Error('El archivo no es una copia de seguridad de Flashcards.');
    await DB.vaciar(['tarjetas', 'progreso', 'imagenes', 'registro']);
    if (copia.tarjetas?.length) await DB.poner('tarjetas', copia.tarjetas);
    if (copia.progreso?.length) await DB.poner('progreso', copia.progreso);
    if (copia.registro?.length) await DB.poner('registro', copia.registro);
    const imgs = (copia.imagenes || []).map((i) => ({
      nombre: i.nombre, actualizado: i.actualizado, blob: base64ABlob(i.datos, i.tipo)
    }));
    if (imgs.length) await DB.poner('imagenes', imgs);
    return copia.ajustes || null;
  }

  return {
    leerCSV, filasAObjetos, aTarjetas, sincronizar, importarCSV, exportar, restaurar, esURL, hash,
    sincronizarProgreso, borrarProgresoCompartido, porEnviar, reiniciarEstadoProgreso,
    editable, editarTarjeta, enviarEdiciones, edicionesPendientes, esSi
  };
})();
