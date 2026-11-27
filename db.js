// Almacenamiento en el propio móvil (IndexedDB).
// tarjetas: contenido · progreso: programación de repasos
// imagenes: archivos de imagen · registro: historial de respuestas
'use strict';

const DB = (() => {
  let conexion;

  function abrir() {
    if (!conexion) {
      conexion = new Promise((resolver, rechazar) => {
        const r = indexedDB.open('flashcards', 1);
        r.onupgradeneeded = () => {
          const d = r.result;
          d.createObjectStore('tarjetas', { keyPath: 'id' });
          d.createObjectStore('progreso', { keyPath: 'id' });
          d.createObjectStore('imagenes', { keyPath: 'nombre' });
          d.createObjectStore('registro', { keyPath: 'k', autoIncrement: true });
        };
        r.onsuccess = () => resolver(r.result);
        r.onerror = () => rechazar(r.error);
      });
    }
    return conexion;
  }

  function peticion(r) {
    return new Promise((resolver, rechazar) => {
      r.onsuccess = () => resolver(r.result);
      r.onerror = () => rechazar(r.error);
    });
  }

  function fin(t) {
    return new Promise((resolver, rechazar) => {
      t.oncomplete = () => resolver();
      t.onerror = () => rechazar(t.error);
      t.onabort = () => rechazar(t.error || new Error('Transacción cancelada'));
    });
  }

  async function todos(almacen) {
    const d = await abrir();
    return peticion(d.transaction(almacen).objectStore(almacen).getAll());
  }

  async function obtener(almacen, clave) {
    const d = await abrir();
    return peticion(d.transaction(almacen).objectStore(almacen).get(clave));
  }

  async function claves(almacen) {
    const d = await abrir();
    return peticion(d.transaction(almacen).objectStore(almacen).getAllKeys());
  }

  async function poner(almacen, valores) {
    const d = await abrir();
    const t = d.transaction(almacen, 'readwrite');
    const s = t.objectStore(almacen);
    const lista = Array.isArray(valores) ? valores : [valores];
    const reqs = lista.map((v) => s.put(v));
    await fin(t);
    return reqs.map((r) => r.result);
  }

  async function borrar(almacen, clavesABorrar) {
    const d = await abrir();
    const t = d.transaction(almacen, 'readwrite');
    const s = t.objectStore(almacen);
    (Array.isArray(clavesABorrar) ? clavesABorrar : [clavesABorrar]).forEach((k) => s.delete(k));
    return fin(t);
  }

  async function vaciar(almacenes) {
    const d = await abrir();
    const t = d.transaction(almacenes, 'readwrite');
    almacenes.forEach((a) => t.objectStore(a).clear());
    return fin(t);
  }

  return { todos, obtener, claves, poner, borrar, vaciar };
})();
