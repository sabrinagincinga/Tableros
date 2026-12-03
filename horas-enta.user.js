// ==UserScript==
// @name         Horas Enta · Soporte Capsa
// @namespace    https://github.com/sabrinagincinga/jira-dashboard
// @version      1.3.1
// @description  Control mensual de horas e informe de la célula de soporte Enta en Jira SCA. Lee Jira con tu propia sesión.
// @author       Sabrina Incinga
// @match        https://grupocapsa.atlassian.net/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @connect      api.argentinadatos.com
// @updateURL    https://raw.githubusercontent.com/sabrinagincinga/Tableros/main/horas-enta.user.js
// @downloadURL  https://raw.githubusercontent.com/sabrinagincinga/Tableros/main/horas-enta.user.js
// ==/UserScript==

(function () {
  'use strict';

  // ===================== Configuración (se edita acá) =====================
  const CONFIG = {
    proyecto: 'SCA',
    horasPorDia: 8,
    horasPlanificadasMes: 320, // lo negociado con el cliente, fijo
    // Equipo: se cuentan las horas que cargan estas personas en cualquier ticket del proyecto.
    // Va el nombre tal como aparece en Jira; su identificador (accountId) se obtiene solo la primera vez
    // y queda guardado en el gestor de scripts.
    equipo: [
      { nombre: 'Cynthia Aguilera' },
      { nombre: 'Natalia Parrello' },
    ],
    // Planificación: desde qué mes se compara contra las 320 h, y meses con horas ejecutadas fijas
    // (septiembre de 2026 se registró en el campo Esfuerzo Analista, no en registros de trabajo).
    // Dentro de cada ejercicio la tabla arranca en el mes que sea más tarde entre `inicio` y mayo.
    planificacion: { inicio: '2026-09', fijas: { '2026-09': 320 } },
    mesInicioEjercicio: 5, // el ejercicio va de mayo a abril
    estadosCerrado: ['Resuelto', 'Listo'],
    // Campo Aplicaciones (objeto de Assets) y nombre de cada objeto. Un id que no esté acá se muestra como «Aplicación N».
    campoAplicaciones: 'customfield_10060',
    aplicaciones: { 59: 'SGO', 60: 'SGP', 40: 'Proveedores y Contratistas', 104: 'JDEdwards - Otros Módulos' },
    prioridades: { Highest: 'Máxima (crítico)', High: 'Alta', Medium: 'Media', Low: 'Baja', Lowest: 'Mínima' },
    // Feriados nacionales y días no laborables puente: se bajan de ArgentinaDatos
    // (https://api.argentinadatos.com/v1/feriados/AAAA), que replica el calendario oficial.
    // Se guardan en el gestor de scripts y se vuelven a pedir cada 7 días; si la API no responde, se usa lo guardado.
    urlFeriados: 'https://api.argentinadatos.com/v1/feriados/',
    // Días que el cliente no trabaja y no están en el calendario nacional (se agregan a mano).
    diasExtra: {
      '2026-12-24': 'Nochebuena',
      '2026-12-31': 'Fin de año',
    },
    // Días del calendario nacional que el cliente SÍ trabaja (por ejemplo, un puente). Se descuentan de la lista.
    diasQueSeTrabajan: [],
    mesesEnSelector: 12,
    llamadasEnParalelo: 6,
  };

  // ===================== Fechas y meses =====================
  const pad = (n) => String(n).padStart(2, '0');
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const MESES_CORTOS = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];

  function mesLabel(mes) {
    const [y, m] = mes.split('-').map(Number);
    const s = MESES[m - 1];
    return `${s.charAt(0).toUpperCase()}${s.slice(1)} ${y}`;
  }

  function mesActual(now = Date.now()) {
    return new Date(now - 3 * 3600000).toISOString().slice(0, 7); // hora de Buenos Aires
  }

  function sumarMeses(mes, n) {
    let [y, m] = mes.split('-').map(Number);
    m += n;
    while (m > 12) { m -= 12; y += 1; }
    while (m < 1) { m += 12; y -= 1; }
    return `${y}-${pad(m)}`;
  }

  function mesesHacia(mes, cantidad) {
    return Array.from({ length: cantidad }, (_, i) => sumarMeses(mes, -i));
  }

  function mesesEntre(desde, hasta) {
    const out = [];
    for (let m = desde; m <= hasta && out.length < 240; m = sumarMeses(m, 1)) out.push(m);
    return out;
  }

  function rangoMes(mes) {
    const ini = `${mes}-01`;
    const fin = `${sumarMeses(mes, 1)}-01`;
    return { ini, fin, iniMs: Date.parse(`${ini}T00:00:00-03:00`), finMs: Date.parse(`${fin}T00:00:00-03:00`) };
  }

  function inicioEjercicio(mes, cfg) {
    const [y, m] = mes.split('-').map(Number);
    return `${m >= cfg.mesInicioEjercicio ? y : y - 1}-${pad(cfg.mesInicioEjercicio)}`;
  }

  // Primer mes que hay que leer para la tabla de planificación del mes elegido.
  function desdePlanificacion(mes, cfg) {
    const ej = inicioEjercicio(mes, cfg);
    const ini = cfg.planificacion.inicio > ej ? cfg.planificacion.inicio : ej;
    return ini <= mes ? ini : mes;
  }

  // ===================== Feriados y días hábiles =====================
  const TIPOS = { inamovible: 'Feriado inamovible', trasladable: 'Feriado trasladable', puente: 'Día no laborable puente', extra: 'El cliente no trabaja' };

  // nacionales: [{ fecha, tipo, nombre }] como los da la API, o null si no hay datos de ese año.
  function diasLibres(nacionales, cfg) {
    const libres = new Map();
    for (const f of nacionales || []) {
      if (!f || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(f.fecha)) continue;
      if (cfg.diasQueSeTrabajan.includes(f.fecha)) continue;
      libres.set(f.fecha, { motivo: f.nombre || 'Feriado', tipo: TIPOS[f.tipo] || f.tipo || 'Feriado' });
    }
    for (const [fecha, motivo] of Object.entries(cfg.diasExtra)) {
      if (!libres.has(fecha)) libres.set(fecha, { motivo, tipo: TIPOS.extra });
    }
    return libres;
  }

  // Lunes a viernes menos los días sin trabajo.
  function diasHabiles(mes, libresMap, conLista) {
    const [y, m] = mes.split('-').map(Number);
    let n = 0;
    const libres = [];
    for (let d = 1; d <= 31; d++) {
      const dt = new Date(Date.UTC(y, m - 1, d));
      if (dt.getUTCMonth() !== m - 1) break;
      const wd = dt.getUTCDay();
      if (wd === 0 || wd === 6) continue;
      const iso = dt.toISOString().slice(0, 10);
      const libre = libresMap.get(iso);
      if (libre) { libres.push({ fecha: iso, ...libre }); continue; }
      n += 1;
    }
    return { n, libres, conLista };
  }

  // ===================== Cálculos =====================
  const horasDe = (s) => Math.round(s / 36) / 100;
  const esDelEquipo = (r, cfg) => cfg.equipo.some((e) => (r.autorId && e.accountId === r.autorId) || e.nombre === r.autor);
  const nombreEquipo = (r, cfg) => {
    const e = cfg.equipo.find((x) => (r.autorId && x.accountId === r.autorId) || x.nombre === r.autor);
    return e ? e.nombre : r.autor;
  };

  // registros: [{ id, key, resumen, estado, tipo, prioridad, appId, padre, autor, autorId, started, segundos }]
  // feriados: { nacionales: [...] | null, desdeCache: bool }
  function resumir(registros, mes, cfg, feriados) {
    const vistos = new Set();
    const personas = new Map();
    const detalle = new Map();
    let equipoSeg = 0;
    for (const r of registros) {
      if (!r.started || r.started.slice(0, 7) !== mes) continue;
      const idUnico = `${r.key}|${r.id}`;
      if (vistos.has(idUnico) || !esDelEquipo(r, cfg)) continue;
      vistos.add(idUnico);
      const equipo = true;
      const nombre = nombreEquipo(r, cfg);
      const p = personas.get(nombre) || { nombre, segundos: 0, registros: 0, equipo };
      p.segundos += r.segundos;
      p.registros += 1;
      personas.set(nombre, p);
      if (equipo) equipoSeg += r.segundos;
      const k = `${nombre}|${r.key}`;
      const t = detalle.get(k) || { persona: nombre, key: r.key, resumen: r.resumen, estado: r.estado, registros: 0, segundos: 0 };
      t.registros += 1;
      t.segundos += r.segundos;
      detalle.set(k, t);
    }
    for (const e of cfg.equipo) {
      if (!personas.has(e.nombre)) personas.set(e.nombre, { nombre: e.nombre, segundos: 0, registros: 0, equipo: true });
    }
    const nacionales = feriados && feriados.nacionales;
    const dias = diasHabiles(mes, diasLibres(nacionales, cfg), Array.isArray(nacionales));
    dias.desdeCache = Boolean(feriados && feriados.desdeCache);
    const objetivoPersona = dias.n * cfg.horasPorDia;
    const listaPersonas = [...personas.values()]
      .map((p) => ({ ...p, horas: horasDe(p.segundos), objetivo: p.equipo ? objetivoPersona : null }))
      .sort((a, b) => (b.equipo - a.equipo) || b.horas - a.horas || a.nombre.localeCompare(b.nombre));
    const equipoHoras = horasDe(equipoSeg);
    const objetivoEquipo = objetivoPersona * cfg.equipo.length;
    return {
      mes,
      dias,
      objetivoPersona,
      objetivoEquipo,
      equipoHoras,
      cumplimiento: objetivoEquipo ? equipoHoras / objetivoEquipo : null,
      planificadas: cfg.horasPlanificadasMes,
      saldo: Math.round((equipoHoras - cfg.horasPlanificadasMes) * 100) / 100,
      personas: listaPersonas,
      detalle: [...detalle.values()]
        .map((t) => ({ ...t, horas: horasDe(t.segundos) }))
        .sort((a, b) => a.persona.localeCompare(b.persona) || b.horas - a.horas),
    };
  }

  // Aplicación de un ticket: la suya o, si es subtarea sin aplicación, la de su padre.
  function nombreApp(item, padres, cfg) {
    const id = item.appId || (item.padre && padres.get(item.padre)) || '';
    return id ? cfg.aplicaciones[id] || `Aplicación ${id}` : 'Sin aplicación';
  }

  function agrupar(filas, clave, valor) {
    const m = new Map();
    for (const f of filas) {
      const k = clave(f);
      const g = m.get(k) || { nombre: k, valor: 0, keys: new Set() };
      g.valor += valor(f);
      g.keys.add(f.key);
      m.set(k, g);
    }
    return m;
  }

  // Bloques del informe mensual. Las horas son solo las del equipo, como en el informe.
  // cerrados: [{ key, tipo, resolucion: 'AAAA-MM-DD', appId, padre }] del ejercicio, o null si no se pudo leer.
  function informe(registros, cerrados, padres, mes, cfg) {
    const vistos = new Set();
    const delEquipo = [];
    for (const r of registros) {
      if (!r.started || !esDelEquipo(r, cfg)) continue;
      const idUnico = `${r.key}|${r.id}`;
      if (vistos.has(idUnico)) continue;
      vistos.add(idUnico);
      delEquipo.push(r);
    }
    const delMes = delEquipo.filter((r) => r.started.slice(0, 7) === mes);
    const totalSeg = delMes.reduce((s, r) => s + r.segundos, 0);
    const pct = (v, t) => (t ? v / t : 0);

    const apps = [...agrupar(delMes, (r) => nombreApp(r, padres, cfg), (r) => r.segundos).values()]
      .map((g) => ({ nombre: g.nombre, horas: horasDe(g.valor), tickets: g.keys.size, pct: pct(g.valor, totalSeg) }))
      .sort((a, b) => b.horas - a.horas || a.nombre.localeCompare(b.nombre));

    const tipos = [...agrupar(delMes, (r) => r.tipo || 'Sin tipo', (r) => r.segundos).values()]
      .map((g) => ({ nombre: g.nombre, horas: horasDe(g.valor), tickets: g.keys.size, pct: pct(g.valor, totalSeg) }))
      .sort((a, b) => b.horas - a.horas || b.tickets - a.tickets || a.nombre.localeCompare(b.nombre));

    const orden = Object.values(cfg.prioridades);
    const porPrio = agrupar(delMes, (r) => cfg.prioridades[r.prioridad] || r.prioridad || 'Sin prioridad', (r) => r.segundos);
    for (const p of orden.slice(0, 4)) if (!porPrio.has(p)) porPrio.set(p, { nombre: p, valor: 0, keys: new Set() });
    const rank = (n) => (orden.indexOf(n) === -1 ? 99 : orden.indexOf(n));
    const prioridades = [...porPrio.values()]
      .map((g) => ({ nombre: g.nombre, horas: horasDe(g.valor), pct: pct(g.valor, totalSeg) }))
      .sort((a, b) => rank(a.nombre) - rank(b.nombre));

    // Planificación: 320 h por mes contra lo ejecutado, con saldo mensual y acumulado.
    const segPorMes = new Map();
    for (const r of delEquipo) segPorMes.set(r.started.slice(0, 7), (segPorMes.get(r.started.slice(0, 7)) || 0) + r.segundos);
    let acum = 0;
    let tp = 0;
    let te = 0;
    const planificacion = mesesEntre(desdePlanificacion(mes, cfg), mes).map((m) => {
      const ejec = m in cfg.planificacion.fijas ? cfg.planificacion.fijas[m] : horasDe(segPorMes.get(m) || 0);
      const saldo = Math.round((ejec - cfg.horasPlanificadasMes) * 100) / 100;
      acum = Math.round((acum + saldo) * 100) / 100;
      tp += cfg.horasPlanificadasMes;
      te += ejec;
      return { mes: m, planificadas: cfg.horasPlanificadasMes, ejecutadas: ejec, saldo, acumulado: acum, fija: m in cfg.planificacion.fijas };
    });
    const planTotal = { planificadas: tp, ejecutadas: Math.round(te * 100) / 100, saldo: Math.round((te - tp) * 100) / 100, acumulado: acum };

    // Cerrados: tickets distintos por mes de resolución dentro del ejercicio.
    let ejercicio = null;
    let cerradosApps = null;
    if (Array.isArray(cerrados)) {
      const ini = inicioEjercicio(mes, cfg);
      const meses = mesesEntre(ini, sumarMeses(ini, 11));
      const porMes = new Map(meses.map((m) => [m, new Set()]));
      for (const c of cerrados) {
        const m = String(c.resolucion || '').slice(0, 7);
        if (porMes.has(m)) porMes.get(m).add(c.key);
      }
      let total = 0;
      const filas = meses.map((m) => {
        const n = m <= mes ? porMes.get(m).size : null;
        if (n != null) total += n;
        return { mes: m, corto: MESES_CORTOS[Number(m.slice(5, 7)) - 1], tickets: n };
      });
      ejercicio = { desde: ini, filas, total };
      const delMesCerr = [];
      const vistosC = new Set();
      for (const c of cerrados) {
        if (String(c.resolucion || '').slice(0, 7) !== mes || vistosC.has(c.key)) continue;
        vistosC.add(c.key);
        delMesCerr.push(c);
      }
      cerradosApps = {
        total: delMesCerr.length,
        filas: [...agrupar(delMesCerr, (c) => nombreApp(c, padres, cfg), () => 1).values()]
          .map((g) => ({ nombre: g.nombre, tickets: g.valor, pct: pct(g.valor, delMesCerr.length) }))
          .sort((a, b) => b.tickets - a.tickets),
      };
    }

    return { horasTotal: horasDe(totalSeg), ticketsTotal: new Set(delMes.map((r) => r.key)).size, apps, tipos, prioridades, planificacion, planTotal, ejercicio, cerradosApps };
  }

  // ===================== Feriados (API pública + copia guardada) =====================
  function httpGetJSON(url) {
    if (typeof GM_xmlhttpRequest === 'function') {
      return new Promise((resolve, reject) => GM_xmlhttpRequest({
        method: 'GET',
        url,
        timeout: 15000,
        headers: { Accept: 'application/json' },
        onload: (r) => {
          if (r.status < 200 || r.status >= 300) { reject(new Error(`la API respondió ${r.status}`)); return; }
          try { resolve(JSON.parse(r.responseText)); } catch (e) { reject(new Error('la API devolvió algo que no es JSON')); }
        },
        onerror: () => reject(new Error('no hubo conexión con la API')),
        ontimeout: () => reject(new Error('la API no respondió a tiempo')),
      }));
    }
    return fetch(url).then((r) => { if (!r.ok) throw new Error(`la API respondió ${r.status}`); return r.json(); });
  }

  function guardar(clave, valor) {
    try {
      if (typeof GM_setValue === 'function') GM_setValue(clave, valor);
      else localStorage.setItem(clave, JSON.stringify(valor));
    } catch (e) { /* sin almacenamiento */ }
  }

  function leerGuardado(clave) {
    try {
      if (typeof GM_getValue === 'function') return GM_getValue(clave, null);
      const s = localStorage.getItem(clave);
      return s ? JSON.parse(s) : null;
    } catch (e) { return null; }
  }

  async function feriadosDe(anio, cfg, forzar) {
    const clave = `horas-enta-feriados-${anio}`;
    const guardado = leerGuardado(clave);
    const fresco = guardado && Date.now() - guardado.at < 7 * 86400000;
    if (guardado && fresco && !forzar) return { nacionales: guardado.lista, desdeCache: false };
    try {
      const lista = await httpGetJSON(`${cfg.urlFeriados}${anio}`);
      if (!Array.isArray(lista) || !lista.length) throw new Error(`todavía no hay calendario publicado para ${anio}`);
      guardar(clave, { at: Date.now(), lista });
      return { nacionales: lista, desdeCache: false };
    } catch (e) {
      if (guardado) return { nacionales: guardado.lista, desdeCache: true, error: e.message };
      return { nacionales: null, desdeCache: false, error: e.message };
    }
  }

  // ===================== Lectura de Jira (con tu sesión) =====================
  const fetchPagina = (...a) => (typeof unsafeWindow !== 'undefined' && unsafeWindow.fetch ? unsafeWindow.fetch(...a) : fetch(...a));

  async function getJSON(url) {
    const r = await fetchPagina(url, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    if (r.status === 401) throw new Error('Jira no reconoce tu sesión. Volvé a iniciar sesión y tocá Actualizar.');
    if (!r.ok) {
      let msg = '';
      try { const j = await r.json(); msg = [...(j.errorMessages || []), ...Object.values(j.errors || {})].join(' '); } catch (e) { /* sin detalle */ }
      throw new Error(`Jira respondió ${r.status}${msg ? `: ${msg}` : ''}`);
    }
    return r.json();
  }

  async function buscar(jql, fields, maxPaginas = 50, porPagina = 100) {
    const out = [];
    let token = null;
    for (let page = 0; page < maxPaginas; page++) {
      const p = new URLSearchParams({ jql, fields: fields.join(','), maxResults: String(porPagina) });
      if (token) p.set('nextPageToken', token);
      const d = await getJSON(`/rest/api/3/search/jql?${p}`);
      out.push(...(d.issues || []));
      token = d.nextPageToken && d.isLast !== true ? d.nextPageToken : null;
      if (!token) break;
    }
    return out;
  }

  function appIdDe(fields, cfg) {
    const v = fields && fields[cfg.campoAplicaciones];
    const o = Array.isArray(v) ? v[0] : v;
    if (!o) return '';
    if (o.objectId != null) return String(o.objectId);
    if (o.id != null) return String(o.id).split(':').pop();
    return '';
  }

  async function worklogsDe(key, iniMs, finMs) {
    const out = [];
    let startAt = 0;
    for (let page = 0; page < 50; page++) {
      const p = new URLSearchParams({ startAt: String(startAt), maxResults: '1000', startedAfter: String(iniMs), startedBefore: String(finMs) });
      const d = await getJSON(`/rest/api/3/issue/${encodeURIComponent(key)}/worklog?${p}`);
      const list = d.worklogs || [];
      out.push(...list);
      startAt += list.length;
      if (!list.length || startAt >= Number(d.total || 0)) break;
    }
    return out;
  }

  async function enParalelo(items, n, fn, onAvance) {
    const res = new Array(items.length);
    let i = 0;
    let hechos = 0;
    const worker = async () => {
      while (i < items.length) {
        const k = i++;
        res[k] = await fn(items[k]);
        hechos += 1;
        if (onAvance) onAvance(hechos, items.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
    return res;
  }

  // Registros de trabajo de los meses desde..hasta (incluidos).
  async function leerRango(desde, hasta, cfg, ids, onAvance) {
    const ini = rangoMes(desde);
    const fin = rangoMes(hasta);
    const autores = [...ids.values()].map((id) => `"${id}"`).join(', ');
    const jql = `project = ${cfg.proyecto} AND worklogAuthor in (${autores}) `
      + `AND worklogDate >= "${ini.ini}" AND worklogDate < "${fin.fin}" ORDER BY key DESC`;
    const tickets = await buscar(jql, ['summary', 'status', 'issuetype', 'priority', 'parent', cfg.campoAplicaciones]);
    const listas = await enParalelo(tickets, cfg.llamadasEnParalelo, (t) => worklogsDe(t.key, ini.iniMs, fin.finMs), onAvance);
    const registros = [];
    tickets.forEach((t, i) => {
      const f = t.fields || {};
      for (const w of listas[i]) {
        registros.push({
          id: String(w.id),
          key: t.key,
          resumen: f.summary || '',
          estado: (f.status && f.status.name) || '',
          tipo: (f.issuetype && f.issuetype.name) || '',
          prioridad: (f.priority && f.priority.name) || '',
          appId: appIdDe(f, cfg),
          padre: (f.parent && f.parent.key) || '',
          autor: (w.author && w.author.displayName) || 'Sin autor',
          autorId: (w.author && w.author.accountId) || '',
          started: w.started || '',
          segundos: Number(w.timeSpentSeconds) || 0,
        });
      }
    });
    return { tickets: tickets.length, registros };
  }

  const CLAVE_EQUIPO = 'horas-enta-equipo-v2';

  // accountId de cada persona del equipo: lo guardado de una vez anterior, si no el buscador de usuarios
  // de Jira y, si ese buscador no está permitido, los asignados de tickets recientes del proyecto.
  // Si hay más de una cuenta con el mismo nombre, se queda con la única que tiene horas cargadas en el proyecto.
  async function identificarEquipo(cfg) {
    const guardado = leerGuardado(CLAVE_EQUIPO) || {};
    const ids = new Map();
    const dudosos = new Set();
    for (const e of cfg.equipo) {
      const id = e.accountId || guardado[e.nombre];
      if (id) ids.set(e.nombre, id);
    }
    const faltan = () => cfg.equipo.filter((e) => !ids.has(e.nombre));
    const tieneHoras = async (id) => (await buscar(`project = ${cfg.proyecto} AND worklogAuthor = "${id}"`, ['summary'], 1, 1)).length > 0;
    const elegir = async (nombre, candidatos) => {
      const unicos = [...new Set(candidatos)];
      if (unicos.length === 1) { ids.set(nombre, unicos[0]); return; }
      if (!unicos.length) return;
      const conHoras = [];
      for (const id of unicos) if (await tieneHoras(id)) conHoras.push(id);
      if (conHoras.length === 1) ids.set(nombre, conHoras[0]);
      else dudosos.add(nombre);
    };
    for (const e of faltan()) {
      try {
        const lista = await getJSON(`/rest/api/3/user/search?${new URLSearchParams({ query: e.nombre, maxResults: '50' })}`);
        const candidatos = (Array.isArray(lista) ? lista : []).filter((x) => x.displayName === e.nombre && x.accountId && x.active !== false).map((x) => x.accountId);
        await elegir(e.nombre, candidatos);
      } catch (err) { /* sin permiso para buscar usuarios */ }
    }
    if (faltan().some((e) => !dudosos.has(e.nombre))) {
      try {
        const issues = await buscar(`project = ${cfg.proyecto} AND assignee IS NOT EMPTY AND updated >= -90d ORDER BY updated DESC`, ['assignee'], 1);
        const porNombre = new Map();
        for (const t of issues) {
          const a = t.fields && t.fields.assignee;
          if (a && a.accountId) porNombre.set(a.displayName, [...(porNombre.get(a.displayName) || []), a.accountId]);
        }
        for (const e of faltan()) if (!dudosos.has(e.nombre)) await elegir(e.nombre, porNombre.get(e.nombre) || []);
      } catch (err) { /* queda sin identificar */ }
    }
    if (ids.size) {
      const nuevo = { ...guardado };
      for (const [n, id] of ids) nuevo[n] = id;
      guardar(CLAVE_EQUIPO, nuevo);
    }
    return { ids, dudosos: [...dudosos] };
  }

  function olvidarEquipo() { guardar(CLAVE_EQUIPO, {}); }

  // Tickets que el equipo pasó a Resuelto o Listo en el ejercicio del mes elegido.
  async function leerCerrados(mes, cfg, ids) {
    const desde = inicioEjercicio(mes, cfg).replace('-', '/');
    const estados = cfg.estadosCerrado.join(', ');
    const conId = cfg.equipo.filter((e) => ids.get(e.nombre));
    if (!conId.length) throw new Error('no se pudo identificar en Jira a nadie del equipo');
    const porPersona = conId.map((e) => `status CHANGED TO (${estados}) BY "${ids.get(e.nombre)}" AFTER "${desde}/01"`).join(' OR ');
    const jql = `project = ${cfg.proyecto} AND status IN (${estados}) AND (${porPersona}) ORDER BY resolutiondate DESC`;
    const issues = await buscar(jql, ['summary', 'issuetype', 'resolutiondate', 'parent', cfg.campoAplicaciones]);
    return issues.map((t) => {
      const f = t.fields || {};
      return {
        key: t.key,
        resumen: f.summary || '',
        tipo: (f.issuetype && f.issuetype.name) || '',
        resolucion: String(f.resolutiondate || '').slice(0, 10),
        appId: appIdDe(f, cfg),
        padre: (f.parent && f.parent.key) || '',
      };
    });
  }

  // Aplicación de los tickets padre de las subtareas que no tienen la suya.
  async function leerPadres(items, cfg) {
    const padres = new Map();
    const faltan = [...new Set(items.filter((x) => !x.appId && x.padre).map((x) => x.padre))];
    for (let i = 0; i < faltan.length; i += 50) {
      const lote = faltan.slice(i, i + 50);
      const issues = await buscar(`key in (${lote.join(', ')})`, [cfg.campoAplicaciones]);
      for (const t of issues) padres.set(t.key, appIdDe(t.fields || {}, cfg));
    }
    return padres;
  }

  async function leerTodo(mes, cfg, forzar, onAvance) {
    const { ids, dudosos } = await identificarEquipo(cfg);
    const sinId = cfg.equipo.filter((e) => !ids.get(e.nombre)).map((e) => e.nombre);
    if (!ids.size) throw new Error(`No se pudo identificar en Jira a ${sinId.join(' ni a ')}. Revisá que los nombres de CONFIG.equipo sean iguales a los de Jira.`);
    const [horas, cerrados, feriados] = await Promise.all([
      leerRango(desdePlanificacion(mes, cfg), mes, cfg, ids, onAvance),
      leerCerrados(mes, cfg, ids).catch((e) => ({ error: e.message || String(e) })),
      feriadosDe(Number(mes.slice(0, 4)), cfg, forzar),
    ]);
    const listaCerrados = Array.isArray(cerrados) ? cerrados : null;
    let padres = new Map();
    let errorPadres = null;
    try {
      padres = await leerPadres([...horas.registros, ...(listaCerrados || [])], cfg);
    } catch (e) { errorPadres = e.message || String(e); }
    return {
      ...horas,
      cerrados: listaCerrados,
      errorCerrados: listaCerrados ? null : cerrados.error,
      sinId,
      dudosos,
      desde: desdePlanificacion(mes, cfg),
      padres,
      errorPadres,
      feriados,
    };
  }

  // Para pruebas fuera del navegador.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      CONFIG, mesLabel, mesActual, mesesHacia, mesesEntre, sumarMeses, rangoMes, inicioEjercicio, desdePlanificacion,
      diasLibres, diasHabiles, resumir, informe, leerTodo, feriadosDe, appIdDe, identificarEquipo, olvidarEquipo,
    };
  }
  if (typeof document === 'undefined') return;

  // ===================== Pantalla =====================
  const fmtH = (v) => (v == null ? '—' : v.toLocaleString('es-AR', { maximumFractionDigits: 2 }));
  const fmtPct = (v) => (v == null ? '—' : `${(v * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })}%`);
  const fmtPct0 = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
  const conSigno = (v) => (v > 0 ? `+${fmtH(v)}` : fmtH(v));

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .boton { position: fixed; left: 20px; bottom: 20px; z-index: 2147483000; font: 600 13px/1 system-ui, sans-serif;
      background: #0c66e4; color: #fff; border: 0; border-radius: 20px; padding: 10px 16px; cursor: pointer;
      box-shadow: 0 4px 12px rgba(0,0,0,.25); }
    .boton:hover { background: #0055cc; }
    .fondo { position: fixed; inset: 0; z-index: 2147483001; background: rgba(9,30,66,.54); display: flex; justify-content: center; align-items: flex-start; overflow: auto; padding: 32px 16px; }
    .panel { background: #fff; color: #172b4d; width: min(1100px, 100%); border-radius: 10px; padding: 24px; font: 14px/1.45 system-ui, sans-serif; box-shadow: 0 8px 32px rgba(0,0,0,.3); }
    .cabecera { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
    .cabecera h1 { font-size: 20px; margin: 0; flex: 1 1 auto; }
    select, button.sec { font: inherit; padding: 6px 10px; border: 1px solid #c1c7d0; border-radius: 6px; background: #fff; color: inherit; }
    button.sec { cursor: pointer; }
    button.cerrar { font-size: 20px; line-height: 1; padding: 4px 10px; }
    .estado { color: #626f86; font-size: 12px; margin: 6px 0 16px; min-height: 18px; }
    .error { color: #ae2e24; background: #ffeceb; border-radius: 6px; padding: 10px 12px; margin-bottom: 16px; }
    .aviso { color: #7f5f01; background: #fff7d6; border-radius: 6px; padding: 8px 12px; margin-bottom: 16px; font-size: 13px; }
    .tarjetas { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin-bottom: 20px; }
    .tarjeta { border: 1px solid #dcdfe4; border-radius: 8px; padding: 14px; }
    .tarjeta .et { font-size: 12px; color: #626f86; }
    .tarjeta .num { font-size: 28px; font-weight: 600; margin: 4px 0; font-variant-numeric: tabular-nums; }
    .tarjeta .nota { font-size: 12px; color: #626f86; }
    .pos { color: #216e4e; } .neg { color: #ae2e24; }
    h2 { font-size: 16px; margin: 28px 0 4px; padding-top: 16px; border-top: 1px solid #ebecf0; }
    h3 { font-size: 14px; margin: 16px 0 6px; }
    .nota-sec { font-size: 12px; color: #626f86; margin: 0 0 8px; }
    .dos { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 24px; }
    .fila { display: grid; grid-template-columns: 160px 1fr 210px; gap: 12px; align-items: center; margin: 8px 0; }
    .dos .fila { grid-template-columns: 130px 1fr 150px; }
    .barra { position: relative; height: 16px; background: #f1f2f4; border-radius: 4px; }
    .barra .lleno { position: absolute; left: 0; top: 0; bottom: 0; background: #0c66e4; border-radius: 4px; }
    .barra .lleno.otro { background: #8590a2; }
    .barra .meta { position: absolute; top: -4px; bottom: -4px; width: 2px; background: #172b4d; }
    .valor { font-size: 12px; color: #44546f; font-variant-numeric: tabular-nums; }
    .herr { display: flex; gap: 10px; align-items: center; margin-bottom: 6px; }
    .caja { max-height: 420px; overflow: auto; border: 1px solid #dcdfe4; border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
    th { position: sticky; top: 0; background: #f7f8f9; text-align: left; font-weight: 600; color: #44546f; }
    th, td { padding: 6px 10px; border-bottom: 1px solid #ebecf0; vertical-align: top; }
    td.n, th.n { text-align: right; white-space: nowrap; }
    tr.total td { font-weight: 600; }
    a { color: #0c66e4; }
    .pie { font-size: 12px; color: #626f86; margin-top: 18px; }
    .pie ul { margin: 4px 0 0; padding-left: 18px; }
  `;

  const host = h('div', { id: 'horas-enta-root' });
  const raiz = host.attachShadow({ mode: 'open' });
  raiz.append(h('style', {}, CSS));
  document.body.append(host);

  const estado = { mes: mesActual(), cache: new Map(), persona: '', abierto: false, cargando: false };
  const contenedor = h('div');
  raiz.append(h('button', { class: 'boton', title: 'Control de horas de la célula de soporte', onclick: abrir }, '⏱ Horas Enta'), contenedor);

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && estado.abierto) cerrar(); });

  function abrir() {
    estado.abierto = true;
    pintar();
    cargar(false);
  }

  function cerrar() {
    estado.abierto = false;
    contenedor.replaceChildren();
  }

  async function cargar(forzar) {
    const mes = estado.mes;
    if (!forzar && estado.cache.has(mes)) { pintar(); return; }
    estado.cargando = true;
    estado.error = null;
    estado.progreso = 'Buscando tickets con horas…';
    pintar();
    try {
      const desde = desdePlanificacion(mes, CONFIG);
      const datos = await leerTodo(mes, CONFIG, forzar, (hechos, total) => {
        estado.progreso = `Leyendo registros de horas${desde < mes ? ` desde ${mesLabel(desde).toLowerCase()}` : ''}: ${hechos} de ${total} tickets…`;
        const el = raiz.querySelector('.estado');
        if (el) el.textContent = estado.progreso;
      });
      estado.cache.set(mes, { ...datos, leido: new Date() });
    } catch (e) {
      if (estado.mes === mes) estado.error = e.message || String(e);
    } finally {
      if (estado.mes === mes) estado.cargando = false;
      if (estado.abierto && estado.mes === mes) pintar();
    }
  }

  function pintar() {
    if (!estado.abierto) return;
    const meses = mesesHacia(mesActual(), CONFIG.mesesEnSelector);
    const selMes = h('select', { 'aria-label': 'Mes', onchange: (e) => { estado.mes = e.target.value; estado.persona = ''; cargar(false); } },
      meses.map((m) => h('option', { value: m, selected: m === estado.mes ? '' : null }, mesLabel(m))));
    const cab = h('div', { class: 'cabecera' },
      h('h1', {}, `Horas Enta · ${mesLabel(estado.mes)}`),
      selMes,
      h('button', { class: 'sec', onclick: () => cargar(true), disabled: estado.cargando ? '' : null }, 'Actualizar'),
      h('button', { class: 'sec cerrar', title: 'Cerrar (Esc)', 'aria-label': 'Cerrar', onclick: cerrar }, '×'));

    const datos = estado.cache.get(estado.mes);
    const partes = [cab];
    if (estado.cargando) {
      partes.push(h('div', { class: 'estado' }, estado.progreso || 'Cargando…'));
    } else if (datos) {
      const delMes = datos.registros.filter((r) => r.started.slice(0, 7) === estado.mes);
      const nTickets = new Set(delMes.map((r) => r.key)).size;
      partes.push(h('div', { class: 'estado' },
        `Leído a las ${datos.leido.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })} · ${nTickets} ${nTickets === 1 ? 'ticket' : 'tickets'} · ${delMes.length} registros del mes`));
    } else {
      partes.push(h('div', { class: 'estado' }));
    }
    if (estado.error) partes.push(h('div', { class: 'error' }, `No se pudieron leer las horas. ${estado.error}`));
    if (datos && !estado.cargando) {
      partes.push(...cuerpo(
        resumir(datos.registros, estado.mes, CONFIG, datos.feriados),
        informe(datos.registros, datos.cerrados, datos.padres, estado.mes, CONFIG),
        datos));
    }

    const fondo = h('div', { class: 'fondo', onclick: (e) => { if (e.target === fondo) cerrar(); } },
      h('div', { class: 'panel', role: 'dialog', 'aria-label': 'Horas Enta' }, partes));
    contenedor.replaceChildren(fondo);
  }

  function barras(filas, valor, etiqueta, max) {
    const tope = max || Math.max(1, ...filas.map(valor));
    return filas.map((f) => h('div', { class: 'fila' },
      h('div', {}, f.nombre),
      h('div', { class: 'barra' }, h('div', { class: `lleno${f.nombre === 'Sin aplicación' ? ' otro' : ''}`, style: `width:${(valor(f) / tope) * 100}%` })),
      h('div', { class: 'valor' }, etiqueta(f))));
  }

  function tabla(cabeceras, filas, total) {
    return h('div', { class: 'caja' }, h('table', {},
      h('thead', {}, h('tr', {}, cabeceras.map(([t, n]) => h('th', { class: n ? 'n' : null }, t)))),
      h('tbody', {},
        filas.map((f) => h('tr', {}, f.map((c, i) => h('td', { class: cabeceras[i][1] ? 'n' : null }, c)))),
        total ? h('tr', { class: 'total' }, total.map((c, i) => h('td', { class: cabeceras[i][1] ? 'n' : null }, c))) : null)));
  }

  const tk = (n) => `${n} ${n === 1 ? 'ticket' : 'tickets'}`;

  function cuerpo(r, inf, datos) {
    const out = [];
    const feriados = datos.feriados;
    const motivo = feriados && feriados.error ? ` (${feriados.error})` : '';
    if (!r.dias.conLista) {
      out.push(h('div', { class: 'aviso' },
        `No se pudo bajar el calendario de feriados de ${r.mes.slice(0, 4)}${motivo}. El objetivo cuenta de lunes a viernes, menos los días agregados a mano en la configuración.`));
    } else if (r.dias.desdeCache) {
      out.push(h('div', { class: 'aviso' },
        `La API de feriados no respondió${motivo}: se usó la última copia guardada del calendario.`));
    }
    if (datos.errorCerrados) out.push(h('div', { class: 'aviso' }, `No se pudieron leer los tickets cerrados: ${datos.errorCerrados}`));
    if (datos.sinId && datos.sinId.length) {
      const dudosos = datos.sinId.filter((n) => (datos.dudosos || []).includes(n));
      const otros = datos.sinId.filter((n) => !dudosos.includes(n));
      if (dudosos.length) out.push(h('div', { class: 'aviso' }, `Hay más de una cuenta de Jira llamada ${dudosos.join(' y ')} y no se pudo saber cuál es: sus horas y sus tickets cerrados no se cuentan.`));
      if (otros.length) out.push(h('div', { class: 'aviso' }, `No se encontró en Jira a ${otros.join(' ni a ')}: sus horas y sus tickets cerrados no se cuentan. Revisá que el nombre en CONFIG.equipo sea igual al de Jira.`));
    }
    const sinHoras = CONFIG.equipo.map((e) => e.nombre)
      .filter((n) => !(datos.sinId || []).includes(n) && !datos.registros.some((x) => esDelEquipo(x, CONFIG) && nombreEquipo(x, CONFIG) === n));
    if (sinHoras.length) {
      out.push(h('div', { class: 'aviso' },
        `No hay horas de ${sinHoras.join(' ni de ')} desde ${mesLabel(datos.desde).toLowerCase()}. Si debería haber, puede que se haya tomado otra cuenta de Jira con el mismo nombre. `,
        h('button', { class: 'sec', onclick: () => { olvidarEquipo(); cargar(true); } }, 'Volver a identificar al equipo')));
    }
    if (datos.errorPadres) out.push(h('div', { class: 'aviso' }, `No se pudo leer la aplicación de los tickets padre (${datos.errorPadres}): algunas subtareas pueden figurar como «Sin aplicación».`));

    // ---- Control del mes ----
    const claseSaldo = r.saldo > 0 ? 'pos' : r.saldo < 0 ? 'neg' : '';
    out.push(h('div', { class: 'tarjetas' },
      tarjeta('Horas del equipo', fmtH(r.equipoHoras), CONFIG.equipo.map((e) => e.nombre).join(' y ')),
      tarjeta('Objetivo interno', fmtH(r.objetivoEquipo), `${r.dias.n} días hábiles × ${CONFIG.horasPorDia} h × ${CONFIG.equipo.length}`),
      tarjeta('Cumplimiento', fmtPct(r.cumplimiento), 'Horas del equipo sobre el objetivo'),
      tarjeta('Contra lo planificado', conSigno(r.saldo), `${fmtH(r.equipoHoras)} de ${fmtH(r.planificadas)} h negociadas`, claseSaldo)));

    out.push(h('h3', {}, 'Por persona'));
    const max = Math.max(1, ...r.personas.map((p) => Math.max(p.horas, p.objetivo || 0)));
    for (const p of r.personas) {
      const barra = h('div', { class: 'barra' },
        h('div', { class: `lleno${p.equipo ? '' : ' otro'}`, style: `width:${(p.horas / max) * 100}%` }),
        p.objetivo != null ? h('div', { class: 'meta', style: `left:calc(${(p.objetivo / max) * 100}% - 1px)`, title: `Objetivo: ${fmtH(p.objetivo)} h` }) : null);
      const valor = p.objetivo != null
        ? `${fmtH(p.horas)} de ${fmtH(p.objetivo)} h · ${fmtPct(p.objetivo ? p.horas / p.objetivo : null)}`
        : `${fmtH(p.horas)} h · fuera del equipo`;
      out.push(h('div', { class: 'fila' }, h('div', {}, p.nombre), barra, h('div', { class: 'valor' }, valor)));
    }

    // ---- Informe mensual ----
    out.push(h('h2', {}, `Informe de ${mesLabel(r.mes).toLowerCase()}`));
    out.push(h('p', { class: 'nota-sec' }, 'Horas del equipo (Cynthia y Natalia). La aplicación sale del campo Aplicaciones; las subtareas sin aplicación toman la de su ticket padre.'));

    const appsCerr = inf.cerradosApps;
    out.push(h('div', { class: 'dos' },
      h('div', {},
        h('h3', {}, `Esfuerzo por aplicación · ${fmtH(inf.horasTotal)} h`),
        inf.apps.length ? barras(inf.apps, (f) => f.horas, (f) => `${fmtH(f.horas)} h · ${fmtPct0(f.pct)}`) : h('p', { class: 'nota-sec' }, 'Sin horas en este mes.')),
      h('div', {},
        h('h3', {}, appsCerr ? `Tickets cerrados por aplicación · ${appsCerr.total}` : 'Tickets cerrados por aplicación'),
        !appsCerr ? h('p', { class: 'nota-sec' }, 'No disponible.')
          : appsCerr.filas.length ? barras(appsCerr.filas, (f) => f.tickets, (f) => `${tk(f.tickets)} · ${fmtPct0(f.pct)}`)
            : h('p', { class: 'nota-sec' }, 'Ningún ticket cerrado en este mes.'))));

    out.push(h('h3', {}, 'Horas según planificación'));
    out.push(h('p', { class: 'nota-sec' }, `${fmtH(CONFIG.horasPlanificadasMes)} h planificadas por mes. El saldo es ejecutadas menos planificadas, acumulado desde ${mesLabel(inf.planificacion[0].mes).toLowerCase()}.${inf.planificacion.some((p) => p.fija) ? ' Los meses marcados con * se registraron en el campo Esfuerzo Analista.' : ''}`));
    out.push(tabla(
      [['Mes'], ['Horas planificadas', 1], ['Horas ejecutadas', 1], ['Saldo mensual', 1], ['Saldo acumulado', 1]],
      inf.planificacion.map((p) => [`${mesLabel(p.mes)}${p.fija ? ' *' : ''}`, fmtH(p.planificadas), fmtH(p.ejecutadas), conSigno(p.saldo), conSigno(p.acumulado)]),
      ['Total', fmtH(inf.planTotal.planificadas), fmtH(inf.planTotal.ejecutadas), conSigno(inf.planTotal.saldo), conSigno(inf.planTotal.acumulado)]));

    const critico = inf.prioridades.find((p) => p.nombre === CONFIG.prioridades.Highest);
    out.push(h('div', { class: 'dos' },
      h('div', {},
        h('h3', {}, 'Horas por tipo de ticket'),
        tabla([['Tipo de ticket'], ['Tickets', 1], ['Horas', 1], ['%', 1]],
          inf.tipos.map((t) => [t.nombre, t.tickets, fmtH(t.horas), fmtPct0(t.pct)]),
          ['Total', inf.ticketsTotal, fmtH(inf.horasTotal), inf.horasTotal ? '100%' : '—'])),
      h('div', {},
        h('h3', {}, 'Horas por prioridad'),
        tabla([['Prioridad'], ['Horas', 1], ['%', 1]], inf.prioridades.map((p) => [p.nombre, fmtH(p.horas), fmtPct0(p.pct)])),
        h('p', { class: 'nota-sec', style: 'margin-top:8px' },
          'Críticos: prioridad Máxima (Highest), problemas en producción que bloquean la operación.',
          critico && !critico.horas ? ` En ${MESES[Number(r.mes.slice(5, 7)) - 1]} no hubo horas en tickets críticos.` : ''))));

    const ej = inf.ejercicio;
    if (ej) {
      const y0 = Number(ej.desde.slice(0, 4));
      out.push(h('h3', {}, `Tickets cerrados en el ejercicio ${y0}/${y0 + 1}`));
      out.push(tabla([['#'], ...ej.filas.map((f) => [f.corto, 1])], [['Cerrados', ...ej.filas.map((f) => (f.tickets == null ? '' : f.tickets))]]));
      out.push(h('p', { class: 'nota-sec', style: 'margin-top:8px' },
        `Total del ejercicio a la fecha: ${tk(ej.total)} cerrados. Se cuentan los tickets que el equipo pasó a ${CONFIG.estadosCerrado.join(' o ')}, en el mes de su resolución.`));
    }

    // ---- Detalle ----
    out.push(h('h2', {}, 'Detalle por persona y ticket'));
    const gente = [...new Set(r.detalle.map((t) => t.persona))].sort((a, b) => a.localeCompare(b));
    if (!gente.includes(estado.persona)) estado.persona = '';
    const filas = r.detalle.filter((t) => !estado.persona || t.persona === estado.persona);
    const totalFiltro = Math.round(filas.reduce((s, t) => s + t.segundos, 0) / 36) / 100;
    out.push(h('div', { class: 'herr' },
      h('select', { 'aria-label': 'Persona', onchange: (e) => { estado.persona = e.target.value; pintar(); } },
        h('option', { value: '' }, 'Todas las personas'),
        gente.map((g) => h('option', { value: g, selected: g === estado.persona ? '' : null }, g))),
      h('span', { class: 'valor' }, `Total: ${fmtH(totalFiltro)} h`)));
    out.push(h('div', { class: 'caja' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Persona'), h('th', {}, 'Ticket'), h('th', {}, 'Resumen'), h('th', {}, 'Estado'), h('th', { class: 'n' }, 'Registros'), h('th', { class: 'n' }, 'Horas'))),
      h('tbody', {}, filas.length ? filas.map((t) => h('tr', {},
        h('td', {}, t.persona),
        h('td', {}, h('a', { href: `/browse/${encodeURIComponent(t.key)}`, target: '_blank', rel: 'noopener' }, t.key)),
        h('td', {}, t.resumen),
        h('td', {}, t.estado),
        h('td', { class: 'n' }, t.registros),
        h('td', { class: 'n' }, fmtH(t.horas))))
        : h('tr', {}, h('td', { colspan: '6' }, 'Sin horas cargadas en este mes.'))))));

    const libres = r.dias.libres;
    out.push(h('div', { class: 'pie' },
      h('strong', {}, 'Días sin trabajo del mes: '),
      libres.length ? h('ul', {}, libres.map((l) => h('li', {}, `${l.fecha.slice(8, 10)}/${l.fecha.slice(5, 7)} · ${l.motivo} — ${l.tipo}`))) : 'ninguno.',
      h('p', {}, `Se cuentan los registros de trabajo de ${CONFIG.equipo.map((e) => e.nombre).join(' y ')} en cualquier ticket del proyecto ${CONFIG.proyecto}, por el día trabajado. Para que un ticket sea visible, tiene que tener Nivel de seguridad = Proveedores.`)));
    return out;
  }

  function tarjeta(etiqueta, numero, nota, clase) {
    return h('div', { class: 'tarjeta' },
      h('div', { class: 'et' }, etiqueta),
      h('div', { class: `num ${clase || ''}` }, numero),
      h('div', { class: 'nota' }, nota));
  }
})();
