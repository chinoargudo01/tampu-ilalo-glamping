/* Selector Glamping Domo / Cabaña Triangular + recuadro de reserva por WhatsApp. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const ROOT = document.documentElement;
  const WHATSAPP = '593984551095';
  const MSG = {
    domo: 'Hola, quiero consultar disponibilidad para el Glamping Domo.',
    cabana: 'Hola, quiero consultar disponibilidad para la Cabaña Triangular.',
  };
  const NAME = { domo: 'Glamping Domo', cabana: 'Cabaña Triangular' };
  const waURL = (m) => `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(MSG[m])}`;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const raf2 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  /* ---------- selector ---------- */
  let mode = 'domo', busy = false;
  const saved = { domo: 0, cabana: 0 };
  const box = $('.modes'), tabs = [...document.querySelectorAll('.modes [data-mode]')];
  const veil = $('#veil');

  function setTabs(m) {
    tabs.forEach((b) => {
      const on = b.dataset.mode === m;
      b.setAttribute('aria-selected', String(on));
      b.classList.toggle('is-on', on);
    });
    box.dataset.active = m;
    placeIndicator();
  }
  function placeIndicator() {
    const on = tabs.find((b) => b.classList.contains('is-on'));
    if (!on) return;
    box.style.setProperty('--ind-x', `${on.offsetLeft}px`);
    box.style.setProperty('--ind-w', `${on.offsetWidth}px`);
  }
  function apply(m) {
    mode = m;
    ROOT.classList.toggle('mode-domo', m === 'domo');
    ROOT.classList.toggle('mode-cabana', m === 'cabana');
    ROOT.classList.remove('info-on', 'title-on');
    document.querySelectorAll('[data-reserva-wa]').forEach((a) => { a.href = waURL(m); });
  }
  async function switchTo(m, instant) {
    if (m === mode || busy) return;
    busy = true;
    setTabs(m);
    saved[mode] = scrollY;
    veil.classList.toggle('is-loading', m === 'cabana' && !(window.__cabana && window.__cabana.state.inited));
    veil.classList.add('is-on');
    if (!instant) await wait(520);
    apply(m);
    window.scrollTo(0, saved[m]);
    if (m === 'cabana' && window.__cabana) await window.__cabana.activate();
    await raf2();
    window.scrollTo(0, saved[m]);
    await wait(instant ? 200 : 120);
    veil.classList.remove('is-on', 'is-loading');
    history.replaceState(null, '', m === 'cabana' ? '#cabana' : location.pathname + location.search);
    busy = false;
  }
  tabs.forEach((b) => b.addEventListener('click', () => switchTo(b.dataset.mode)));
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const next = mode === 'domo' ? 'cabana' : 'domo';
    switchTo(next); tabs.find((b) => b.dataset.mode === next).focus();
  });
  addEventListener('resize', placeIndicator);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(placeIndicator);
  placeIndicator();
  apply('domo');
  if (location.hash === '#cabana') switchTo('cabana', true);

  /* ---------- reservar: recuadro verde con un único botón ---------- */
  const dlg = $('#reserva'), wa = $('#reserva-wa');
  const open = () => {
    $('#reserva-kicker').textContent = NAME[mode];
    wa.href = waURL(mode);
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  };
  const close = () => { if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); };
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-reserva-wa]');
    if (!a) return;
    e.preventDefault();
    open();
  });
  dlg.querySelectorAll('[data-close-reserva]').forEach((b) => b.addEventListener('click', close));
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  wa.addEventListener('click', () => setTimeout(close, 400));

  window.__modos = { switchTo, get mode() { return mode; } };
})();
