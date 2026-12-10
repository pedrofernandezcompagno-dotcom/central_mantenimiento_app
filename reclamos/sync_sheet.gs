/**
 * RECLAMOS ⇄ SHEET "Incidencias BMS - Xonet" — sincronización en los dos sentidos.
 *
 * Va en un proyecto de Apps Script VINCULADO a nuestro sheet de incidencias
 * (Extensiones → Apps Script, pegar este archivo). Corre con la cuenta del dueño del sheet:
 * no hace falta cuenta de servicio de Google.
 *
 * Qué hace cada corrida (cada 10 minutos con el disparador, o desde el menú):
 *   1. Sheet → app: cada fila nueva de "Incidencias" que no tenga un REC-… en la columna
 *      "Ticket Mesa de Ayuda" se crea como reclamo en la ticketera, y el REC-… se escribe en esa
 *      columna. Por eso nunca se importa dos veces. Si falta un dato (tienda General/Varias/s/d,
 *      sistema o categoría que no existen en la app y sin valor por defecto) no se crea: el motivo
 *      queda en la pestaña "Sync" y se reintenta sólo cuando se edita la fila.
 *   2. App → sheet: los reclamos de los sistemas configurados que no figuran en ninguna fila se
 *      agregan AL FINAL de "Incidencias" (nunca se insertan ni se ordenan filas: el sheet del
 *      proveedor es un IMPORTRANGE por posición y sus columnas S/T se desalinearían).
 *   3. Estados: para cada fila vinculada a uno o más REC-…, el Estado y la Fecha de resolución
 *      salen de la app (Cerrado → Resuelto, Pendiente validación → Parcial, el resto → Pendiente).
 *      Sólo se escribe cuando el estado de la app CAMBIA respecto de lo último enviado, así un
 *      valor puesto a mano (ej. "Sin respuesta Xonet") se respeta hasta el próximo cambio en la app.
 *   4. Respuestas de Xonet: cuando el proveedor completa "Solucionado SI/NO" / "Observaciones" en
 *      su sheet, se registra como "Respuesta del proveedor" en los reclamos vinculados.
 *
 * La primera corrida (Activar) sólo toma una foto: guarda los estados y observaciones actuales y,
 * en modo "sólo nuevos", el último ID del sheet y la fecha, para no importar ni publicar lo histórico.
 *
 * Motivos: la "Categoría" del sheet y el "Motivo" de la ticketera usan el mismo criterio unificado.
 * Al importar, la Categoría se traduce con la pestaña "Sync motivos"; al publicar, la columna
 * Categoría del sheet lleva el Motivo del reclamo. Tipo por defecto "Xonet", vía "Incidencia sheet"
 * (se crean con opciones_sync_sheet.sql).
 *
 * Por qué no variables de entorno: este script corre en Google (Apps Script), no en Vercel/Render;
 * su equivalente son las Propiedades del script, igual que la SUPABASE_SECRET_KEY de los backups.
 *
 * Acceso a la app: entra como un usuario GESTOR dedicado de la ticketera (ej. "Sincronización
 * Sheet") con las mismas funciones que la app, así el historial muestra quién hizo cada cambio.
 * Mail y contraseña se cargan con el menú Ticketera → Configurar usuario. Nunca en el código.
 * El ID del sheet del proveedor y los valores por defecto van en la pestaña "Sync config".
 */

const SYNC = {
  SUPABASE_URL: 'https://dztcpzmvfmvjcwpnpcjy.supabase.co',
  // Clave pública (la misma que usa la app en el navegador). Los permisos salen del usuario.
  SUPABASE_KEY: 'sb_publishable_nOriRbh8WKxXPyRAg__9rQ_RdRNIsWP',
  HOJA: 'Incidencias',
  HOJA_ESTADO: 'Sync',
  HOJA_CONFIG: 'Sync config',
  HOJA_MOTIVOS: 'Sync motivos',
  MINUTOS: 10,
  ZONA: 'America/Argentina/Buenos_Aires'
};

// Encabezados de "Incidencias" (se buscan por nombre, no por posición).
const COL = {
  revision: 'Revisión', id: 'ID', fecha: 'Fecha de reporte', local: 'Local N°', tienda: 'Tienda',
  sistema: 'Sistema', categoria: 'Categoría', descripcion: 'Descripción del problema', reportado: 'Reportado por',
  impacto: 'Impacto', intervencion: 'Intervención de Mantenimiento', escalo: '¿Se escaló a Xonet?',
  respuesta: 'Respuesta de Xonet', estado: 'Estado', resolucion: 'Fecha de resolución',
  ticket: 'Ticket Mesa de Ayuda', problemaProv: 'Problema del proveedor', fuente: 'Fuente'
};

