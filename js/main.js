/*
 * Camera engine.
 * Rooms sit on a 2D grid (data-x / data-y). Their order in the HTML is the route.
 * The single source of truth is `current`; everything else is rendered from it.
 * Moving to a neighbour is horizontal or vertical depending on where it sits.
 */
(() => {
  'use strict';

  const root = document.documentElement;
  const stage = document.getElementById('stage');
  const world = document.getElementById('world');
  const rooms = [...document.querySelectorAll('.room')].map((el) => ({
    el,
    id: el.dataset.route,
    label: el.dataset.label,
    x: Number(el.dataset.x),
    y: Number(el.dataset.y),
  }));

  const MOVE_MS = 800;        // lock while the camera travels
  const GESTURE_GAP_MS = 200; // silence that separates two wheel gestures
  const WHEEL_THRESHOLD = 40;

  const smallScreen = window.matchMedia('(max-width: 768px), (pointer: coarse)');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  let current = 0;
  let lockedUntil = 0;
  let userPrefersPlain = false;

  const isFlat = () => root.classList.contains('flat');
  const indexFromHash = () => {
    const i = rooms.findIndex((r) => '#' + r.id === location.hash);
    return i === -1 ? 0 : i;
  };

  /* ---------- storage (optional) ---------- */
  const load = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const save = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };

  /* ---------- mini map ---------- */
  const mazeGrid = document.getElementById('maze-grid');
  const mazeLabel = document.getElementById('maze-label');
  const packet = document.getElementById('packet');
  const mazeButtons = rooms.map((room, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = i + 1;
    button.title = room.label;
    button.setAttribute('aria-label', room.label);
    button.style.gridColumn = room.x + 1;
    button.style.gridRow = room.y + 1;
    button.addEventListener('click', () => go(i));
    mazeGrid.appendChild(button);
    return button;
  });

  /* ---------- rendering ---------- */
  const pathEl = document.getElementById('request-path');
  const statusEl = document.getElementById('request-status');
  const prevButton = document.getElementById('prev');
  const nextButton = document.getElementById('next');
  let statusTimer;

  function renderChrome() {
    const room = rooms[current];
    pathEl.textContent = '/' + room.id;
    mazeLabel.textContent = `${room.label} · ${current + 1}/${rooms.length}`;
    packet.style.setProperty('--px', room.x);
    packet.style.setProperty('--py', room.y);
    mazeButtons.forEach((b, i) => {
      b.setAttribute('aria-current', String(i === current));
      if (i === current) b.classList.add('visited');
    });
    prevButton.disabled = current === 0;
    nextButton.disabled = current === rooms.length - 1;
  }

  function renderCamera() {
    const room = rooms[current];
    world.style.transform = `translate3d(${-room.x * 100}%, ${-room.y * 100}%, 0)`;
    // Off-screen rooms must not receive focus, otherwise Tab would break the camera.
    rooms.forEach((r, i) => { r.el.inert = i !== current; });
  }

  function go(index, { push = true, instant = false } = {}) {
    if (index < 0 || index >= rooms.length) return;
    if (index === current && !instant) {
      if (isFlat()) rooms[index].el.scrollIntoView();
      return;
    }

    const backwards = index < current;
    current = index;
    const room = rooms[current];

    if (push && location.hash !== '#' + room.id) history.pushState(null, '', '#' + room.id);
    renderChrome();

    if (isFlat()) {
      room.el.scrollIntoView({ behavior: instant || reducedMotion.matches ? 'auto' : 'smooth' });
      return;
    }

    const still = instant || reducedMotion.matches;
    world.classList.toggle('no-motion', still);
    lockedUntil = performance.now() + (still ? 250 : MOVE_MS);

    // Walking back into a long room starts at its end, so reading stays continuous.
    room.el.scrollTop = backwards && !instant ? room.el.scrollHeight : 0;
    renderCamera();
    room.el.focus({ preventScroll: true });

    clearTimeout(statusTimer);
    if (!still) {
      statusEl.textContent = 'pending…';
      statusTimer = setTimeout(() => { statusEl.textContent = '200 OK'; }, MOVE_MS);
    } else {
      statusEl.textContent = '200 OK';
    }
  }

  const canScroll = (el, dir) =>
    dir > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 2 : el.scrollTop > 1;

  /* ---------- wheel / trackpad ---------- */
  let lastWheel = -Infinity;
  let gestureSpent = false;
  let accumulated = 0;

  window.addEventListener('wheel', (event) => {
    if (isFlat() || event.ctrlKey) return;

    const now = performance.now();
    if (now - lastWheel > GESTURE_GAP_MS) {
      gestureSpent = false;
      accumulated = 0;
    }
    lastWheel = now;

    const vertical = Math.abs(event.deltaY) >= Math.abs(event.deltaX);
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
    const delta = (vertical ? event.deltaY : event.deltaX) * unit;
    if (!delta) return;
    const dir = Math.sign(delta);
    const room = rooms[current].el;

    if (performance.now() < lockedUntil) {
      event.preventDefault();
      gestureSpent = true;
      return;
    }

    // A long room scrolls first. The same swipe never carries over into the next room.
    if (vertical && canScroll(room, dir)) {
      gestureSpent = true;
      if (!room.contains(event.target)) {
        event.preventDefault();
        room.scrollTop += delta;
      }
      return;
    }

    event.preventDefault();
    if (gestureSpent) return;
    accumulated += delta;
    if (Math.abs(accumulated) >= WHEEL_THRESHOLD) {
      gestureSpent = true;
      go(current + Math.sign(accumulated));
    }
  }, { passive: false });

  /* ---------- keyboard ---------- */
  window.addEventListener('keydown', (event) => {
    if (isFlat() || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target.closest('input, textarea, select')) return;
    if (event.key === ' ' && event.target.closest('button, a')) return;

    const room = rooms[current];
    const moves = {
      ArrowDown: { dir: 1, dx: 0, dy: 1, step: 80 },
      ArrowUp: { dir: -1, dx: 0, dy: -1, step: 80 },
      ArrowRight: { dir: 1, dx: 1, dy: 0 },
      ArrowLeft: { dir: -1, dx: -1, dy: 0 },
      PageDown: { dir: 1, step: room.el.clientHeight * 0.85 },
      PageUp: { dir: -1, step: room.el.clientHeight * 0.85 },
      ' ': { dir: event.shiftKey ? -1 : 1, step: room.el.clientHeight * 0.85 },
    };

    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      if (!event.repeat) go(event.key === 'Home' ? 0 : rooms.length - 1);
      return;
    }

    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    if (performance.now() < lockedUntil) return;

    if (move.step && canScroll(room.el, move.dir)) {
      room.el.scrollBy({ top: move.dir * move.step });
      return;
    }
    if (event.repeat) return;

    // Arrows follow the map first (left means left), then fall back to the route order.
    const spatial = [current + 1, current - 1].find((i) =>
      rooms[i] && rooms[i].x - room.x === (move.dx || 0) && rooms[i].y - room.y === (move.dy || 0));
    go(spatial ?? current + move.dir);
  });

  /* ---------- links, buttons, history ---------- */
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#"]');
    if (!link) return;
    const index = rooms.findIndex((r) => '#' + r.id === link.getAttribute('href'));
    if (index === -1) return;
    event.preventDefault();
    go(index);
  });

  prevButton.addEventListener('click', () => go(current - 1));
  nextButton.addEventListener('click', () => go(current + 1));

  const syncWithHash = () => {
    const index = indexFromHash();
    if (index !== current) go(index, { push: false });
  };
  window.addEventListener('popstate', syncWithHash);
  window.addEventListener('hashchange', syncWithHash);

  // The stage is never allowed to scroll natively (find-in-page can try to).
  stage.addEventListener('scroll', () => { stage.scrollTo(0, 0); });

  /* ---------- plain view ---------- */
  const viewToggle = document.getElementById('view-toggle');

  function applyMode() {
    const flat = smallScreen.matches || userPrefersPlain;
    root.classList.toggle('flat', flat);
    viewToggle.textContent = flat ? 'Journey view' : 'Plain view';
    viewToggle.setAttribute('aria-pressed', String(flat));
    viewToggle.hidden = smallScreen.matches;

    if (flat) {
      rooms.forEach((r) => { r.el.inert = false; });
      if (current > 0) rooms[current].el.scrollIntoView();
      else window.scrollTo(0, 0);
    } else {
      window.scrollTo(0, 0);
      go(current, { push: false, instant: true });
    }
  }

  viewToggle.addEventListener('click', () => {
    userPrefersPlain = !userPrefersPlain;
    applyMode();
  });
  smallScreen.addEventListener('change', applyMode);

  /* ---------- gateway before / after ---------- */
  const refactor = document.querySelector('.refactor');
  const refactorButtons = [...refactor.querySelectorAll('button[data-view]')];
  refactorButtons.forEach((button) => {
    button.addEventListener('click', () => {
      refactor.dataset.state = button.dataset.view;
      refactorButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
    });
  });

  /* ---------- theme ---------- */
  const themes = ['labyrinth', 'violet', 'paper'];
  const savedTheme = load('theme');
  if (themes.includes(savedTheme)) root.dataset.theme = savedTheme;
  document.getElementById('theme-toggle').addEventListener('click', () => {
    const next = themes[(themes.indexOf(root.dataset.theme) + 1) % themes.length];
    root.dataset.theme = next;
    save('theme', next);
  });

  /* ---------- copy email ---------- */
  const copyButton = document.getElementById('copy-email');
  copyButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(copyButton.dataset.email);
      copyButton.textContent = 'Email copied ✓';
    } catch {
      copyButton.textContent = copyButton.dataset.email;
    }
    setTimeout(() => { copyButton.textContent = 'Copy email'; }, 2500);
  });

  /* ---------- start ---------- */
  rooms.forEach((r) => { r.el.tabIndex = -1; });
  history.scrollRestoration = 'manual';
  current = indexFromHash();
  renderChrome();
  applyMode();

  // In plain view, keep the address bar and title bar in step with what is on screen.
  const observer = new IntersectionObserver((entries) => {
    if (!isFlat()) return;
    entries.filter((e) => e.isIntersecting).forEach((entry) => {
      current = rooms.findIndex((r) => r.el === entry.target);
      history.replaceState(null, '', '#' + rooms[current].id);
      renderChrome();
    });
  }, { rootMargin: '-45% 0px -50% 0px' });
  rooms.forEach((r) => observer.observe(r.el));
})();
