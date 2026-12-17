// Pestaña "Desarrollo" del panel Admin: tablero de tareas del proyecto (tabla dev_tareas).
// Antes vivía en Reclamos (sólo gestores); desde el SQL 036 es sólo para admins.
(function () {
  'use strict';

  var sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  var AREAS = ['Reclamos', 'Frío', 'Portería', 'Seguridad', 'Backup', 'Admin', 'General'];
  var ESTADOS = ['Pendiente', 'En curso', 'Hecho'];
  var PESO = { Alta: 1, Media: 2, Baja: 3 };
  var LS_AREA = 'admin_dev_area';

  var $ = function (id) { return document.getElementById(id); };
  var TAREAS = null, NOMBRES = {}, cargadoNombres = false;

  function esc(s) {
    var d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }
  function fmtD(iso) {
    if (!iso) return '—';
    return new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  function nombre(mail) {
    if (!mail) return 'alguien';
    return NOMBRES[String(mail).toLowerCase()] || String(mail).split('@')[0].replace(/_/g, ' ');
  }
  function opciones(lista, sel, vacio) {
    return (vacio ? '<option value="">' + esc(vacio) + '</option>' : '') + lista.map(function (v) {
      return '<option' + (v === sel ? ' selected' : '') + '>' + esc(v) + '</option>';
    }).join('');
  }
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    setTimeout(function () { el.hidden = true; }, 3000);
  }
  function mensajeError(e) {
    var m = (e && e.message) || String(e);
    if (/could not find the function|PGRST202/i.test(m)) return 'Falta aplicar el SQL 036 en Supabase.';
    return m;
  }
  function leerArea() { try { return localStorage.getItem(LS_AREA) || ''; } catch (e) { return ''; } }
  function guardarArea(v) { try { localStorage.setItem(LS_AREA, v); } catch (e) {} }

  async function cargarNombres() {
    if (cargadoNombres) return;
    var r = await sb.rpc('admin_listar_accesos');
    (r.data || []).forEach(function (u) { if (u.nombre) NOMBRES[String(u.email).toLowerCase()] = u.nombre; });
    cargadoNombres = true;
  }

  async function cargarTareas() {
    var r = await sb.from('dev_tareas').select('*').neq('estado', 'Descartada').order('creado_at', { ascending: true });
    if (r.error) throw r.error;
    TAREAS = r.data || [];
  }

  async function render() {
    var cont = $('t-desarrollo');
    var formAbierto = $('dev-form') && !$('dev-form').hidden;
    if (TAREAS === null) {
      cont.innerHTML = '<div class="cargando" style="padding:40px 0"><span class="cm-loader" role="status" aria-label="Cargando tareas"></span></div>';
      try { await Promise.all([cargarTareas(), cargarNombres()]); } catch (e) {
        cont.innerHTML = '<p class="error">No se pudieron cargar las tareas: ' + esc(mensajeError(e)) + '</p>';
        return;
      }
    }
    if (formAbierto) return; // no pisar una tarea a medio cargar

    var area = leerArea();
    var lista = TAREAS.filter(function (t) { return !area || t.area === area; });
    var cuenta = function (e) { return lista.filter(function (t) { return t.estado === e; }).length; };

    cont.innerHTML =
      '<div class="toolbar">' +
        '<div class="dev-resumen"><b>Tareas del proyecto</b><span class="muted">' + cuenta('Pendiente') + ' pendientes · ' +
          cuenta('En curso') + ' en curso · ' + cuenta('Hecho') + ' hechas</span></div>' +
        '<div class="filtros"><select id="dev-area" aria-label="Filtrar por área">' + opciones(AREAS, area, 'Área: todas') + '</select></div>' +
        '<button class="btn" id="dev-nueva">+ Nueva tarea</button>' +
      '</div>' +
      '<div class="card dev-form" id="dev-form" hidden>' +
        '<input id="dev-titulo" placeholder="Qué hay que hacer" maxlength="200">' +
        '<textarea id="dev-detalle" rows="2" placeholder="Detalle, pasos o contexto (opcional)"></textarea>' +
        '<div class="dev-form-fila"><select id="dev-f-area" aria-label="Área">' + opciones(AREAS, area || 'General') + '</select>' +
        '<select id="dev-f-pri" aria-label="Prioridad">' + opciones(['Alta', 'Media', 'Baja'], 'Media') + '</select></div>' +
        '<div class="modal-actions"><button class="btn ghost chico" id="dev-cancelar">Cancelar</button><button class="btn chico" id="dev-guardar">Agregar tarea</button></div>' +
      '</div>' +
      '<div class="dev-tablero">' + ESTADOS.map(function (e) {
        var col = lista.filter(function (t) { return t.estado === e; }).sort(function (a, b) {
          if (e === 'Hecho') return new Date(b.completado_at) - new Date(a.completado_at);
          return (PESO[a.prioridad] - PESO[b.prioridad]) || (new Date(a.creado_at) - new Date(b.creado_at));
        });
        return '<section class="dev-col"><h3>' + e + ' <span class="muted">' + col.length + '</span></h3>' +
          (col.map(tarjeta).join('') || '<p class="muted dev-vacio">Nada por acá.</p>') + '</section>';
      }).join('') + '</div>';
  }

  function tarjeta(t) {
    var b = function (a, txt, cls) {
      return '<button class="btn-sm' + (cls ? ' ' + cls : '') + '" data-tarea="' + t.id + '" data-a="' + a + '">' + txt + '</button>';
    };
    var botones = t.estado === 'Pendiente' ? b('En curso', 'Empezar') + b('Hecho', 'Hecha', 'ok') + b('Descartada', 'Descartar', 'danger')
      : t.estado === 'En curso' ? b('Hecho', 'Hecha', 'ok') + b('Pendiente', 'Volver a pendiente')
      : b('Pendiente', 'Reabrir');
    var pri = t.prioridad === 'Alta' ? 'badge-red' : t.prioridad === 'Media' ? 'badge-amber' : 'badge-green';
    return '<article class="dev-tarea pri-' + esc(t.prioridad) + (t.estado === 'Hecho' ? ' hecha' : '') + '">' +
      '<div class="dev-tags"><span class="badge ' + pri + '">' + esc(t.prioridad) + '</span><span class="chip">' + esc(t.area) + '</span></div>' +
      '<h4>' + esc(t.titulo) + '</h4>' + (t.detalle ? '<p>' + esc(t.detalle) + '</p>' : '') +
      '<div class="dev-meta">' + (t.estado === 'Hecho' && t.completado_at
        ? 'Hecha el ' + fmtD(t.completado_at) + ' por ' + esc(nombre(t.completado_por))
        : 'Cargada el ' + fmtD(t.creado_at) + ' por ' + esc(nombre(t.creado_por))) + '</div>' +
      '<div class="dev-btns">' + botones + '</div></article>';
  }

  async function accion(fn, args, ok) {
    var r = await sb.rpc(fn, args);
    if (r.error) { toast('No se pudo guardar: ' + mensajeError(r.error)); return; }
    toast(ok);
    var form = $('dev-form'); if (form) form.hidden = true;
    await cargarTareas();
    render();
  }

  var cont = $('t-desarrollo');
  cont.addEventListener('change', function (e) {
    if (e.target.id === 'dev-area') { guardarArea(e.target.value); render(); }
  });
  cont.addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn) return;
    if (btn.id === 'dev-nueva') { $('dev-form').hidden = false; $('dev-titulo').focus(); return; }
    if (btn.id === 'dev-cancelar') { $('dev-form').hidden = true; return; }
    if (btn.id === 'dev-guardar') {
      var tit = $('dev-titulo').value.trim();
      if (!tit) { toast('Escribí qué hay que hacer.'); $('dev-titulo').focus(); return; }
      btn.disabled = true;
      return accion('admin_crear_tarea', {
        p_titulo: tit, p_detalle: $('dev-detalle').value, p_area: $('dev-f-area').value, p_prioridad: $('dev-f-pri').value
      }, 'Tarea agregada').then(function () { btn.disabled = false; });
    }
    if (btn.dataset.tarea) {
      var msgs = { 'En curso': 'Tarea en curso', Hecho: 'Tarea hecha ✓', Pendiente: 'Tarea pendiente', Descartada: 'Tarea descartada' };
      btn.disabled = true;
      return accion('admin_actualizar_tarea', { p_id: Number(btn.dataset.tarea), p_estado: btn.dataset.a }, msgs[btn.dataset.a]);
    }
  });

  // Se carga recién al abrir la pestaña; cada vez que se vuelve, se refresca.
  document.querySelectorAll('.tabs button').forEach(function (b) {
    b.addEventListener('click', function () {
      if (b.dataset.tab !== 'desarrollo') return;
      if (TAREAS !== null) cargarTareas().then(render, function (e) { toast(mensajeError(e)); });
      else render();
    });
  });
})();