// Pestaña "Sync config": clave → [valor por defecto, ayuda].
const CONFIG_DEFAULT = [
  ['Sistemas que van al sheet', 'BMS, PME', 'Sistemas de la ticketera (separados por coma) cuyos reclamos se publican en el sheet.'],
  ['Sistema por defecto', 'BMS', 'Para filas del sheet cuyo Sistema no existe en la ticketera (ej. Red, Acceso). Vacío = no importar.'],
  ['Categoría por defecto', '', 'Categoría de la ticketera para los reclamos que vienen del sheet (el sheet no la trae). Obligatoria para importar.'],
  ['Tipo por defecto', 'Xonet', 'Tipo del reclamo al importar desde el sheet (tiene que existir en la ticketera).'],
  ['Motivo por defecto', '', 'Si la Categoría del sheet no está en "Sync motivos" ni es un motivo de la ticketera. Vacío = no importar.'],
  ['Vía por defecto', 'Incidencia sheet', 'Vía del reclamo al importar desde el sheet.'],
  ['Prioridad por defecto', 'Media', 'Alta, Media o Baja.'],
  ['Revisión (filas de la app)', 'APP', 'Lo que se escribe en la columna Revisión de las filas que vienen de la ticketera.'],
  ['Modo inicial', 'nuevos', '"nuevos" = sólo lo creado después de activar; "todo" = también lo histórico. Se usa al Activar.'],
  ['Importar filas con ID mayor a', '', 'Lo completa Activar. Filas con ID menor o igual no se importan.'],
  ['Publicar reclamos desde', '', 'Lo completa Activar (AAAA-MM-DD). Reclamos con alta anterior no se agregan al sheet.'],
  ['ID sheet del proveedor', '', 'ID del sheet de Xonet (lo que está entre /d/ y /edit en la URL). Vacío = no leer respuestas.']
];

// Pestaña "Sync motivos": Categoría del sheet → Motivo de la ticketera (criterio unificado).
// Es el valor inicial: después se edita en la pestaña.
const MOTIVOS_DEFAULT = [
  ["AA en calefacción", "AA funcionamiento incorrecto"],
  ["AA en calefacción (consulta)", "AA funcionamiento incorrecto"],
  ["AA en calefacción / fuera de línea", "AA funcionamiento incorrecto"],
  ["AA encendido fuera de horario", "AA funcionamiento incorrecto"],
  ["Modo de funcionamiento en blanco", "AA funcionamiento incorrecto"],
  ["Sensor / AA en calefacción", "AA funcionamiento incorrecto"],
  ["AA no enciende", "AA no gobernable"],
  ["AA no gobernable", "AA no gobernable"],
  ["AA no responde", "AA no gobernable"],
  ["AA no verificado", "AA no gobernable"],
  ["Controlador no gobernable", "AA no gobernable"],
  ["Equipo no gobernable", "AA no gobernable"],
  ["AA sin vincular", "AA sin vincular"],
  ["Acceso / licencia", "Acceso / usuarios"],
  ["Acceso / usuarios", "Acceso / usuarios"],
  ["Calendario", "Calendarios / programación"],
  ["Calendario mal programado", "Calendarios / programación"],
  ["Calendario no editable", "Calendarios / programación"],
  ["Calendarios mezclados", "Calendarios / programación"],
  ["Entrega / calendarios", "Calendarios / programación"],
  ["Programación pendiente", "Calendarios / programación"],
  ["Controladores en falla", "Controladores / equipos en falla"],
  ["Equipos con falla", "Controladores / equipos en falla"],
  ["Conexión provisoria", "Fuera de línea"],
  ["Fuera de línea", "Fuera de línea"],
  ["Fuera de línea (equipo)", "Fuera de línea"],
  ["Fuera de línea (equipos)", "Fuera de línea"],
  ["Fuera de línea (intermitente)", "Fuera de línea"],
  ["Fuera de línea / encendido nocturno", "Fuera de línea"],
  ["Fuera de línea / iluminación", "Fuera de línea"],
  ["Fuera de línea / visualización", "Fuera de línea"],
  ["Fuera de línea parcial", "Fuera de línea"],
  ["Iluminación", "Iluminación"],
  ["Iluminación fuera de horario", "Iluminación"],
  ["Iluminación no apaga", "Iluminación"],
  ["Tablero no cambia de estado", "Iluminación"],
  ["Tablero no responde / iluminación no apaga", "Iluminación"],
  ["Equipos que no corresponden", "Numeración / rótulos"],
  ["Numeración / nombres", "Numeración / rótulos"],
  ["Rótulos incorrectos", "Numeración / rótulos"],
  ["Datos faltantes", "PME / medición"],
  ["Medidores sin funcionar", "PME / medición"],
  ["Plataforma caída", "PME / medición"],
  ["Falla de comunicación", "Red / IP"],
  ["Fuera de línea (problema de IP)", "Red / IP"],
  ["Instalación deficiente", "Red / IP"],
  ["Falta de información", "Seguimiento del proveedor"],
  ["Reclamos sin respuesta", "Seguimiento del proveedor"],
  ["Sensor / lectura incorrecta", "Sensores"],
  ["Sensor mal ubicado", "Sensores"],
  ["Sensor roto", "Sensores"],
  ["Configuración incorrecta", "Seteos / configuración"],
  ["Seteos modificados por terceros", "Seteos / configuración"],
  ["Acceso / visualización", "Visualización / estado incorrecto"],
  ["Estado incorrecto", "Visualización / estado incorrecto"],
  ["Estado incorrecto / seteos", "Visualización / estado incorrecto"],
  ["Pantalla sin actualizar", "Visualización / estado incorrecto"],
  ["Visualización", "Visualización / estado incorrecto"]
];

