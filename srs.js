// Repetición espaciada al estilo Anki (algoritmo SM-2 con pasos de aprendizaje).
// Notas: 1 = Otra vez, 2 = Difícil, 3 = Bien, 4 = Fácil.
'use strict';

const SRS = (() => {
  const MIN = 60 * 1000;
  const HORA_CORTE = 4; // el «día» de estudio empieza a las 04:00

  const CFG = {
    pasos: [1, 10],        // minutos, tarjetas nuevas
    pasosRe: [10],         // minutos, tarjetas olvidadas
    graduar: 1,            // días al aprender una tarjeta con «Bien»
    facil: 4,              // días al aprender una tarjeta con «Fácil»
    facilidadInicial: 2.5,
    bonoFacil: 1.3,
    factorDificil: 1.2,
    maxIntervalo: 36500
  };

  // Inicio del día de estudio que contiene el instante t.
  function inicioDia(t = Date.now()) {
    const d = new Date(t - HORA_CORTE * 3600 * 1000);
    d.setHours(HORA_CORTE, 0, 0, 0);
    return d.getTime();
  }

  // Inicio del día de estudio dentro de n días.
  function dentroDeDias(n, ahora = Date.now()) {
    const d = new Date(inicioDia(ahora));
    d.setDate(d.getDate() + n);
    return d.getTime();
  }

  // Clave AAAA-MM-DD del día de estudio.
  function claveDia(t = Date.now()) {
    const d = new Date(inicioDia(t));
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function diasEntre(a, b) {
    return Math.round((inicioDia(b) - inicioDia(a)) / (24 * 3600 * 1000));
  }

  function nuevo(id) {
    return {
      id, estado: 'nueva', paso: 0, intervalo: 0,
      facilidad: CFG.facilidadInicial, vence: 0, reps: 0, fallos: 0, ultima: 0
    };
  }

  function pasoMinutos(pasos, i) {
    return pasos[Math.min(i, pasos.length - 1)];
  }

  function graduar(q, dias, ahora, conVariacion) {
    let d = Math.max(1, Math.round(dias));
    if (conVariacion && d >= 3) {
      // Pequeña variación aleatoria para que no se acumulen todas el mismo día.
      const margen = Math.max(1, Math.round(d * 0.05));
      d += Math.round((Math.random() * 2 - 1) * margen);
    }
    d = Math.min(CFG.maxIntervalo, Math.max(1, d));
    q.estado = 'repaso';
    q.paso = 0;
    q.intervalo = d;
    q.vence = dentroDeDias(d, ahora);
    return q;
  }

  // Devuelve el nuevo estado de la tarjeta (no modifica el original).
  function responder(p, nota, ahora = Date.now(), conVariacion = true) {
    const q = { ...p, reps: (p.reps || 0) + 1, ultima: ahora };

    if (p.estado !== 'repaso') {
      const reaprendiendo = p.estado === 'reaprendiendo';
      const pasos = reaprendiendo ? CFG.pasosRe : CFG.pasos;
      const paso = p.estado === 'nueva' ? 0 : p.paso;
      if (p.estado === 'nueva') q.estado = 'aprendiendo';

      if (nota === 1) {
        q.paso = 0;
        q.vence = ahora + pasos[0] * MIN;
      } else if (nota === 2) {
        q.paso = paso;
        const m = paso === 0 && pasos.length > 1
          ? (pasos[0] + pasos[1]) / 2
          : pasoMinutos(pasos, paso) * (pasos.length === 1 ? 1.5 : 1);
        q.vence = ahora + m * MIN;
      } else if (nota === 3) {
        const siguiente = paso + 1;
        if (siguiente >= pasos.length) {
          graduar(q, reaprendiendo ? Math.max(1, p.intervalo) : CFG.graduar, ahora, false);
        } else {
          q.paso = siguiente;
          q.vence = ahora + pasos[siguiente] * MIN;
        }
      } else {
        graduar(q, reaprendiendo ? Math.max(1, p.intervalo) + 1 : CFG.facil, ahora, false);
      }
      return q;
    }

    // Tarjeta en repaso
    const iv = p.intervalo;
    const retraso = Math.max(0, diasEntre(p.vence, ahora));
    if (nota === 1) {
      q.fallos = (p.fallos || 0) + 1;
      q.facilidad = Math.max(1.3, p.facilidad - 0.2);
      q.estado = 'reaprendiendo';
      q.paso = 0;
      q.intervalo = 1;
      q.vence = ahora + CFG.pasosRe[0] * MIN;
      return q;
    }
    const dificil = Math.max(iv + 1, (iv + retraso / 4) * CFG.factorDificil);
    const bien = Math.max(dificil + 1, (iv + retraso / 2) * p.facilidad);
    const facil = Math.max(bien + 1, (iv + retraso) * p.facilidad * CFG.bonoFacil);
    if (nota === 2) {
      q.facilidad = Math.max(1.3, p.facilidad - 0.15);
      return graduar(q, dificil, ahora, conVariacion);
    }
    if (nota === 3) return graduar(q, bien, ahora, conVariacion);
    q.facilidad = p.facilidad + 0.15;
    return graduar(q, facil, ahora, conVariacion);
  }

  // Texto corto con el tiempo hasta el siguiente repaso («10 min», «4 d»…).
  function textoIntervalo(p, nota, ahora = Date.now()) {
    const q = responder(p, nota, ahora, false);
    if (q.estado === 'repaso') return textoDias(q.intervalo);
    const min = Math.max(1, Math.round((q.vence - ahora) / MIN));
    if (min < 60) return `${min} min`;
    return `${(min / 60).toLocaleString('es-ES', { maximumFractionDigits: 1 })} h`;
  }

  function textoDias(d) {
    const f = (x) => x.toLocaleString('es-ES', { maximumFractionDigits: 1 });
    if (d < 31) return `${d} d`;
    if (d < 365) return `${f(d / 30.4)} meses`;
    const a = d / 365;
    return `${f(a)} ${a < 1.05 ? 'año' : 'años'}`;
  }

  return { CFG, MIN, inicioDia, dentroDeDias, claveDia, diasEntre, nuevo, responder, textoIntervalo, textoDias };
})();
