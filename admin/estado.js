// Pestaña "Estado" del panel Admin: filas, capacidad y salud de las APIs.
// Datos: RPC admin_estado_app() (SQL 035, sólo admins) + chequeos en vivo desde el navegador.
(function () {
  'use strict';

  var sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  var API_PING   = 'https://crf-central-mantenimiento-api.onrender.com/api/ping';
  var REFRESCO   = 5 * 60 * 1000;           // auto cada 5 minutos mientras la pestaña está abierta
  var HIST_KEY   = 'admin_estado_chequeos'; // historial de chequeos de este navegador (24 h)
  var LIMITES = {
    db_bytes: 500 * 1024 * 1024,  // Supabase Free: 500 MB por proyecto
    porteria_offline: 14000,      // Portería guarda todo en localStorage (~5 MB): ~14.000 registros
    reclamos_total: 10000,        // objetivo de capacidad definido para la auditoría
    reclamos_dia: 500             // objetivo de carga diaria definido para la auditoría
  };
  // Latencia (ms): hasta OK = verde, hasta LENTO = amarillo, más = rojo
  var LAT_OK = 1000, LAT_LENTO = 4000;

  var $ = function (id) { return document.getElementById(id); };
  var timer = null, cargando = false, DATOS = null;

  function esc(s) {
    var d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }
  function num(n) { return n == null ? '—' : Number(n).toLocaleString('es-AR'); }
  function mb(b) { return (b / 1024 / 1024).toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' MB'; }
  function kb(b) { return b < 1024 * 1024 ? Math.round(b / 1024) + ' KB' : mb(b); }
  function fecha(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) + ' ' +
      d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  }
  function hace(iso) {
    if (!iso) return 'sin datos';
    var min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (min < 1) return 'recién';
    if (min < 60) return 'hace ' + min + ' min';
    var h = Math.round(min / 60);
    if (h < 48) return 'hace ' + h + ' h';
    return 'hace ' + Math.round(h / 24) + ' días';
  }
  function badge(nivel, txt) {
    var cls = nivel === 'ok' ? 'badge-green' : nivel === 'warn' ? 'badge-amber' : 'badge-red';
    return '<span class="badge ' + cls + '">' + esc(txt) + '</span>';
  }
  function nivelPct(p) { return p < 0.6 ? 'ok' : p < 0.85 ? 'warn' : 'bad'; }

  /* ─── Chequeos en vivo ─── */
  async function medir(nombre, fn, timeoutMs) {
    var t0 = performance.now();
    try {
      var r = await Promise.race([
        fn(),
        new Promise(function (_, rej) { setTimeout(function () { rej(new Error('Sin respuesta en ' + (timeoutMs / 1000) + ' s')); }, timeoutMs); })
      ]);
      return { nombre: nombre, ok: r.ok, ms: Math.round(performance.now() - t0), detalle: r.detalle || '' };
    } catch (e) {
      return { nombre: nombre, ok: false, ms: Math.round(performance.now() - t0), detalle: e.message || String(e) };
    }
  }

  // Cada chequeo es una promesa independiente: la pantalla se pinta a medida que terminan.
  function chequeos() {
    return ([
      medir('Web (Vercel)', async function () {
        var r = await fetch('/', { method: 'HEAD', cache: 'no-store' });
        return { ok: r.ok, detalle: 'HTTP ' + r.status };
      }, 15000),
      medir('Base de datos (Supabase REST)', async function () {
        var r = await sb.rpc('es_admin');
        return { ok: !r.error, detalle: r.error ? r.error.message : 'Consulta OK' };
      }, 15000),
      medir('Autenticación (Supabase Auth)', async function () {
        var r = await sb.auth.getUser();
        return { ok: !r.error && !!(r.data && r.data.user), detalle: r.error ? r.error.message : 'Sesión válida' };
      }, 15000),
      medir('API Portería (Render)', async function () {
        var r = await fetch(API_PING, { cache: 'no-store' });
        var j = await r.json().catch(function () { return {}; });
        return { ok: r.ok && j.ok === true, detalle: j.ok ? 'Base ' + (j.db || 'ok') : (j.error || 'HTTP ' + r.status) };
      }, 60000) // Render Free se duerme a los 15 min: el primer pedido puede tardar ~50 s
    ]);
  }
  var NOMBRES_CH = ['Web (Vercel)', 'Base de datos (Supabase REST)', 'Autenticación (Supabase Auth)', 'API Portería (Render)'];

  function leerHist() {
    try { return JSON.parse(localStorage.getItem(HIST_KEY)) || []; } catch (e) { return []; }
  }
  function guardarHist(res) {
    var limite = Date.now() - 24 * 3600 * 1000;
    var h = leerHist().filter(function (x) { return x.t > limite; });
    h.push({ t: Date.now(), r: res.map(function (c) { return { n: c.nombre, ok: c.ok, ms: c.ms }; }) });
    try { localStorage.setItem(HIST_KEY, JSON.stringify(h.slice(-300))); } catch (e) {}
    return h;
  }

  /* ─── Gráficos (SVG propio, sin librerías) ─── */
  function barras(serie, titulo) {
    if (!serie || !serie.length) return '<p class="muted">Sin datos</p>';
    var W = 560, H = 150, pad = 22, max = Math.max(1, Math.max.apply(null, serie.map(function (d) { return d.n; })));
    var bw = (W - pad) / serie.length;
    var total = serie.reduce(function (a, d) { return a + d.n; }, 0);
    var svg = '<svg viewBox="0 0 ' + W + ' ' + (H + 24) + '" class="est-svg" role="img" aria-label="' + esc(titulo + ': ' + total + ' en 14 días') + '">';
    svg += '<line x1="' + pad + '" y1="' + H + '" x2="' + W + '" y2="' + H + '" class="est-eje"/>';
    svg += '<text x="0" y="12" class="est-tick">' + max + '</text><text x="0" y="' + H + '" class="est-tick">0</text>';
    serie.forEach(function (d, i) {
      var h = d.n ? Math.max(2, (d.n / max) * (H - 16)) : 0;
      var x = pad + i * bw + bw * 0.15, w = bw * 0.7;
      var dia = new Date(d.dia + 'T12:00:00');
      var lbl = dia.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' });
      svg += '<rect x="' + x.toFixed(1) + '" y="' + (H - h).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="3" class="est-barra"><title>' + lbl + ': ' + d.n + '</title></rect>';
      if (d.n) svg += '<text x="' + (x + w / 2).toFixed(1) + '" y="' + (H - h - 4).toFixed(1) + '" class="est-val">' + d.n + '</text>';
      if (i % 2 === serie.length % 2 || i === serie.length - 1)
        svg += '<text x="' + (x + w / 2).toFixed(1) + '" y="' + (H + 16) + '" class="est-tick" text-anchor="middle">' + lbl + '</text>';
    });
    return svg + '</svg>';
  }

  var COLORES = ['var(--blue)', 'var(--ok)', 'var(--warn)', 'var(--orange)', 'var(--bad)', 'var(--teal)', 'var(--muted)'];
  function dona(items, clave) {
    var total = items.reduce(function (a, x) { return a + x.n; }, 0);
    if (!total) return '<p class="muted">Sin datos</p>';
    var R = 52, C = 2 * Math.PI * R, acc = 0;
    var svg = '<svg viewBox="0 0 140 140" class="est-dona" role="img" aria-label="Reclamos por estado">';
    items.forEach(function (x, i) {
      var len = (x.n / total) * C;
      svg += '<circle cx="70" cy="70" r="' + R + '" fill="none" stroke="' + COLORES[i % COLORES.length] + '" stroke-width="22" ' +
        'stroke-dasharray="' + len.toFixed(2) + ' ' + (C - len).toFixed(2) + '" stroke-dashoffset="' + (-acc).toFixed(2) + '" transform="rotate(-90 70 70)">' +
        '<title>' + esc(x[clave]) + ': ' + x.n + '</title></circle>';
      acc += len;
    });
    svg += '<text x="70" y="68" text-anchor="middle" class="est-dona-n">' + total + '</text><text x="70" y="86" text-anchor="middle" class="est-tick">activos</text></svg>';
    var ley = '<ul class="est-ley">' + items.map(function (x, i) {
      return '<li><span class="est-dot" style="background:' + COLORES[i % COLORES.length] + '"></span>' + esc(x[clave]) +
        '<b>' + x.n + '</b><span class="muted">' + Math.round(x.n / total * 100) + '%</span></li>';
    }).join('') + '</ul>';
    return '<div class="est-dona-wrap">' + svg + ley + '</div>';
  }

  function barraCap(label, valor, limite, fmt, nota) {
    var p = Math.min(1, valor / limite);
    var nv = nivelPct(p);
    return '<div class="est-cap">' +
      '<div class="est-cap-top"><span>' + esc(label) + '</span>' + badge(nv, Math.round(p * 1000) / 10 + '%') + '</div>' +
      '<div class="est-prog"><div class="est-prog-in est-' + nv + '" style="width:' + Math.max(0.5, p * 100).toFixed(1) + '%"></div></div>' +
      '<div class="est-cap-sub">' + fmt(valor) + ' de ' + fmt(limite) + (nota ? ' · ' + esc(nota) : '') + '</div></div>';
  }

  function kpi(label, valor, sub, nivel) {
    var color = nivel === 'bad' ? 'var(--bad)' : nivel === 'warn' ? 'var(--warn)' : nivel === 'ok' ? 'var(--ok)' : '';
    return '<div class="kpi"><div class="kpi-label">' + esc(label) + '</div><div class="kpi-value"' +
      (color ? ' style="color:' + color + '"' : '') + '>' + valor + '</div>' + (sub ? '<div class="kpi-sub">' + sub + '</div>' : '') + '</div>';
  }

  /* ─── Render ─── */
  function render(d, ch, hist, msConsulta) {
    // Salud general (c.pend = chequeo todavía en curso)
    var hechos = ch.filter(function (c) { return !c.pend; });
    var pendientes = ch.length - hechos.length;
    var fallas = hechos.filter(function (c) { return !c.ok; }).length;
    var lentos = hechos.filter(function (c) { return c.ok && c.ms > LAT_OK; }).length;
    var nivel = fallas ? 'bad' : pendientes ? '' : lentos ? 'warn' : 'ok';
    var txt = fallas ? fallas + ' servicio' + (fallas > 1 ? 's' : '') + ' con falla' + (pendientes ? ' · midiendo ' + pendientes + ' más…' : '')
      : pendientes ? 'Midiendo ' + pendientes + ' servicio' + (pendientes > 1 ? 's' : '') + '…'
      : lentos ? 'Funcionando, con demoras' : 'Todo funcionando';

    var tot = 0, err = 0;
    hist.forEach(function (h) { h.r.forEach(function (x) { tot++; if (!x.ok) err++; }); });
    var tasa = tot ? err / tot : 0;

    $('est-resumen').className = 'est-resumen' + (nivel ? ' est-' + nivel : '');
    $('est-resumen').innerHTML = '<div><div class="est-resumen-t">' + esc(txt) + '</div>' +
      '<div class="muted">Actualizado ' + fecha(new Date().toISOString()) + ' · se refresca solo cada 5 min mientras esta pestaña está abierta</div></div>';

    // Servicios
    var serv = ch.map(function (c) {
      if (c.pend) {
        return '<div class="est-serv"><div class="est-serv-top"><b>' + esc(c.nombre) + '</b>' + badge('warn', 'Midiendo…') + '</div>' +
          '<div class="est-serv-ms">—</div><div class="muted est-serv-det">' +
          (c.nombre.indexOf('Render') !== -1 ? 'Si estaba dormido puede tardar hasta 1 minuto' : 'Esperando respuesta') + '</div></div>';
      }
      var nv = !c.ok ? 'bad' : c.ms > LAT_LENTO ? 'bad' : c.ms > LAT_OK ? 'warn' : 'ok';
      var est = !c.ok ? 'Falla' : nv === 'ok' ? 'OK' : 'Lento';
      var nota = c.nombre.indexOf('Render') !== -1 && c.ok && c.ms > 10000 ? ' · estaba dormido (plan Free)' : '';
      return '<div class="est-serv"><div class="est-serv-top"><b>' + esc(c.nombre) + '</b>' + badge(nv, est) + '</div>' +
        '<div class="est-serv-ms">' + num(c.ms) + ' ms</div><div class="muted est-serv-det">' + esc(c.detalle) + esc(nota) + '</div></div>';
    }).join('');
    serv += '<div class="est-serv"><div class="est-serv-top"><b>Consulta de métricas</b>' +
      (msConsulta == null ? badge('warn', 'Midiendo…')
        : !d ? badge('bad', 'Falla')
        : badge(msConsulta > LAT_LENTO ? 'bad' : msConsulta > LAT_OK ? 'warn' : 'ok', msConsulta > LAT_OK ? 'Lenta' : 'OK')) + '</div>' +
      '<div class="est-serv-ms">' + (msConsulta == null ? '—' : num(msConsulta) + ' ms') + '</div><div class="muted est-serv-det">admin_estado_app() · cuenta todas las tablas</div></div>';
    serv += '<div class="est-serv"><div class="est-serv-top"><b>Tasa de error (24 h)</b>' +
      badge(tasa === 0 ? 'ok' : tasa < 0.05 ? 'warn' : 'bad', (Math.round(tasa * 1000) / 10) + '%') + '</div>' +
      '<div class="est-serv-ms">' + err + ' / ' + tot + '</div><div class="muted est-serv-det">Chequeos fallidos desde este navegador (' + hist.length + ' rondas)</div></div>';
    $('est-servicios').innerHTML = serv;

    if (!d) { $('est-datos').hidden = true; return; }
    $('est-datos').hidden = false;

    var rc = d.reclamos || {}, po = d.porteria || {}, ev = d.eventos || {}, us = d.usuarios || {}, fr = d.frio || {};

    // Capacidad
    $('est-capacidad').innerHTML =
      barraCap('Base de datos (Supabase Free)', d.db_bytes, LIMITES.db_bytes, mb, 'incluye índices y sistema') +
      barraCap('Registros de Portería (copia offline)', po.total, LIMITES.porteria_offline, num, 'pasado el límite, Portería deja de guardar copia local') +
      barraCap('Reclamos totales', rc.total, LIMITES.reclamos_total, num, 'objetivo de auditoría') +
      barraCap('Reclamos cargados hoy', rc.hoy, LIMITES.reclamos_dia, num, 'objetivo de auditoría') +
      '<div class="est-cap"><div class="est-cap-top"><span>Archivos (Storage, 1 GB)</span>' + badge('ok', 'No se usa') + '</div>' +
      '<div class="est-cap-sub">La app no sube archivos a Supabase Storage.</div></div>';

    // Actividad
    var venc = rc.vencidos || 0;
    $('est-kpis').innerHTML =
      kpi('Reclamos últimas 24 h', num(rc.ultimas_24h), num(rc.ultimos_7d) + ' en 7 días') +
      kpi('Eventos últimas 24 h', num(ev.ultimas_24h), 'último ' + hace(ev.ultimo)) +
      kpi('Portería últimas 24 h', num(po.ultimas_24h), num(po.ultimos_30d) + ' en 30 días · último ' + hace(po.ultimo)) +
      kpi('Reclamos abiertos', num(rc.abiertos), num(rc.cerrados) + ' cerrados · ' + num(rc.anulados) + ' anulados') +
      kpi('Sin respuesta', num(rc.sin_respuesta), 'abiertos sin ninguna respuesta', rc.sin_respuesta > 0 ? 'warn' : 'ok') +
      kpi('Vencidos', num(venc), 'pasaron la fecha de compromiso', venc > 0 ? 'bad' : 'ok') +
      kpi('Resolución promedio', rc.resolucion_dias == null ? '—' : String(rc.resolucion_dias).replace('.', ',') + ' días', 'de alta a cierre') +
      kpi('Usuarios activos (7 d)', num(us.activos_7d), num(us.activos_30d) + ' en 30 días · ' + num(us.total) + ' en total') +
      kpi('Nunca ingresaron', num(us.nunca), 'de ' + num(us.total) + ' usuarios', us.nunca > 0 ? 'warn' : 'ok');

    // Última actividad por módulo
    $('est-modulos').innerHTML = [
      ['Eficiencia Energética (Reclamos)', rc.ultima_actividad],
      ['Portería', po.ultimo],
      ['Frío Alimentario (relevamiento)', fr.ultima_carga],
      ['Ingreso de usuarios', us.ultimo_ingreso]
    ].map(function (m) {
      var dias = m[1] ? (Date.now() - new Date(m[1]).getTime()) / 86400000 : 999;
      return '<tr><td>' + esc(m[0]) + '</td><td>' + fecha(m[1]) + '</td><td>' + badge(dias < 2 ? 'ok' : dias < 7 ? 'warn' : 'bad', hace(m[1])) + '</td></tr>';
    }).join('');

    // Gráficos
    $('est-g-reclamos').innerHTML = barras(d.reclamos_por_dia, 'Reclamos por día');
    $('est-g-eventos').innerHTML = barras(d.eventos_por_dia, 'Eventos por día');
    $('est-g-porteria').innerHTML = barras(d.porteria_por_dia, 'Registros de Portería por día');
    $('est-g-estados').innerHTML = dona(d.reclamos_por_estado || [], 'estado');

    $('est-top').innerHTML = (d.reclamos_top_creadores || []).map(function (u, i) {
      return '<tr><td>' + (i + 1) + '</td><td>' + esc(u.usuario) + '</td><td style="text-align:right">' + num(u.n) + '</td></tr>';
    }).join('') || '<tr><td colspan="3" class="muted">Sin datos</td></tr>';

    // Filas por tabla
    var tablas = (d.tablas || []).slice().sort(function (a, b) { return b.bytes - a.bytes; });
    var totalBytes = tablas.reduce(function (a, t) { return a + t.bytes; }, 0) || 1;
    var totalFilas = tablas.reduce(function (a, t) { return a + t.filas; }, 0);
    $('est-tablas').innerHTML = tablas.map(function (t) {
      return '<tr><td><code>' + esc(t.tabla) + '</code></td><td style="text-align:right">' + num(t.filas) + '</td>' +
        '<td style="text-align:right">' + kb(t.bytes) + '</td>' +
        '<td><div class="est-prog est-prog-chico"><div class="est-prog-in est-ok" style="width:' + (t.bytes / totalBytes * 100).toFixed(1) + '%"></div></div></td></tr>';
    }).join('');
    $('est-tablas-info').textContent = tablas.length + ' tablas · ' + num(totalFilas) + ' filas · ' + kb(totalBytes) +
      ' en tablas (la base completa ocupa ' + mb(d.db_bytes) + ')';
  }

  /* ─── Carga ─── */
  async function actualizar() {
    if (cargando) return;
    cargando = true;
    $('est-btn').disabled = true;
    $('est-btn').textContent = 'Actualizando…';
    $('est-error').hidden = true;

    // Todo arranca a la vez y la pantalla se repinta cada vez que algo termina:
    // un servicio lento (Render dormido o caído) no frena al resto.
    var ch = NOMBRES_CH.map(function (n) { return { nombre: n, pend: true }; });
    var datos = null, msConsulta = null;
    var hist = leerHist();
    var pintar = function () { render(datos, ch, hist, msConsulta); };
    pintar();

    var t0 = performance.now();
    var pDatos = sb.rpc('admin_estado_app').then(function (res) {
      msConsulta = Math.round(performance.now() - t0);
      if (res.error) {
        var m = res.error.message || '';
        $('est-error').textContent = /could not find the function|PGRST202/i.test(m)
          ? 'Falta aplicar el SQL 035 (admin_estado_app) en Supabase.'
          : 'No se pudieron leer las métricas: ' + m;
        $('est-error').hidden = false;
      } else {
        datos = DATOS = res.data;
      }
      pintar();
      return { nombre: 'Métricas (admin_estado_app)', ok: !res.error, ms: msConsulta };
    }, function (e) {
      msConsulta = Math.round(performance.now() - t0);
      $('est-error').textContent = 'No se pudieron leer las métricas: ' + (e.message || e);
      $('est-error').hidden = false;
      pintar();
      return { nombre: 'Métricas (admin_estado_app)', ok: false, ms: msConsulta };
    });

    var pCh = chequeos().map(function (p, i) {
      return p.then(function (r) { ch[i] = r; pintar(); return r; });
    });

    var todos = await Promise.all([pDatos].concat(pCh));
    hist = guardarHist(todos);
    pintar();

    $('est-btn').disabled = false;
    $('est-btn').textContent = 'Actualizar';
    cargando = false;
  }

  function activa() { return !$('t-estado').hidden; }

  function arrancar() {
    actualizar();
    clearInterval(timer);
    timer = setInterval(function () { if (activa() && !document.hidden) actualizar(); }, REFRESCO);
  }

  document.querySelectorAll('.tabs button').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (btn.dataset.tab === 'estado') arrancar();
      else { clearInterval(timer); timer = null; }
    });
  });
  $('est-btn').addEventListener('click', actualizar);
})();