// Pestaña "Sync": una fila por ID del sheet.
const ESTADO_COLS = ['ID fila', 'REC vinculados', 'Último estado enviado', 'Última respuesta Xonet', 'Error', 'Firma fila con error', 'Actualizado'];

// ---------------------------------------------------------------
// Menú
// ---------------------------------------------------------------
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Ticketera')
    .addItem('Sincronizar ahora', 'sincronizarManual')
    .addItem('Reenviar estados de todas las filas vinculadas', 'forzarEstadosManual')
    .addSeparator()
    .addItem('Configurar usuario de la ticketera', 'configurarUsuario')
    .addItem('Activar (foto inicial + cada ' + SYNC.MINUTOS + ' min)', 'activarSync')
    .addItem('Desactivar sincronización automática', 'desactivarSync')
    .addItem('Ver estado', 'verEstadoSync')
    .addToUi();
}

function configurarUsuario() {
  const ui = SpreadsheetApp.getUi();
  const a = ui.prompt('Usuario de la ticketera', 'Mail del usuario gestor que usa la sincronización.', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const b = ui.prompt('Contraseña', 'Contraseña de ' + a.getResponseText().trim() + ' en la ticketera.', ui.ButtonSet.OK_CANCEL);
  if (b.getSelectedButton() !== ui.Button.OK) return;
  const p = PropertiesService.getScriptProperties();
  p.setProperties({ SYNC_EMAIL: a.getResponseText().trim(), SYNC_PASSWORD: b.getResponseText() });
  p.deleteProperty('SYNC_REFRESH');
  try { login_(true); ui.alert('Usuario guardado y probado OK.'); }
  catch (e) { ui.alert('Se guardó, pero no se pudo entrar: ' + e.message); }
}

function activarSync() {
  const ui = SpreadsheetApp.getUi();
  const res = correr_({ inicial: true });
  desactivarSync_();
  ScriptApp.newTrigger('sincronizarAuto').timeBased().everyMinutes(SYNC.MINUTOS).create();
  PropertiesService.getScriptProperties().setProperty('SYNC_ACTIVO', new Date().toISOString());
  ui.alert('Sincronización activada (cada ' + SYNC.MINUTOS + ' minutos).\n\nFoto inicial: ' + res.vinculadas + ' filas vinculadas a la ticketera.');
}

function desactivarSync() {
  desactivarSync_();
  PropertiesService.getScriptProperties().deleteProperty('SYNC_ACTIVO');
  SpreadsheetApp.getUi().alert('Sincronización automática desactivada. "Sincronizar ahora" sigue funcionando.');
}

function desactivarSync_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sincronizarAuto') ScriptApp.deleteTrigger(t);
  });
}

function verEstadoSync() {
  const p = PropertiesService.getScriptProperties();
  SpreadsheetApp.getUi().alert(
    'Usuario: ' + (p.getProperty('SYNC_EMAIL') || '(sin configurar)') + '\n' +
    'Automática: ' + (p.getProperty('SYNC_ACTIVO') ? 'activa desde ' + p.getProperty('SYNC_ACTIVO') : 'desactivada') + '\n' +
    'Última corrida: ' + (p.getProperty('SYNC_ULTIMA') || '—'));
}

function sincronizarManual() { mostrar_(correr_({})); }
function forzarEstadosManual() { mostrar_(correr_({ forzarEstados: true })); }
function sincronizarAuto() { correr_({}); }

function mostrar_(r) {
  SpreadsheetApp.getUi().alert(
    'Sincronización terminada\n\n' +
    'Importadas del sheet a la ticketera: ' + r.importadas + '\n' +
    'Agregadas al sheet desde la ticketera: ' + r.publicadas + '\n' +
    'Estados actualizados en el sheet: ' + r.estados + '\n' +
    'Respuestas de Xonet registradas: ' + r.respuestas + '\n' +
    'Filas con error (ver pestaña "' + SYNC.HOJA_ESTADO + '"): ' + r.errores);
}

// ---------------------------------------------------------------
// Corrida
// ---------------------------------------------------------------
function correr_(op) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('Ya hay una sincronización corriendo.');
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SYNC_SHEET_ID'));
    PropertiesService.getScriptProperties().setProperty('SYNC_SHEET_ID', ss.getId());
    const cfg = leerConfig_(ss);
    const ctx = cargarApp_();
    ctx.mapaMotivos = leerMotivos_(ss);
    const hoja = new HojaIncidencias_(ss.getSheetByName(SYNC.HOJA));
    const est = new EstadoSync_(ss);
    const res = { importadas: 0, publicadas: 0, estados: 0, respuestas: 0, errores: 0, vinculadas: 0 };

    if (op.inicial) {
      const modoTodo = String(cfg['Modo inicial']).toLowerCase() === 'todo';
      guardarConfig_(ss, 'Importar filas con ID mayor a', modoTodo ? 0 : hoja.maxId());
      guardarConfig_(ss, 'Publicar reclamos desde', modoTodo ? '' : ymd_(new Date()));
      Object.assign(cfg, leerConfig_(ss));
    } else {
      res.importadas = importarDelSheet_(hoja, est, ctx, cfg);
      res.publicadas = publicarEnSheet_(hoja, est, ctx, cfg);
    }
    const r3 = actualizarEstados_(hoja, est, ctx, { soloFoto: !!op.inicial, forzar: !!op.forzarEstados });
    res.estados = r3.escritos; res.vinculadas = r3.vinculadas;
    res.respuestas = leerRespuestasProveedor_(hoja, est, ctx, cfg, !!op.inicial);

    hoja.guardar();
    est.guardar();
    res.errores = est.cantidadErrores();
    PropertiesService.getScriptProperties().setProperty('SYNC_ULTIMA',
      Utilities.formatDate(new Date(), SYNC.ZONA, 'dd/MM/yyyy HH:mm') + ' · ' + JSON.stringify(res));
    return res;
  } finally {
    lock.releaseLock();
  }
}

