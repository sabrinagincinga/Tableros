// ==UserScript==
// @name         Horas Enta · Soporte Capsa
// @namespace    https://github.com/sabrinagincinga/jira-dashboard
// @version      1.1.0
// @description  Control mensual de horas de la célula de soporte Enta en Jira SCA. Lee Jira con tu propia sesión.
// @author       Sabrina Incinga
// @match        https://grupocapsa.atlassian.net/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @connect      api.argentinadatos.com
// @updateURL    https://raw.githubusercontent.com/sabrinagincinga/jira-dashboard/main/horas-enta.user.js
// @downloadURL  https://raw.githubusercontent.com/sabrinagincinga/jira-dashboard/main/horas-enta.user.js
// ==/UserScript==

(function () {
  'use strict';

  // ===================== Configuración (se edita acá) =====================
  const CONFIG = {
    proyecto: 'SCA',
    proveedor: 'Enta Consulting',
    horasPorDia: 8,
    horasPlanificadasMes: 320, // lo negociado con el cliente, fijo
    // Equipo con objetivo, por nombre visible en Jira.
    equipo: ['Cynthia Aguilera', 'Natalia Parrello'],
    // Feriados nacionales y días no laborables puente: se bajan de ArgentinaDatos
    // (https://api.argentinadatos.com/v1/feriados/AAAA), que replica el calendario oficial.
    // Se guardan en Tampermonkey y se vuelven a pedir cada 7 días; si la API no responde, se usa lo guardado.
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

  // ===================== Cálculos (sin pantalla) =====================
  const pad = (n) => String(n).padStart(2, '0');
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  function mesLabel(mes) {
    const [y, m] = mes.split('-').map(Number);
    const s = MESES[m - 1];
    return `${s.charAt(0).toUpperCase()}${s.slice(1)} ${y}`;
  }

  function mesActual(now = Date.now()) {
    return new Date(now - 3 * 3600000).toISOString().slice(0, 7); // hora de Buenos Aires
  }

  function mesesHacia(mes, cantidad) {
    let [y, m] = mes.split('-').map(Number);
    const out = [];
    for (let i = 0; i < cantidad; i++) {
      out.push(`${y}-${pad(m)}`);
      m -= 1;
      if (m < 1) { m = 12; y -= 1; }
    }
    return out;
  }

  function rangoMes(mes) {
    const [y, m] = mes.split('-').map(Number);
    const ini = `${mes}-01`;
    const fin = m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`;
    return {
      ini,
      fin,
      iniMs: Date.parse(`${ini}T00:00:00-03:00`),
      finMs: Date.parse(`${fin}T00:00:00-03:00`),
    };
  }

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

  // registros: [{ key, resumen, estado, autor, started, segundos, id }]
  // feriados: { nacionales: [...] | null, desdeCache: bool }
  function resumir(registros, mes, cfg, feriados) {
    const vistos = new Set();
    const personas = new Map();
    const detalle = new Map();
    let equipoSeg = 0;
    for (const r of registros) {
      if (!r.started || r.started.slice(0, 7) !== mes) continue;
      const idUnico = `${r.key}|${r.id}`;
      if (vistos.has(idUnico)) continue;
      vistos.add(idUnico);
      const p = personas.get(r.autor) || { nombre: r.autor, segundos: 0, registros: 0, equipo: cfg.equipo.includes(r.autor) };
      p.segundos += r.segundos;
      p.registros += 1;
      personas.set(r.autor, p);
      if (p.equipo) equipoSeg += r.segundos;
      const k = `${r.autor}|${r.key}`;
      const t = detalle.get(k) || { persona: r.autor, key: r.key, resumen: r.resumen, estado: r.estado, registros: 0, segundos: 0 };
      t.registros += 1;
      t.segundos += r.segundos;
      detalle.set(k, t);
    }
    for (const nombre of cfg.equipo) {
      if (!personas.has(nombre)) personas.set(nombre, { nombre, segundos: 0, registros: 0, equipo: true });
    }
    const nacionales = feriados && feriados.nacionales;
    const dias = diasHabiles(mes, diasLibres(nacionales, cfg), Array.isArray(nacionales));
    dias.desdeCache = Boolean(feriados && feriados.desdeCache);
    const objetivoPersona = dias.n * cfg.horasPorDia;
    const horas = (s) => Math.round(s / 36) / 100;
    const listaPersonas = [...personas.values()]
      .map((p) => ({ ...p, horas: horas(p.segundos), objetivo: p.equipo ? objetivoPersona : null }))
      .sort((a, b) => (b.equipo - a.equipo) || b.horas - a.horas || a.nombre.localeCompare(b.nombre));
    const equipoHoras = horas(equipoSeg);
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
        .map((t) => ({ ...t, horas: horas(t.segundos) }))
        .sort((a, b) => a.persona.localeCompare(b.persona) || b.horas - a.horas),
    };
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

  async function buscarTickets(mes, cfg) {
    const { ini, fin } = rangoMes(mes);
    const jql = `project = ${cfg.proyecto} AND "Proveedor:[Dropdown]" = "${cfg.proveedor}" `
      + `AND worklogDate >= "${ini}" AND worklogDate < "${fin}" ORDER BY key DESC`;
    const out = [];
    let token = null;
    for (let page = 0; page < 50; page++) {
      const p = new URLSearchParams({ jql, fields: 'summary,status', maxResults: '100' });
      if (token) p.set('nextPageToken', token);
      const d = await getJSON(`/rest/api/3/search/jql?${p}`);
      out.push(...(d.issues || []));
      token = d.nextPageToken && d.isLast !== true ? d.nextPageToken : null;
      if (!token) break;
    }
    return out;
  }

  async function worklogsDe(key, mes) {
    const { iniMs, finMs } = rangoMes(mes);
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

  async function leerMes(mes, cfg, onAvance) {
    const tickets = await buscarTickets(mes, cfg);
    const listas = await enParalelo(tickets, cfg.llamadasEnParalelo, (t) => worklogsDe(t.key, mes), onAvance);
    const registros = [];
    tickets.forEach((t, i) => {
      for (const w of listas[i]) {
        registros.push({
          id: String(w.id),
          key: t.key,
          resumen: (t.fields && t.fields.summary) || '',
          estado: (t.fields && t.fields.status && t.fields.status.name) || '',
          autor: (w.author && w.author.displayName) || 'Sin autor',
          started: w.started || '',
          segundos: Number(w.timeSpentSeconds) || 0,
        });
      }
    });
    return { tickets: tickets.length, registros };
  }

  // Para pruebas fuera del navegador.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { CONFIG, mesLabel, mesActual, mesesHacia, rangoMes, diasLibres, diasHabiles, resumir, leerMes, feriadosDe };
  }
  if (typeof document === 'undefined') return;

  // ===================== Pantalla =====================
  const fmtH = (v) => (v == null ? '—' : v.toLocaleString('es-AR', { maximumFractionDigits: 2 }));
  const fmtPct = (v) => (v == null ? '—' : `${(v * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })}%`);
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
    h2 { font-size: 15px; margin: 20px 0 8px; }
    .fila { display: grid; grid-template-columns: 160px 1fr 210px; gap: 12px; align-items: center; margin: 8px 0; }
    .barra { position: relative; height: 16px; background: #f1f2f4; border-radius: 4px; }
    .barra .lleno { position: absolute; left: 0; top: 0; bottom: 0; background: #0c66e4; border-radius: 4px; }
    .barra .lleno.otro { background: #8590a2; }
    .barra .meta { position: absolute; top: -4px; bottom: -4px; width: 2px; background: #172b4d; }
    .fila .valor { font-size: 12px; color: #44546f; font-variant-numeric: tabular-nums; }
    .herr { display: flex; gap: 10px; align-items: center; margin-bottom: 6px; }
    .caja { max-height: 420px; overflow: auto; border: 1px solid #dcdfe4; border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
    th { position: sticky; top: 0; background: #f7f8f9; text-align: left; font-weight: 600; color: #44546f; }
    th, td { padding: 6px 10px; border-bottom: 1px solid #ebecf0; vertical-align: top; }
    td.n, th.n { text-align: right; white-space: nowrap; }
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
    estado.progreso = 'Buscando tickets con horas del mes…';
    pintar();
    try {
      const [datos, feriados] = await Promise.all([
        leerMes(mes, CONFIG, (hechos, total) => {
          estado.progreso = `Leyendo registros de horas: ${hechos} de ${total} tickets…`;
          const el = raiz.querySelector('.estado');
          if (el) el.textContent = estado.progreso;
        }),
        feriadosDe(Number(mes.slice(0, 4)), CONFIG, forzar),
      ]);
      estado.cache.set(mes, { ...datos, feriados, leido: new Date() });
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
      partes.push(h('div', { class: 'estado' },
        `Leído a las ${datos.leido.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })} · ${datos.tickets} ${datos.tickets === 1 ? 'ticket' : 'tickets'} · ${datos.registros.filter((r) => r.started.slice(0, 7) === estado.mes).length} registros del mes`));
    } else {
      partes.push(h('div', { class: 'estado' }));
    }
    if (estado.error) partes.push(h('div', { class: 'error' }, `No se pudieron leer las horas. ${estado.error}`));
    if (datos && !estado.cargando) partes.push(...cuerpo(resumir(datos.registros, estado.mes, CONFIG, datos.feriados), datos.feriados));

    const fondo = h('div', { class: 'fondo', onclick: (e) => { if (e.target === fondo) cerrar(); } },
      h('div', { class: 'panel', role: 'dialog', 'aria-label': 'Horas Enta' }, partes));
    contenedor.replaceChildren(fondo);
  }

  function cuerpo(r, feriados) {
    const out = [];
    const motivo = feriados && feriados.error ? ` (${feriados.error})` : '';
    if (!r.dias.conLista) {
      out.push(h('div', { class: 'aviso' },
        `No se pudo bajar el calendario de feriados de ${r.mes.slice(0, 4)}${motivo}. El objetivo cuenta de lunes a viernes, menos los días agregados a mano en la configuración.`));
    } else if (r.dias.desdeCache) {
      out.push(h('div', { class: 'aviso' },
        `La API de feriados no respondió${motivo}: se usó la última copia guardada del calendario.`));
    }
    const claseSaldo = r.saldo > 0 ? 'pos' : r.saldo < 0 ? 'neg' : '';
    out.push(h('div', { class: 'tarjetas' },
      tarjeta('Horas del equipo', fmtH(r.equipoHoras), CONFIG.equipo.join(' y ')),
      tarjeta('Objetivo interno', fmtH(r.objetivoEquipo), `${r.dias.n} días hábiles × ${CONFIG.horasPorDia} h × ${CONFIG.equipo.length}`),
      tarjeta('Cumplimiento', fmtPct(r.cumplimiento), 'Horas del equipo sobre el objetivo'),
      tarjeta('Contra lo planificado', conSigno(r.saldo), `${fmtH(r.equipoHoras)} de ${fmtH(r.planificadas)} h negociadas`, claseSaldo)));

    out.push(h('h2', {}, 'Por persona'));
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
      h('p', {}, 'Para que las horas de un ticket aparezcan acá, el ticket tiene que tener Proveedor = Enta Consulting y Nivel de seguridad = Proveedores. Se cuentan los registros de trabajo por su autor y por el día trabajado.')));
    return out;
  }

  function tarjeta(etiqueta, numero, nota, clase) {
    return h('div', { class: 'tarjeta' },
      h('div', { class: 'et' }, etiqueta),
      h('div', { class: `num ${clase || ''}` }, numero),
      h('div', { class: 'nota' }, nota));
  }
})();
