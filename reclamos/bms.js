// Reclamos EE — pestaña "Seguimiento BMS": tablero por tienda de los tickets BMS (Xonet / Mantenimiento).
// Usa el estado y las utilidades de app.js (S, $, esc, vigentes_, tiendasDe, nombreTienda, regionDe, dias, vencido, fmtD).
// Datos por ticket (SQL 037): aires_sin_gobernar, responsable_accion (Xonet / Mantenimiento / Ambos) y reclamado.

var BMS_FILTRO = { estado: 'abiertos', resp: '', q: '' };

function esBms_(r) { return String(r.proveedor || '').toUpperCase().indexOf('BMS') === 0; }
function abierto_(r) { return r.estado !== 'Cerrado'; }

// Aires sin gobernar del ticket: la columna; si no está cargada, el "N AA sin control" de la descripción.
function aires_(r) {
  if (r.aires_sin_gobernar) return Number(r.aires_sin_gobernar);
  var m = /^(\d+)\s*AA sin control/i.exec(r.descripcion || '');
  return m ? Number(m[1]) : 0;
}

// Quién tiene que actuar (no es lo mismo que el "Tipo" del ticket, que dice a quién se le reclama):
// lo cargado en la planilla; si no hay dato, se deduce del tipo. Las cuatro opciones no se superponen.
function respDe_(r) {
  if (r.responsable_accion) return r.responsable_accion;
  var t = String(r.tipo || '').toUpperCase();
  if (t === 'XONET') return 'Xonet';
  if (t.indexOf('MANTENIMIENTO') === 0 || t === 'GERENCIA DE MANTENIMIENTO') return 'Mantenimiento';
  return 'Otro';
}

// Reclamado al proveedor: ya figuraba reclamado en la planilla, o el ticket ya salió de "Nuevo".
function reclamado_(r) { return !!r.reclamado || r.estado !== 'Nuevo'; }

function pasaResp_(r) { return !BMS_FILTRO.resp || respDe_(r) === BMS_FILTRO.resp; }

// Semáforo por tienda según el ticket abierto más viejo: 0 verde, 1 amarillo, 2 rojo.
function semaforo_(f) {
  if (!f.abiertos) return 0;
  if (f.vencidos || f.maxDias > 30) return 2;
  if (f.maxDias > 7) return 1;
  return 0;
}

function ticketsBms_() { return vigentes_().filter(esBms_).filter(pasaResp_); }

function filasBms_(lista) {
  var porTienda = {};
  lista.forEach(function (r) {
    var nums = r.tienda_numero == null && !(r.tiendas_grupo && r.tiendas_grupo.length) ? [null] : tiendasDe(r);
    nums.forEach(function (n, i) {
      var k = n == null ? 'sin' : String(n);
      var f = porTienda[k] || (porTienda[k] = { n: n, tickets: [], abiertos: 0, cerrados: 0, vencidos: 0, maxDias: 0, aa: 0, aaRec: 0, resp: {} });
      f.tickets.push(r);
      if (!abierto_(r)) { f.cerrados++; return; }
      f.abiertos++;
      if (vencido(r)) f.vencidos++;
      f.maxDias = Math.max(f.maxDias, dias(r));
      // En un ticket de grupo los aires se suman una sola vez (a la primera tienda) para no duplicarlos.
      if (i === 0) { var a = aires_(r); f.aa += a; if (reclamado_(r)) f.aaRec += a; }
      var rs = respDe_(r); f.resp[rs] = (f.resp[rs] || 0) + 1;
    });
  });
  var filas = Object.keys(porTienda).map(function (k) {
    var f = porTienda[k];
    f.ult = f.tickets.reduce(function (m, r) { var d = r.actualizado_at || r.fecha_alta; return !m || d > m ? d : m; }, null);
    f.nombre = f.n == null ? 'Sin tienda (general)' : nombreTienda(f.n);
    f.region = f.n == null ? '—' : regionDe(S.tiendas[f.n]);
    f.sem = semaforo_(f);
    return f;
  });
  if (BMS_FILTRO.estado === 'abiertos') filas = filas.filter(function (f) { return f.abiertos > 0; });
  else if (BMS_FILTRO.estado === 'rojo') filas = filas.filter(function (f) { return f.sem === 2; });
  var q = BMS_FILTRO.q.toLowerCase().trim();
  if (q) filas = filas.filter(function (f) { return f.nombre.toLowerCase().indexOf(q) !== -1 || String(f.n) === q.replace(/^0+/, ''); });
  return filas.sort(function (a, b) { return b.sem - a.sem || b.maxDias - a.maxDias || b.abiertos - a.abiertos; });
}