// 1. Sheet → app
function importarDelSheet_(hoja, est, ctx, cfg) {
  const desdeId = Number(cfg['Importar filas con ID mayor a']) || 0;
  let n = 0;
  hoja.filas().forEach(function (f) {
    const id = hoja.idDe(f);
    if (id == null || id <= desdeId) return;
    if (recsDe_(hoja.get(f, 'ticket')).length) return;
    if (!String(hoja.get(f, 'descripcion')).trim()) return;
    const firma = firma_(hoja.fila(f), cfg);
    const e = est.de(id);
    if (e.error && e.firma === firma) return; // ya falló y nadie tocó la fila

    const args = armarReclamo_(hoja, f, id, ctx, cfg);
    if (args.error) { est.error(id, args.error, firma); return; }
    try {
      const rec = String(rpc_('crear_reclamo', args)).replace(/"/g, '');
      const actual = String(hoja.get(f, 'ticket') || '').trim();
      hoja.set(f, 'ticket', actual ? actual + ' / ' + rec : rec);
      if (!String(hoja.get(f, 'estado')).trim()) hoja.set(f, 'estado', 'Pendiente');
      ctx.porId[rec] = { id: rec, estado: 'Nuevo', anulado: false, proveedor: args.p_proveedor };
      est.limpiarError(id);
      n++;
    } catch (ex) {
      est.error(id, ex.message, firma);
    }
  });
  return n;
}

function armarReclamo_(hoja, f, id, ctx, cfg) {
  const local = String(hoja.get(f, 'local') || '');
  const nums = (local.match(/\d+/g) || []).map(Number);
  if (!nums.length) return { error: 'Local N° "' + local + '" no es una tienda: cargalo en la ticketera a mano o poné el número.' };
  const faltan = nums.filter(function (x) { return !ctx.tiendas[x]; });
  if (faltan.length) return { error: 'Tienda ' + faltan.join(', ') + ' no existe en la ticketera.' };

  const sistemaSheet = String(hoja.get(f, 'sistema') || '').trim();
  const sistema = buscar_(ctx.provs, sistemaSheet) || buscar_(ctx.provs, cfg['Sistema por defecto']);
  if (!sistema) return { error: 'Sistema "' + sistemaSheet + '" no existe en la ticketera y no hay "Sistema por defecto".' };
  const categoria = buscar_(ctx.cats, cfg['Categoría por defecto']);
  if (!categoria) return { error: 'Completá "Categoría por defecto" en "' + SYNC.HOJA_CONFIG + '" con una categoría de la ticketera.' };

  // Motivo: la Categoría del sheet, traducida con "Sync motivos".
  const catSheet = String(hoja.get(f, 'categoria') || '').trim();
  const motivo = buscar_(ctx.motivos, ctx.mapaMotivos[norm_(catSheet)]) || buscar_(ctx.motivos, catSheet) || buscar_(ctx.motivos, cfg['Motivo por defecto']);
  if (!motivo) return { error: 'Categoría "' + catSheet + '": no hay motivo equivalente en la ticketera (revisá "' + SYNC.HOJA_MOTIVOS + '" y los motivos de la app).' };
  const tipo = buscar_(ctx.tipos, cfg['Tipo por defecto']);
  if (!tipo) return { error: 'El tipo "' + cfg['Tipo por defecto'] + '" no existe en la ticketera.' };
  const via = buscar_(ctx.vias, cfg['Vía por defecto']);
  if (!via) return { error: 'La vía "' + cfg['Vía por defecto'] + '" no existe en la ticketera.' };

  const extra = [];
  if (sistemaSheet && sistemaSheet !== sistema) extra.push('Sistema en el sheet: ' + sistemaSheet);
  if (catSheet && catSheet !== motivo) extra.push('Categoría en el sheet: ' + catSheet);
  if (String(hoja.get(f, 'impacto') || '').trim()) extra.push('Impacto: ' + hoja.get(f, 'impacto'));
  const fecha = hoja.get(f, 'fecha');

  return {
    p_proveedor: sistema,
    p_tienda: nums[0],
    p_tiendas: nums.length > 1 ? nums : null,
    p_categoria: categoria,
    p_descripcion: String(hoja.get(f, 'descripcion')).trim() + (extra.length ? '\n\n' + extra.join(' · ') : ''),
    p_prioridad: cfg['Prioridad por defecto'] || 'Media',
    p_via: via,
    p_solicitante: String(hoja.get(f, 'reportado') || '').trim() || 'Sheet Incidencias BMS',
    p_compromiso: null,
    p_referencia: 'Sheet Incidencias BMS · ID ' + pad_(id) + (fecha instanceof Date ? ' · reportado ' + Utilities.formatDate(fecha, SYNC.ZONA, 'dd/MM/yyyy') : ''),
    p_tipo: tipo,
    p_motivo: motivo
  };
}

// 2. App → sheet
function publicarEnSheet_(hoja, est, ctx, cfg) {
  const sistemas = String(cfg['Sistemas que van al sheet'] || '').split(',').map(norm_).filter(String);
  const desde = String(cfg['Publicar reclamos desde'] || '').trim();
  const enSheet = {};
  hoja.filas().forEach(function (f) { recsDe_(hoja.get(f, 'ticket')).forEach(function (r) { enSheet[r] = true; }); });

  const nuevos = ctx.reclamos.filter(function (r) {
    return !r.anulado && !enSheet[r.id] && sistemas.indexOf(norm_(r.proveedor)) !== -1 &&
      (!desde || ymd_(new Date(r.fecha_alta)) >= desde);
  }).sort(function (a, b) { return new Date(a.fecha_alta) - new Date(b.fecha_alta); });

  nuevos.forEach(function (r) {
    const id = hoja.maxId() + 1;
    const tiendas = r.tiendas_grupo && r.tiendas_grupo.length > 1 ? r.tiendas_grupo : [r.tienda_numero];
    const calc = estadoSheet_([r]);
    hoja.agregar({
      revision: cfg['Revisión (filas de la app)'] || 'APP',
      id: pad_(id),
      fecha: fechaDia_(r.fecha_alta),
      local: tiendas.map(pad_).join(' / '),
      tienda: tiendas.map(function (n) { return ctx.tiendas[n] ? ctx.tiendas[n].local : 's/d'; }).join(' / '),
      sistema: r.proveedor,
      categoria: r.motivo || r.categoria,
      descripcion: r.descripcion,
      reportado: r.solicitante,
      escalo: 'Sí',
      estado: calc.estado,
      resolucion: calc.fecha || '',
      ticket: r.id,
      problemaProv: 'A confirmar',
      fuente: 'Ticketera' + (r.referencia ? ' (ref. ' + r.referencia + ')' : '')
    });
    est.enviado(id, [r.id], calc.estado);
  });
  return nuevos.length;
}

// 3. Estados app → sheet
function actualizarEstados_(hoja, est, ctx, op) {
  let escritos = 0, vinculadas = 0;
  hoja.filas().forEach(function (f) {
    const id = hoja.idDe(f);
    if (id == null) return;
    const recs = recsDe_(hoja.get(f, 'ticket'));
    const lista = recs.map(function (x) { return ctx.porId[x]; }).filter(function (r) { return r && !r.anulado; });
    if (!lista.length) return;
    vinculadas++;
    const calc = estadoSheet_(lista);
    const e = est.de(id);
    const primeraVez = e.estado == null || e.estado === '';
    est.vincular(id, recs);
    if (op.soloFoto || (primeraVez && !op.forzar)) { est.enviado(id, recs, calc.estado); return; }
    if (!op.forzar && e.estado === calc.estado) return;

    if (hoja.get(f, 'estado') !== calc.estado) hoja.set(f, 'estado', calc.estado);
    if (calc.estado === 'Resuelto') hoja.set(f, 'resolucion', calc.fecha);
    else if (e.estado === 'Resuelto' && hoja.get(f, 'resolucion')) hoja.set(f, 'resolucion', ''); // se reabrió
    est.enviado(id, recs, calc.estado);
    escritos++;
  });
  return { escritos: escritos, vinculadas: vinculadas };
}

// Estado del sheet a partir de uno o más reclamos de la app.
function estadoSheet_(lista) {
  const abiertos = lista.filter(function (r) { return r.estado !== 'Cerrado'; });
  if (!abiertos.length) {
    const ult = lista.map(function (r) { return r.fecha_cierre ? new Date(r.fecha_cierre) : null; })
      .filter(Boolean).sort(function (a, b) { return b - a; })[0];
    return { estado: 'Resuelto', fecha: ult ? fechaDia_(ult) : '' };
  }
  if (abiertos.every(function (r) { return r.estado === 'Pendiente validación'; })) return { estado: 'Parcial' };
  return { estado: 'Pendiente' };
}

// 4. Respuestas del proveedor (sheet de Xonet, columnas S/T) → app
function leerRespuestasProveedor_(hoja, est, ctx, cfg, soloFoto) {
  const idProv = String(cfg['ID sheet del proveedor'] || '').trim();
  if (!idProv) return 0;
  const valores = SpreadsheetApp.openById(idProv).getSheetByName(SYNC.HOJA).getDataRange().getValues();
  let filaEnc = -1;
  for (let i = 0; i < Math.min(5, valores.length); i++) {
    if (valores[i].some(function (v) { return /solucionado/i.test(v); })) { filaEnc = i; break; }
  }
  if (filaEnc < 0) return 0;
  const enc = valores[filaEnc];
  const cId = enc.findIndex(function (v) { return String(v).trim() === COL.id; });
  const cSol = enc.findIndex(function (v) { return /solucionado/i.test(v); });
  const cObs = enc.findIndex(function (v) { return /^ob[sb]er[vb]aci/i.test(String(v).trim()); });
  if (cId < 0) return 0;

  const filaPorId = {};
  hoja.filas().forEach(function (f) { const id = hoja.idDe(f); if (id != null) filaPorId[id] = f; });

  let n = 0;
  for (let i = filaEnc + 1; i < valores.length; i++) {
    const id = idNum_(valores[i][cId]);
    if (id == null || filaPorId[id] == null) continue;
    const sol = cSol >= 0 ? String(valores[i][cSol] || '').trim() : '';
    const obs = cObs >= 0 ? String(valores[i][cObs] || '').trim() : '';
    const texto = [obs, sol ? 'Solucionado: ' + sol : ''].filter(String).join(' · ');
    const e = est.de(id);
    if (!texto || texto === (e.respuesta || '')) continue;
    const recs = recsDe_(hoja.get(filaPorId[id], 'ticket')).filter(function (x) {
      const r = ctx.porId[x]; return r && !r.anulado && r.estado !== 'Cerrado';
    });
    if (!soloFoto) {
      try {
        recs.forEach(function (rec) {
          rpc_('responder_reclamo', { p_id: rec, p_texto: 'Xonet (sheet del proveedor): ' + texto, p_fecha: null });
        });
        if (recs.length) n++;
      } catch (ex) { est.error(id, 'No se pudo registrar la respuesta de Xonet: ' + ex.message, ''); continue; }
    }
    est.respuesta(id, texto);
  }
  return n;
}

// ---------------------------------------------------------------
// Hoja "Incidencias"
// ---------------------------------------------------------------
function HojaIncidencias_(sh) {
  if (!sh) throw new Error('No encuentro la pestaña "' + SYNC.HOJA + '".');
  this.sh = sh;
  this.datos = sh.getDataRange().getValues();
  const enc = this.datos[0].map(function (v) { return String(v).trim(); });
  this.c = {};
  Object.keys(COL).forEach(function (k) {
    const i = enc.indexOf(COL[k]);
    if (i < 0) throw new Error('Falta la columna "' + COL[k] + '" en "' + SYNC.HOJA + '".');
    this.c[k] = i;
  }, this);
  this.ancho = enc.length;
  this.cambios = {};   // fila (índice en datos) → true
  this.nuevas = [];    // filas agregadas
  // Última fila con ID: las de abajo (validaciones vacías) no cuentan.
  this.ultima = 0;
  for (let i = this.datos.length - 1; i > 0; i--) { if (String(this.datos[i][this.c.id]).trim()) { this.ultima = i; break; } }
}
HojaIncidencias_.prototype.filas = function () {
  const out = [];
  for (let i = 1; i <= this.ultima; i++) out.push(i);
  return out;
};
HojaIncidencias_.prototype.fila = function (f) { return this.datos[f]; };
HojaIncidencias_.prototype.get = function (f, k) { return this.datos[f][this.c[k]]; };
HojaIncidencias_.prototype.set = function (f, k, v) { this.datos[f][this.c[k]] = v; this.cambios[f] = true; };
HojaIncidencias_.prototype.idDe = function (f) { return idNum_(this.get(f, 'id')); };
HojaIncidencias_.prototype.maxId = function () {
  let m = 0;
  for (let i = 1; i <= this.ultima; i++) { const n = idNum_(this.datos[i][this.c.id]); if (n != null && n > m) m = n; }
  return m;
};
HojaIncidencias_.prototype.agregar = function (obj) {
  const f = ++this.ultima;
  while (this.datos.length <= f) this.datos.push(new Array(this.ancho).fill(''));
  const fila = this.datos[f];
  for (let j = 0; j < this.ancho; j++) fila[j] = fila[j] == null ? '' : fila[j];
  Object.keys(obj).forEach(function (k) { fila[this.c[k]] = obj[k]; }, this);
  this.cambios[f] = true;
  this.nuevas.push(f);
  return f;
};
// Escribe sólo las columnas A:R tocadas, fila por fila (no pisa fórmulas ni otras columnas).
HojaIncidencias_.prototype.guardar = function () {
  const c = this.c;
  this.nuevas.forEach(function (f) {
    this.sh.getRange(f + 1, c.id + 1).setNumberFormat('@');
    this.sh.getRange(f + 1, c.fecha + 1).setNumberFormat('dd/MM/yyyy');
    this.sh.getRange(f + 1, c.resolucion + 1).setNumberFormat('dd/MM/yyyy');
  }, this);
  const cols = Object.keys(COL).map(function (k) { return this.c[k]; }, this);
  const desde = Math.min.apply(null, cols), hasta = Math.max.apply(null, cols);
  Object.keys(this.cambios).forEach(function (k) {
    const f = Number(k);
    this.sh.getRange(f + 1, desde + 1, 1, hasta - desde + 1).setValues([this.datos[f].slice(desde, hasta + 1)]);
  }, this);
};

// ---------------------------------------------------------------
// Pestaña "Sync" (estado interno)
// ---------------------------------------------------------------
function EstadoSync_(ss) {
  let sh = ss.getSheetByName(SYNC.HOJA_ESTADO);
  if (!sh) {
    sh = ss.insertSheet(SYNC.HOJA_ESTADO);
    sh.getRange(1, 1, 1, ESTADO_COLS.length).setValues([ESTADO_COLS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  this.sh = sh;
  this.m = {};
  const v = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, ESTADO_COLS.length).getValues() : [];
  v.forEach(function (r) {
    const id = idNum_(r[0]);
    if (id != null) this.m[id] = { recs: String(r[1]), estado: String(r[2]), respuesta: String(r[3]), error: String(r[4]), firma: String(r[5]), t: r[6] };
  }, this);
}
EstadoSync_.prototype.de = function (id) { return this.m[id] || (this.m[id] = { recs: '', estado: '', respuesta: '', error: '', firma: '' }); };
EstadoSync_.prototype.vincular = function (id, recs) { this.de(id).recs = recs.join(' / '); };
EstadoSync_.prototype.enviado = function (id, recs, estado) { const e = this.de(id); e.recs = recs.join(' / '); e.estado = estado; this._t(e); };
EstadoSync_.prototype.respuesta = function (id, t) { const e = this.de(id); e.respuesta = t; this._t(e); };
EstadoSync_.prototype.error = function (id, msg, firma) { const e = this.de(id); e.error = msg; e.firma = firma; this._t(e); };
EstadoSync_.prototype.limpiarError = function (id) { const e = this.de(id); e.error = ''; e.firma = ''; this._t(e); };
EstadoSync_.prototype._t = function (e) { e.t = new Date(); };
EstadoSync_.prototype.cantidadErrores = function () { const m = this.m; return Object.keys(m).filter(function (k) { return m[k].error; }).length; };
EstadoSync_.prototype.guardar = function () {
  const m = this.m;
  const filas = Object.keys(m).map(Number).sort(function (a, b) { return a - b; }).map(function (id) {
    const e = m[id];
    return [pad_(id), e.recs, e.estado, e.respuesta, e.error, e.firma, e.t || ''];
  });
  if (this.sh.getLastRow() > 1) this.sh.getRange(2, 1, this.sh.getLastRow() - 1, ESTADO_COLS.length).clearContent();
  if (filas.length) {
    this.sh.getRange(2, 1, filas.length, 1).setNumberFormat('@');
    this.sh.getRange(2, 1, filas.length, ESTADO_COLS.length).setValues(filas);
  }
};

// ---------------------------------------------------------------
// Pestaña "Sync config"
// ---------------------------------------------------------------
function hojaConfig_(ss) {
  let sh = ss.getSheetByName(SYNC.HOJA_CONFIG);
  if (!sh) {
    sh = ss.insertSheet(SYNC.HOJA_CONFIG);
    sh.getRange(1, 1, 1, 3).setValues([['Clave', 'Valor', 'Para qué sirve']]).setFontWeight('bold');
    sh.getRange(2, 1, CONFIG_DEFAULT.length, 3).setValues(CONFIG_DEFAULT);
    sh.getRange(2, 2, CONFIG_DEFAULT.length, 1).setNumberFormat('@');
    sh.setColumnWidth(1, 230); sh.setColumnWidth(2, 260); sh.setColumnWidth(3, 520);
  } else {
    // Suma claves nuevas sin tocar las que ya existen.
    const claves = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
    CONFIG_DEFAULT.forEach(function (c) { if (claves.indexOf(c[0]) === -1) sh.appendRow(c); });
  }
  return sh;
}

function leerMotivos_(ss) {
  let sh = ss.getSheetByName(SYNC.HOJA_MOTIVOS);
  if (!sh) {
    sh = ss.insertSheet(SYNC.HOJA_MOTIVOS);
    sh.getRange(1, 1, 1, 2).setValues([['Categoría del sheet', 'Motivo de la ticketera']]).setFontWeight('bold');
    sh.getRange(2, 1, MOTIVOS_DEFAULT.length, 2).setValues(MOTIVOS_DEFAULT);
    sh.setFrozenRows(1); sh.setColumnWidth(1, 300); sh.setColumnWidth(2, 260);
  }
  const out = {};
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) { if (r[0] && r[1]) out[norm_(r[0])] = String(r[1]).trim(); });
  return out;
}

function leerConfig_(ss) {
  const sh = hojaConfig_(ss);
  const out = {};
  sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), 2).getValues().forEach(function (r) { if (r[0]) out[String(r[0])] = r[1] instanceof Date ? ymd_(r[1]) : String(r[1]).trim(); });
  return out;
}

