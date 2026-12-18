// Tema claro/oscuro de Frío Alimentario.
// Oscuro por defecto; si el usuario elige claro con el botón de círculo, queda guardado en este navegador.
// Se carga en el <head> (sin defer) para aplicar el tema antes de pintar la página.
(function () {
  var CLAVE = 'frio_tema';
  var raiz = document.documentElement;

  function leer() {
    try { return localStorage.getItem(CLAVE) === 'light' ? 'light' : 'dark'; } catch (e) { return 'dark'; }
  }
  function etiquetar(t) {
    var botones = document.querySelectorAll('[data-tema-toggle]');
    for (var i = 0; i < botones.length; i++) {
      botones[i].setAttribute('aria-label', t === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
    }
  }
  function aplicar(t) {
    raiz.setAttribute('data-theme', t);
    try { localStorage.setItem(CLAVE, t); } catch (e) {}
    etiquetar(t);
  }

  raiz.setAttribute('data-theme', leer());

  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-tema-toggle]')) {
      aplicar(raiz.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
    }
  });
  document.addEventListener('DOMContentLoaded', function () { etiquetar(leer()); });
})();