var SEM_TXT = ['Al día', 'Atención', 'Crítico'];
var SEM_CLS = ['aok', 'a1', 'a3'];

function sumaAires_(l) { return l.reduce(function (a, r) { return a + aires_(r); }, 0); }
function kpiDoble_(label, tickets, aa, cls) {
  return '<div class="kpi' + (cls ? ' ' + cls : '') + '"><div class="l">' + label + '</div><div class="v">' + aa +
    ' <span class="kpi-u">AA</span></div><div class="desc-in">' + plural_(tickets, 'ticket abierto', 'tickets abiertos') + '</div></div>';
}

function renderBms() {
  var cont = $('t-bms');
  var todos = ticketsBms_();
  var ab = todos.filter(abierto_);                       // tickets abiertos, cada uno una sola vez
  var filas = filasBms_(todos);
  var rec = ab.filter(reclamado_), sinRec = ab.filter(function (r) { return !reclamado_(r); });
  var de = function (q) { return ab.filter(function (r) { return respDe_(r) === q; }); };
  var xon = de('Xonet'), mto = de('Mantenimiento'), ambos = de('Ambos'), otro = de('Otro');
  var aaTotal = sumaAires_(todos);

  cont.innerHTML =
    '<div class="db-barra">' +
      '<label>Mostrar <select id="bms-estado">' +
        [['abiertos', 'Tiendas con tickets abiertos'], ['rojo', 'Sólo críticas'], ['todas', 'Todas las tiendas']].map(function (o) {
          return '<option value="' + o[0] + '"' + (o[0] === BMS_FILTRO.estado ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') + '</select></label>' +
      '<label>A cargo de <select id="bms-resp">' +
        [['', 'Todos'], ['Xonet', 'Sólo Xonet'], ['Mantenimiento', 'Sólo Mantenimiento'], ['Ambos', 'Compartidos (Ambos)'], ['Otro', 'Otro proveedor']].map(function (o) {
          return '<option value="' + o[0] + '"' + (o[0] === BMS_FILTRO.resp ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') + '</select></label>' +
      '<input id="bms-q" placeholder="Buscar tienda (número o nombre)" value="' + esc(BMS_FILTRO.q) + '" aria-label="Buscar tienda">' +
      '<span class="desc-in">Tickets BMS sin anulados. Tocá una tienda para ver sus tickets.</span>' +
    '</div>' +

    '<div class="kpis db-kpis">' +
      kpi_('Tickets abiertos', ab.length) +
      kpi_('Tiendas con abiertos', filasBms_(ab).filter(function (f) { return f.abiertos; }).length) +
      '<div class="kpi warn"><div class="l">AA sin gobernar</div><div class="v">' + sumaAires_(ab) + ' <span class="kpi-u">equipos</span></div>' +
        '<div class="desc-in">' + aaTotal + ' cargados en total (con cerrados)</div></div>' +
      kpi_('Tiendas críticas', filas.filter(function (f) { return f.sem === 2; }).length, 'bad') +
    '</div>' +
    '<div class="kpis db-kpis">' +
      kpiDoble_('AA reclamados al proveedor', rec.length, sumaAires_(rec)) +
      kpiDoble_('AA sin reclamar', sinRec.length, sumaAires_(sinRec), sinRec.length ? 'warn' : '') +
      kpiDoble_('Sólo Xonet', xon.length, sumaAires_(xon)) +
      kpiDoble_('Sólo Mantenimiento', mto.length, sumaAires_(mto)) +
      kpiDoble_('Compartidos (Xonet + Mantenimiento)', ambos.length, sumaAires_(ambos)) +
      (otro.length ? kpiDoble_('Otro proveedor (AG Control, Compras…)', otro.length, sumaAires_(otro)) : '') +
    '</div>' +

    (filas.length ?
    '<div class="card db-card"><div class="seg-tabla"><table class="db-tabla bms-tabla"><thead><tr>' +
      ['Tienda', 'Región', 'Estado', 'Abiertos', 'Cerrados', 'AA sin gobernar', 'AA reclamados', 'Días (más viejo)', 'A cargo de', 'Último movimiento']
        .map(function (h, i) { return '<th' + ((i >= 3 && i <= 7) ? ' class="n"' : '') + '>' + h + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
      filas.map(function (f) {
        var resp = Object.keys(f.resp).sort(function (a, b) { return f.resp[b] - f.resp[a]; })
          .map(function (k) { return esc(k) + ' ' + f.resp[k]; }).join(' · ');
        return '<tr class="bms-fila"' + (f.n != null ? ' data-bms-tienda="' + f.n + '" tabindex="0"' : '') + '>' +
          '<td><b>' + esc(f.nombre) + '</b>' + (f.n != null ? ' <span class="desc-in">#' + f.n + '</span>' : '') + '</td>' +
          '<td>' + esc(f.region) + '</td>' +
          '<td><span class="chip ' + SEM_CLS[f.sem] + '">' + (f.abiertos ? SEM_TXT[f.sem] : 'Sin abiertos') + '</span>' +
            (f.vencidos ? ' <span class="venc">' + f.vencidos + ' vencido' + (f.vencidos > 1 ? 's' : '') + '</span>' : '') + '</td>' +
          '<td class="n">' + f.abiertos + '</td><td class="n">' + f.cerrados + '</td>' +
          '<td class="n">' + (f.aa || '–') + '</td>' +
          '<td class="n">' + (f.aa ? f.aaRec : '–') + '</td>' +
          '<td class="n">' + (f.abiertos ? f.maxDias : '–') + '</td>' +
          '<td>' + (resp || '<span class="desc-in">—</span>') + '</td>' +
          '<td>' + fmtD(f.ult) + '</td></tr>';
      }).join('') +
    '</tbody></table></div></div>'
    : '<p class="empty">No hay tiendas para este filtro.</p>');

  Andes.mejorar(cont);
}

// Abre la pestaña Tickets filtrada por la tienda elegida (BMS, abiertos).
function irATiendaBms_(n) {
  $('f-prov').value = Array.prototype.some.call($('f-prov').options, function (o) { return o.value === 'BMS'; }) ? 'BMS' : '';
  $('f-tienda').value = nombreTienda(Number(n));
  $('f-estado').value = 'abiertos';
  ['f-tipo', 'f-motivo', 'f-region'].forEach(function (id) { $(id).value = ''; });
  $('q').value = '';
  Andes.refrescar();
  cambiarTab('tickets');
  render();
}

document.addEventListener('DOMContentLoaded', function () {
  var cont = $('t-bms');
  // Los selects responden a "input" y "change" (Andes puede disparar cualquiera de los dos).
  function cambioSelect(e) {
    if (e.target.id === 'bms-estado' && BMS_FILTRO.estado !== e.target.value) { BMS_FILTRO.estado = e.target.value; renderBms(); }
    if (e.target.id === 'bms-resp' && BMS_FILTRO.resp !== e.target.value) { BMS_FILTRO.resp = e.target.value; renderBms(); }
  }
  cont.addEventListener('change', cambioSelect);
  var _t;
  cont.addEventListener('input', function (e) {
    cambioSelect(e);
    if (e.target.id !== 'bms-q') return;
    BMS_FILTRO.q = e.target.value;
    clearTimeout(_t);
    _t = setTimeout(function () {
      var pos = e.target.selectionStart;
      renderBms();
      var q = $('bms-q'); q.focus(); try { q.setSelectionRange(pos, pos); } catch (err) { }
    }, 250);
  });
  cont.addEventListener('click', function (e) {
    var fila = e.target.closest('[data-bms-tienda]');
    if (fila) irATiendaBms_(fila.dataset.bmsTienda);
  });
  cont.addEventListener('keydown', function (e) {
    var fila = e.target.closest('[data-bms-tienda]');
    if (fila && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); irATiendaBms_(fila.dataset.bmsTienda); }
  });
});