function guardarConfig_(ss, clave, valor) {
  const sh = hojaConfig_(ss);
  const claves = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); });
  const i = claves.indexOf(clave);
  if (i >= 0) sh.getRange(i + 2, 2).setValue(String(valor));
}

// ---------------------------------------------------------------
// Ticketera (Supabase)
// ---------------------------------------------------------------
function login_(forzarPassword) {
  const p = PropertiesService.getScriptProperties();
  const refresh = p.getProperty('SYNC_REFRESH');
  let r;
  if (refresh && !forzarPassword) {
    r = auth_('refresh_token', { refresh_token: refresh });
    if (r.getResponseCode() !== 200) r = null;
  }
  if (!r) {
    const email = p.getProperty('SYNC_EMAIL'), pass = p.getProperty('SYNC_PASSWORD');
    if (!email || !pass) throw new Error('Falta el usuario de la ticketera: menú Ticketera → Configurar usuario.');
    r = auth_('password', { email: email, password: pass });
    if (r.getResponseCode() !== 200) throw new Error('No se pudo entrar a la ticketera con ' + email + ': ' + r.getContentText().slice(0, 200));
  }
  const j = JSON.parse(r.getContentText());
  p.setProperty('SYNC_REFRESH', j.refresh_token);
  return j.access_token;
}

