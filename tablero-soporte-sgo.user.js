// ==UserScript==
// @name         Tablero Soporte SGO
// @namespace    enta.capsa.soporte
// @version      1.3.0
// @description  Tablero de soporte en Azure DevOps con columnas armadas a partir de queries incluidas en el script, en vivo con tu sesión.
// @match        https://grupocapsa.visualstudio.com/*
// @match        https://dev.azure.com/grupocapsa/*
// @run-at       document-idle
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/sabrinagincinga/Tableros/main/tablero-soporte-sgo.user.js
// @downloadURL  https://raw.githubusercontent.com/sabrinagincinga/Tableros/main/tablero-soporte-sgo.user.js
// ==/UserScript==

(function () {
  'use strict';

  // ---------- Configuración ----------
  const PENDIENTES = ['Pendientes', 'Pendientes migración'];

  const CONFIG = {
    proyecto: 'SGO',                 // proyecto desde el que se corren las queries
    // Queries (WIQL) que alimentan las columnas. Van escritas acá para que el tablero no dependa de
    // queries guardadas en la cuenta de nadie: cada persona las corre con su propia sesión.
    queries: {
    "Triage": [
      "select [System.Id] from WorkItems",
      "where [System.TeamProject] in ('Proyectos SVN', 'SGO', 'PartesCalientes', 'SGP3.0', 'ConsolaSeguridadWeb', 'Tubulares', 'SistemadeCuadrillas')",
      "and not [System.AreaPath] under 'SGO\\Migracion'",
      "and not [System.AreaPath] under 'PartesCalientes\\Mapros'",
      "and [System.Tags] contains 'TRIAGE'",
    ].join(' '),
    "Pendientes": [
      "select [System.Id] from WorkItems",
      "where [System.WorkItemType] in ('Product Backlog Item', 'Bug', 'Task', 'Feature')",
      "and [System.State] in ('In Progress', 'New', 'To Do', 'Code Review', 'Active')",
      "and [System.TeamProject] in ('Proyectos SVN', 'SGO', 'PartesCalientes', 'SGP3.0', 'ConsolaSeguridadWeb', 'Tubulares', 'SistemadeCuadrillas', 'InterfacesSGO')",
      "and not [System.AreaPath] under 'SGO\\Migracion'",
      "and not [System.AreaPath] under 'PartesCalientes\\Mapros'",
      "and [System.CreatedBy] <> 'Claudio Caceres'",
      "and not [System.Tags] contains 'REGISTRO_HORAS'",
      "and not [System.Tags] contains 'TRIAGE'",
      "and not [System.Tags] contains 'GestionEnergia'",
      "and not [System.Tags] contains 'MIGRACION'",
      "and not [System.AssignedTo] in ('Felipe Vidal', 'Marcelo Moyano', 'Romina Bertini', 'Ezequiel Silvestre', 'Hernan Zurita', 'Mauro Gonzalez')",
      "and [System.CreatedDate] >= '2017-12-31T00:00:00.0000000'",
      "order by [Microsoft.VSTS.Common.Priority], [Microsoft.VSTS.Common.Severity], [Microsoft.VSTS.Common.BusinessValue], [System.WorkItemType], [System.Id]",
    ].join(' '),
    "Pendientes migración": [
      "select [System.Id] from WorkItems",
      "where [System.WorkItemType] in ('Product Backlog Item', 'Bug', 'Task', 'Feature')",
      "and [System.State] in ('In Progress', 'New', 'To Do', 'Code Review')",
      "and [System.TeamProject] in ('Proyectos SVN', 'SGO', 'PartesCalientes', 'SGP3.0', 'ConsolaSeguridadWeb', 'Tubulares', 'SistemadeCuadrillas')",
      "and not [System.AreaPath] under 'SGO\\Migracion'",
      "and not [System.AreaPath] under 'PartesCalientes\\Mapros'",
      "and [System.CreatedBy] <> 'Claudio Caceres'",
      "and not [System.Tags] contains 'REGISTRO_HORAS'",
      "and not [System.Tags] contains 'TRIAGE'",
      "and [System.Tags] contains 'MIGRACION'",
      "order by [Microsoft.VSTS.Common.Priority], [Microsoft.VSTS.Common.Severity], [Microsoft.VSTS.Common.BusinessValue], [System.WorkItemType], [System.Id]",
    ].join(' '),
    "Commiteados": [
      "select [System.Id] from WorkItems",
      "where [System.WorkItemType] <> ''",
      "and [System.State] = 'Committed'",
      "and [System.TeamProject] in ('SGO', 'SGP3.0', 'ConsolaSeguridadWeb', 'SistemadeCuadrillas')",
      "and not [System.AreaPath] under 'SGO\\Migracion'",
      "and not [System.Tags] contains 'GestionEnergia'",
      "order by [System.AssignedTo]",
    ].join(' '),
    "Bloqueados": [
      "select [System.Id] from WorkItems",
      "where [System.WorkItemType] <> ''",
      "and [System.State] = 'Blocked'",
      "and [System.TeamProject] in ('SGO', 'SGP3.0', 'ConsolaSeguridadWeb', 'SistemadeCuadrillas')",
      "and not [System.AreaPath] under 'SGO\\Migracion'",
      "and not [System.Tags] contains 'GestionEnergia'",
      "order by [System.TeamProject], [System.Id]",
    ].join(' '),
    "Aprobados": [
      "select [System.Id] from WorkItems",
      "where [System.WorkItemType] <> ''",
      "and [System.State] = 'Approved'",
      "and [System.TeamProject] in ('SGO', 'SGP3.0', 'ConsolaSeguridadWeb', 'SistemadeCuadrillas')",
      "and not [System.AreaPath] under 'SGO\\Migracion'",
      "and not [System.Tags] contains 'GestionEnergia'",
      "order by [System.TeamProject], [System.Id]",
    ].join(' '),
    "En Master": [
      "select [System.Id] from WorkItems",
      "where [System.WorkItemType] <> ''",
      "and [System.State] = 'In Master'",
      "and [System.TeamProject] in ('SGO', 'SGP3.0', 'ConsolaSeguridadWeb', 'SistemadeCuadrillas')",
      "and not [System.AreaPath] under 'SGO\\Migracion'",
      "and not [System.Tags] contains 'GestionEnergia'",
      "order by [System.ChangedDate]",
    ].join(' '),
    },
    // Columnas, en este orden:
    //  - un texto = una query de `queries`, por su nombre.
    //  - un objeto = columna armada: junta los work items de las queries de `de`
    //    y se queda con los que están en alguno de los `estados`.
    //    Lo que esas queries traigan en un estado que no cae en ninguna de sus columnas
    //    va a una columna "Otros estados", que solo aparece si hay algo.
    // Lista vacía [] = todas las queries, en su orden.
    columnas: [
      'Triage',
      { nombre: 'New', de: PENDIENTES, estados: ['New', 'To Do'] },
      { nombre: 'In Progress', de: PENDIENTES, estados: ['In Progress'] },
      { nombre: 'Code Review', de: PENDIENTES, estados: ['Code Review'] },
      'Commiteados',
      'Bloqueados',
      'Aprobados',
      'En Master',
    ],
    tagMigracion: 'MIGRACION',       // tag que usa el filtro de migración
    autoActualizarMin: 5,            // refresco automático mientras el tablero está abierto (0 = apagado)
    atajo: { alt: true, shift: true, key: 'T' }, // Alt+Shift+T abre/cierra
  };

  const BASE = location.hostname === 'dev.azure.com' ? location.origin + '/grupocapsa' : location.origin;
  const API = 'api-version=7.0';
  const FIELDS = [
    'System.Id', 'System.Title', 'System.State', 'System.AssignedTo', 'System.WorkItemType',
    'Microsoft.VSTS.Common.Priority', 'System.TeamProject', 'System.Tags', 'System.ChangedDate',
  ];
  const LS_KEY = 'tableroSoporteFiltros';
  const FILTROS_VACIOS = { q: '', asignado: '', migracion: '', proyecto: '', tipo: '', estado: '', ocultarVacias: false };
  const norm = (s) => String(s == null ? '' : s).trim().toLowerCase();

  // ---------- Estado ----------
  let datos = null;        // { defs, fuentes: Map, items: Map, at: Date }
  let cargando = false;
  let error = null;
  let timer = null;
  let abierto = false;
  let filtros = leerFiltros();
  let ui = null;

  function leerFiltros() {
    try { return Object.assign({}, FILTROS_VACIOS, JSON.parse(localStorage.getItem(LS_KEY) || '{}')); }
    catch (e) { return Object.assign({}, FILTROS_VACIOS); }
  }
  function guardarFiltros() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(filtros)); } catch (e) { /* sin storage, no pasa nada */ }
  }

  // ---------- API de Azure DevOps (con tu sesión) ----------
  async function api(path, opts) {
    const o = opts || {};
    const res = await fetch(BASE + path, {
      method: o.method || 'GET',
      credentials: 'include',
      headers: o.body ? { 'Accept': 'application/json', 'Content-Type': 'application/json' } : { 'Accept': 'application/json' },
      body: o.body,
    });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('json')) throw new Error('La sesión de DevOps venció. Recargá la página e iniciá sesión de nuevo.');
    const json = await res.json();
    if (!res.ok) throw new Error(json && json.message ? json.message : 'Error ' + res.status);
    return json;
  }

  async function cargar() {
    const proj = encodeURIComponent(CONFIG.proyecto);
    const todas = Object.keys(CONFIG.queries);

    const defs = CONFIG.columnas && CONFIG.columnas.length ? CONFIG.columnas : todas;
    const nombres = Array.from(new Set(defs.flatMap((c) => (typeof c === 'string' ? [c] : c.de)).map(norm)));

    // Corre cada query una sola vez, aunque alimente varias columnas.
    const fuentes = new Map();
    await Promise.all(nombres.map(async (n) => {
      const nombre = todas.find((x) => norm(x) === n);
      if (!nombre) {
        fuentes.set(n, { nombre: n, wiql: null, ids: [], error: 'no está en CONFIG.queries (revisá el nombre en la configuración)' });
        return;
      }
      const wiql = CONFIG.queries[nombre];
      try {
        const r = await api(`/${proj}/_apis/wit/wiql?${API}`, { method: 'POST', body: JSON.stringify({ query: wiql }) });
        let ids;
        if (r.workItems) ids = r.workItems.map((w) => w.id);
        else ids = Array.from(new Set((r.workItemRelations || []).map((x) => x.target && x.target.id).filter(Boolean)));
        fuentes.set(n, { nombre, wiql, ids, error: null });
      } catch (e) {
        fuentes.set(n, { nombre, wiql, ids: [], error: e.message });
      }
    }));

    const todos = Array.from(new Set(Array.from(fuentes.values()).flatMap((f) => f.ids)));
    const items = new Map();
    const lotes = [];
    for (let i = 0; i < todos.length; i += 200) lotes.push(todos.slice(i, i + 200));
    await Promise.all(lotes.map(async (ids) => {
      const r = await api(`/_apis/wit/workitemsbatch?${API}`, {
        method: 'POST',
        body: JSON.stringify({ ids, fields: FIELDS, errorPolicy: 'Omit' }),
      });
      for (const w of r.value || []) {
        if (!w || !w.fields) continue;
        const f = w.fields;
        items.set(w.id, {
          id: w.id,
          titulo: f['System.Title'] || '',
          estado: f['System.State'] || '',
          asignado: (f['System.AssignedTo'] && f['System.AssignedTo'].displayName) || '',
          tipo: f['System.WorkItemType'] || '',
          prioridad: f['Microsoft.VSTS.Common.Priority'] != null ? String(f['Microsoft.VSTS.Common.Priority']) : '',
          proyecto: f['System.TeamProject'] || '',
          tags: (f['System.Tags'] || '').split(';').map((t) => t.trim()).filter(Boolean),
          modificado: f['System.ChangedDate'] || '',
        });
      }
    }));

    return { defs, fuentes, items, at: new Date() };
  }

  // Arma las columnas a partir de la configuración y lo que devolvieron las queries.
  function armarColumnas(d) {
    const cols = [];
    const grupos = new Map();
    for (const def of d.defs) {
      if (typeof def === 'string') {
        const f = d.fuentes.get(norm(def));
        cols.push({ nombre: f.nombre, wiql: f.wiql, ids: f.ids, error: f.error });
        continue;
      }
      const fs = def.de.map((n) => d.fuentes.get(norm(n)));
      const union = Array.from(new Set(fs.flatMap((f) => f.ids)));
      const estados = new Set(def.estados.map(norm));
      const ids = union.filter((id) => { const it = d.items.get(id); return it && estados.has(norm(it.estado)); });
      const errores = fs.filter((f) => f.error).map((f) => f.nombre + ': ' + f.error);
      const sub = fs.map((f) => f.nombre).join(' + ');
      const key = fs.map((f) => norm(f.nombre)).sort().join('|');
      let g = grupos.get(key);
      if (!g) { g = { union, sub, cubiertos: new Set() }; grupos.set(key, g); }
      def.estados.forEach((s) => g.cubiertos.add(norm(s)));
      g.pos = cols.length;
      cols.push({ nombre: def.nombre, sub, ids, error: errores.join(' · ') || null });
    }
    const extras = [];
    for (const g of grupos.values()) {
      const resto = g.union.filter((id) => { const it = d.items.get(id); return it && !g.cubiertos.has(norm(it.estado)); });
      if (resto.length) extras.push({ pos: g.pos + 1, col: { nombre: 'Otros estados', sub: g.sub, ids: resto, error: null } });
    }
    extras.sort((a, b) => b.pos - a.pos).forEach((x) => cols.splice(x.pos, 0, x.col));
    return cols;
  }

  async function actualizar() {
    if (cargando) return;
    cargando = true; error = null; render();
    try { datos = await cargar(); }
    catch (e) { error = e.message || String(e); }
    finally { cargando = false; render(); }
  }

  // ---------- DOM helpers ----------
  function h(tag, props, ...hijos) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.setAttribute('style', v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of hijos.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }

  const TIPO_CORTO = { 'Product Backlog Item': 'PBI', 'User Story': 'US' };
  const colorEstado = (s) => {
    if (s === 'Blocked') return 'var(--bad)';
    if (['In Progress', 'Code Review', 'To Do', 'Active', 'Doing'].includes(s)) return 'var(--warn)';
    if (['In Master', 'Done', 'Closed', 'Resolved'].includes(s)) return 'var(--ok)';
    if (s === 'New') return 'var(--muted)';
    return 'var(--accent)';
  };
  const fecha = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  };
  const hora = (d) => d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  const urlItem = (it) => `${BASE}/${encodeURIComponent(it.proyecto)}/_workitems/edit/${it.id}`;
  const urlQuery = (wiql) => `${BASE}/${encodeURIComponent(CONFIG.proyecto)}/_queries/query/?wiql=${encodeURIComponent(wiql)}`;
  const tieneMigracion = (it) => it.tags.some((t) => norm(t) === norm(CONFIG.tagMigracion));

  const hayFiltros = () => !!(filtros.q || filtros.asignado || filtros.migracion || filtros.proyecto || filtros.tipo || filtros.estado);
  function pasa(it) {
    if (filtros.asignado && (filtros.asignado === '__vacio__' ? it.asignado : it.asignado !== filtros.asignado)) return false;
    if (filtros.migracion === 'con' && !tieneMigracion(it)) return false;
    if (filtros.migracion === 'sin' && tieneMigracion(it)) return false;
    if (filtros.proyecto && it.proyecto !== filtros.proyecto) return false;
    if (filtros.tipo && it.tipo !== filtros.tipo) return false;
    if (filtros.estado && it.estado !== filtros.estado) return false;
    if (filtros.q) {
      const txt = (it.id + ' ' + it.titulo + ' ' + it.tags.join(' ') + ' ' + it.asignado).toLowerCase();
      if (!txt.includes(filtros.q.toLowerCase())) return false;
    }
    return true;
  }

  // ---------- Estilos ----------
  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  .wrap {
    --bg: #faf9f8; --panel: #ffffff; --card: #ffffff; --fg: #201f1e; --muted: #605e5c; --line: #e1dfdd;
    --accent: #0078d4; --bad: #d13438; --warn: #ca5010; --ok: #107c10; --shadow: 0 2px 8px rgba(0,0,0,.14);
    font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", sans-serif;
    font-size: 14px; color: var(--fg); line-height: 1.4;
  }
  @media (prefers-color-scheme: dark) {
    .wrap { --bg: #1b1a19; --panel: #252423; --card: #2d2c2b; --fg: #f3f2f1; --muted: #a19f9d; --line: #3b3a39;
      --accent: #2899f5; --bad: #f1707b; --warn: #f7a35c; --ok: #6bb700; --shadow: 0 2px 10px rgba(0,0,0,.5); }
  }
  .fab {
    position: fixed; right: 18px; bottom: 18px; z-index: 2147483000;
    background: var(--accent); color: #fff; border: 0; border-radius: 999px; padding: 8px 14px;
    font: inherit; font-weight: 600; cursor: pointer; box-shadow: var(--shadow); opacity: .85;
  }
  .fab:hover { opacity: 1; }
  .ov { position: fixed; inset: 0; z-index: 2147483001; background: var(--bg); display: flex; flex-direction: column; }
  .ov[hidden] { display: none; }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 20px; border-bottom: 1px solid var(--line); background: var(--panel); }
  .tt h1 { font-size: 18px; font-weight: 600; margin: 0; }
  .sub { color: var(--muted); font-size: 12px; }
  .acts { display: flex; gap: 8px; }
  button.b { font: inherit; font-size: 13px; color: var(--fg); background: transparent; border: 1px solid var(--line); border-radius: 4px; padding: 5px 12px; cursor: pointer; }
  button.b:hover { border-color: var(--muted); }
  button.b[disabled] { opacity: .5; cursor: default; }
  .filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px 20px; border-bottom: 1px solid var(--line); background: var(--panel); }
  .filters input[type=search], .filters select {
    font: inherit; font-size: 13px; color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 4px; padding: 5px 8px; min-width: 0;
  }
  .filters input[type=search] { flex: 1 1 240px; }
  .filters select { flex: 0 1 190px; }
  .chk { display: inline-flex; gap: 6px; align-items: center; color: var(--muted); font-size: 13px; cursor: pointer; }
  .summary { padding: 8px 20px 0; color: var(--muted); font-size: 12px; }
  .summary b { color: var(--fg); font-weight: 600; }
  .board { flex: 1; display: flex; gap: 12px; overflow: auto; padding: 12px 20px 20px; align-items: flex-start; }
  .board.refreshing { opacity: .55; }
  .msg { margin: 40px auto; color: var(--muted); text-align: center; max-width: 520px; }
  .msg.err { color: var(--bad); }
  .col { flex: 0 0 290px; display: flex; flex-direction: column; max-height: 100%; background: var(--panel); border: 1px solid var(--line); border-radius: 6px; }
  .colhead { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; padding: 10px 12px 8px; border-bottom: 1px solid var(--line); }
  .colname { font-weight: 600; min-width: 0; }
  .colhead a { color: var(--fg); text-decoration: none; }
  .colhead a:hover { text-decoration: underline; }
  .colsub { color: var(--muted); font-size: 11px; font-weight: 400; }
  .count { font-size: 18px; font-variant-numeric: tabular-nums; color: var(--fg); white-space: nowrap; }
  .count small { color: var(--muted); font-size: 12px; }
  .colbody { overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 8px; }
  .empty { color: var(--muted); font-size: 12px; text-align: center; padding: 8px; }
  .empty.err { color: var(--bad); }
  .card { background: var(--card); border: 1px solid var(--line); border-left: 3px solid var(--st); border-radius: 4px; padding: 8px 10px; display: flex; flex-direction: column; gap: 5px; }
  .ctop { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .ctop a { color: var(--accent); font-weight: 600; text-decoration: none; }
  .ctop a:hover { text-decoration: underline; }
  .ctitle { margin: 0; overflow-wrap: anywhere; }
  .cfoot { display: flex; flex-wrap: wrap; gap: 3px 8px; align-items: center; font-size: 12px; color: var(--muted); }
  .st { display: inline-flex; align-items: center; gap: 5px; color: var(--fg); }
  .st::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--st); }
  .p1 { color: var(--bad); font-weight: 600; }
  .tag { border: 1px solid var(--line); border-radius: 999px; padding: 0 6px; }
  .who { flex-basis: 100%; }
  `;

  // ---------- UI ----------
  function montar() {
    const host = h('div', { id: 'tablero-soporte-host' });
    const root = host.attachShadow({ mode: 'open' });
    const wrap = h('div', { class: 'wrap' });
    root.append(h('style', { text: CSS }), wrap);

    const fab = h('button', { class: 'fab', title: 'Abrir tablero (Alt+Shift+T)', onclick: () => alternar(true) }, 'Tablero');

    const upd = h('span', { class: 'upd' });
    const btnAct = h('button', { class: 'b', onclick: actualizar }, 'Actualizar');
    const btnCerrar = h('button', { class: 'b', title: 'Cerrar (Esc)', onclick: () => alternar(false) }, 'Cerrar');
    const top = h('header', { class: 'top' },
      h('div', { class: 'tt' }, h('h1', { text: 'Tablero Soporte' }), h('span', { class: 'sub' }, CONFIG.proyecto + ' · queries del tablero · ', upd)),
      h('div', { class: 'acts' }, btnAct, btnCerrar));

    const buscar = h('input', { type: 'search', placeholder: 'Buscar por ID, título, tag o persona', 'aria-label': 'Buscar' });
    buscar.value = filtros.q;
    buscar.addEventListener('input', () => { filtros.q = buscar.value.trim(); guardarFiltros(); renderBoard(); });
    const sel = {};
    const mkSel = (campo, label) => {
      const s = h('select', { 'aria-label': label });
      s.addEventListener('change', () => { filtros[campo] = s.value; guardarFiltros(); renderBoard(); });
      sel[campo] = { el: s, label };
      return s;
    };
    const tag = CONFIG.tagMigracion;
    const selMig = h('select', { 'aria-label': 'Tag ' + tag });
    selMig.append(new Option('Con y sin ' + tag, ''), new Option('Con tag ' + tag, 'con'), new Option('Sin tag ' + tag, 'sin'));
    selMig.value = filtros.migracion || '';
    selMig.addEventListener('change', () => { filtros.migracion = selMig.value; guardarFiltros(); renderBoard(); });

    const chkVac = h('input', { type: 'checkbox' });
    chkVac.checked = !!filtros.ocultarVacias;
    chkVac.addEventListener('change', () => { filtros.ocultarVacias = chkVac.checked; guardarFiltros(); renderBoard(); });
    const btnLimpiar = h('button', { class: 'b', onclick: () => {
      filtros = Object.assign({}, FILTROS_VACIOS, { ocultarVacias: filtros.ocultarVacias });
      buscar.value = ''; guardarFiltros(); render();
    } }, 'Limpiar filtros');
    const filtrosBar = h('div', { class: 'filters' },
      buscar,
      mkSel('asignado', 'Todas las personas'),
      selMig,
      mkSel('estado', 'Todos los estados'),
      mkSel('tipo', 'Todos los tipos'),
      mkSel('proyecto', 'Todos los proyectos'),
      h('label', { class: 'chk' }, chkVac, 'Ocultar columnas vacías'),
      btnLimpiar);

    const summary = h('div', { class: 'summary' });
    const board = h('main', { class: 'board' });
    const ov = h('div', { class: 'ov', hidden: true, role: 'dialog', 'aria-label': 'Tablero Soporte' }, top, filtrosBar, summary, board);

    wrap.append(fab, ov);
    document.body.append(host);
    ui = { host, fab, ov, upd, btnAct, sel, selMig, summary, board };
  }

  function llenarSelects() {
    ui.selMig.value = filtros.migracion || '';
    if (!datos) return;
    const items = Array.from(datos.items.values());
    for (const [campo, { el, label }] of Object.entries(ui.sel)) {
      const vals = Array.from(new Set(items.map((it) => it[campo] || ''))).sort((a, b) => a.localeCompare(b, 'es'));
      const opts = [new Option(label, '')].concat(vals.map((v) => new Option(v === '' ? '(sin asignar)' : v, v === '' ? '__vacio__' : v)));
      el.replaceChildren(...opts);
      el.value = filtros[campo] || '';
      if (el.value !== (filtros[campo] || '')) { filtros[campo] = ''; el.value = ''; }
    }
  }

  function tarjeta(it) {
    const card = h('article', { class: 'card', style: '--st:' + colorEstado(it.estado) });
    const foot = h('div', { class: 'cfoot' }, h('span', { class: 'st', text: it.estado }));
    if (it.prioridad) foot.append(h('span', { class: it.prioridad === '1' ? 'p1' : null, text: 'P' + it.prioridad }));
    if (it.modificado) foot.append(h('span', { text: 'mod. ' + fecha(it.modificado) }));
    it.tags.slice(0, 4).forEach((t) => foot.append(h('span', { class: 'tag', text: t })));
    foot.append(h('span', { class: 'who', text: it.asignado || 'Sin asignar' }));
    card.append(
      h('div', { class: 'ctop' },
        h('a', { href: urlItem(it), target: '_blank', rel: 'noopener', text: '#' + it.id }),
        h('span', { text: (TIPO_CORTO[it.tipo] || it.tipo) + ' · ' + it.proyecto })),
      h('p', { class: 'ctitle', text: it.titulo }),
      foot);
    return card;
  }

  function renderBoard() {
    const { board, summary } = ui;
    board.classList.toggle('refreshing', cargando && !!datos);
    if (error && !datos) { board.replaceChildren(h('div', { class: 'msg err', text: 'No se pudo cargar el tablero: ' + error })); summary.replaceChildren(); return; }
    if (!datos) { board.replaceChildren(h('div', { class: 'msg', text: 'Cargando queries…' })); summary.replaceChildren(); return; }

    const columnas = armarColumnas(datos);
    const filtrando = hayFiltros();
    const enTablero = new Set();
    const visiblesGlobal = new Set();
    const cols = [];
    for (const c of columnas) {
      const its = c.ids.map((id) => datos.items.get(id)).filter(Boolean);
      its.forEach((it) => enTablero.add(it.id));
      const vis = its.filter(pasa);
      vis.forEach((it) => visiblesGlobal.add(it.id));
      if (filtros.ocultarVacias && (filtrando ? vis.length === 0 : its.length === 0) && !c.error) continue;

      const count = h('span', { class: 'count' });
      if (filtrando) count.append(String(vis.length), h('small', { text: ' / ' + its.length }));
      else count.append(String(its.length));

      const body = h('div', { class: 'colbody' });
      if (c.error) body.append(h('div', { class: 'empty err', text: 'Error en la query: ' + c.error }));
      if (!its.length) { if (!c.error) body.append(h('div', { class: 'empty', text: 'No hay work items.' })); }
      else if (!vis.length) body.append(h('div', { class: 'empty', text: 'Nada coincide con los filtros.' }));
      else vis.forEach((it) => body.append(tarjeta(it)));

      const titulo = c.wiql
        ? h('a', { href: urlQuery(c.wiql), target: '_blank', rel: 'noopener', title: 'Abrir la query en DevOps', text: c.nombre })
        : h('span', { text: c.nombre });
      cols.push(h('section', { class: 'col' },
        h('div', { class: 'colhead' },
          h('div', { class: 'colname' }, titulo, c.sub ? h('div', { class: 'colsub', text: c.sub }) : null),
          count),
        body));
    }
    board.replaceChildren(...(cols.length ? cols : [h('div', { class: 'msg', text: 'No hay columnas para mostrar.' })]));

    const parts = [h('b', { text: String(enTablero.size) }), ' work items distintos en ', h('b', { text: String(columnas.length) }), ' columnas'];
    if (filtrando) parts.push(' · ', h('b', { text: String(visiblesGlobal.size) }), ' con los filtros');
    if (error) parts.push(h('span', { style: 'color:var(--bad)', text: ' · Falló la última actualización: ' + error }));
    summary.replaceChildren(...parts);
  }

  function render() {
    if (!ui) return;
    ui.btnAct.disabled = cargando;
    ui.btnAct.textContent = cargando ? 'Actualizando…' : 'Actualizar';
    ui.upd.textContent = datos ? 'actualizado ' + hora(datos.at) : '';
    llenarSelects();
    renderBoard();
  }

  // ---------- Abrir / cerrar ----------
  let overflowPrevio = '';
  function alternar(abrir) {
    const quiere = abrir == null ? !abierto : abrir;
    if (quiere === abierto) return;
    abierto = quiere;
    ui.ov.hidden = !abierto;
    ui.fab.hidden = abierto;
    if (abierto) {
      overflowPrevio = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      const viejo = !datos || (CONFIG.autoActualizarMin && Date.now() - datos.at > CONFIG.autoActualizarMin * 60000);
      render();
      if (viejo) actualizar();
      if (CONFIG.autoActualizarMin) timer = setInterval(actualizar, CONFIG.autoActualizarMin * 60000);
    } else {
      document.documentElement.style.overflow = overflowPrevio;
      clearInterval(timer); timer = null;
      if (/tablero/i.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
    }
  }

  document.addEventListener('keydown', (e) => {
    const a = CONFIG.atajo;
    if (e.altKey === a.alt && e.shiftKey === a.shift && e.key.toUpperCase() === a.key) { e.preventDefault(); alternar(); }
    else if (e.key === 'Escape' && abierto) { alternar(false); }
  });
  window.addEventListener('hashchange', () => { if (/tablero/i.test(location.hash)) alternar(true); });

  montar();
  if (/tablero/i.test(location.hash)) alternar(true);
})();