function auth_(grant, body) {
  return UrlFetchApp.fetch(SYNC.SUPABASE_URL + '/auth/v1/token?grant_type=' + grant, {
    method: 'post', contentType: 'application/json', headers: { apikey: SYNC.SUPABASE_KEY },
    payload: JSON.stringify(body), muteHttpExceptions: true
  });
}

let TOKEN_ = null;
function token_() { return TOKEN_ || (TOKEN_ = login_(false)); }

function get_(tabla, columnas, orden, filtro) {
  const out = [];
  for (let desde = 0; ; desde += 1000) {
    const url = SYNC.SUPABASE_URL + '/rest/v1/' + tabla + '?select=' + encodeURIComponent(columnas) +
      (orden ? '&order=' + orden : '') + (filtro ? '&' + filtro : '');
    const r = UrlFetchApp.fetch(url, {
      headers: { apikey: SYNC.SUPABASE_KEY, Authorization: 'Bearer ' + token_(), Range: desde + '-' + (desde + 999) },
      muteHttpExceptions: true
    });
    const c = r.getResponseCode();
    if (c !== 200 && c !== 206) throw new Error('Ticketera (' + tabla + ') respondió HTTP ' + c + ': ' + r.getContentText().slice(0, 200));
    const lote = JSON.parse(r.getContentText());
    Array.prototype.push.apply(out, lote);
    if (lote.length < 1000) return out;
  }
}

function rpc_(fn, args) {
  const r = UrlFetchApp.fetch(SYNC.SUPABASE_URL + '/rest/v1/rpc/' + fn, {
    method: 'post', contentType: 'application/json',
    headers: { apikey: SYNC.SUPABASE_KEY, Authorization: 'Bearer ' + token_() },
    payload: JSON.stringify(args || {}), muteHttpExceptions: true
  });
  const c = r.getResponseCode();
  if (c >= 300) {
    let m = r.getContentText();
    try { m = JSON.parse(m).message || m; } catch (e) { }
    throw new Error(String(m).slice(0, 300));
  }
  const t = r.getContentText();
  return t ? JSON.parse(t) : null;
}

function cargarApp_() {
  const ctx = {
    tiendas: {}, porId: {},
    reclamos: get_('reclamos', 'id,fecha_alta,proveedor,tienda_numero,tiendas_grupo,categoria,motivo,descripcion,solicitante,referencia,estado,fecha_cierre,anulado', 'id.asc'),
    provs: get_('reclamos_proveedores', 'nombre', 'orden.asc', 'activo=eq.true').map(function (x) { return x.nombre; }),
    cats: get_('reclamos_categorias', 'nombre', 'orden.asc', 'activo=eq.true').map(function (x) { return x.nombre; }),
    tipos: [], motivos: [], vias: []
  };
  get_('reclamos_opciones', 'lista,valor', 'orden.asc', 'activo=eq.true').forEach(function (o) {
    const l = { tipo: ctx.tipos, motivo: ctx.motivos, via: ctx.vias }[o.lista];
    if (l) l.push(o.valor);
  });
  get_('tiendas', 'numero,local', 'numero.asc').forEach(function (t) { ctx.tiendas[t.numero] = t; });
  ctx.reclamos.forEach(function (r) { ctx.porId[r.id] = r; });
  return ctx;
}

// ---------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------
function recsDe_(txt) { return String(txt || '').toUpperCase().match(/REC-\d{8}-\d+/g) || []; }
function idNum_(v) { const s = String(v == null ? '' : v).trim(); if (!/^\d+(\.0+)?$/.test(s)) return null; return Number(s); }
function pad_(n) { return String(n).padStart(3, '0'); }
function norm_(s) { return String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
function buscar_(lista, v) { const n = norm_(v); return n ? lista.find(function (x) { return norm_(x) === n; }) || null : null; }
function ymd_(d) { return Utilities.formatDate(d, SYNC.ZONA, 'yyyy-MM-dd'); }
// Fecha sin hora (la de Argentina) para que el sheet no la corra de día.
function fechaDia_(x) { const p = ymd_(new Date(x)).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
// Firma de la fila + la config: si cambia cualquiera de las dos, se reintenta la importación.
function firma_(fila, cfg) { return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify([fila, cfg]))); }
