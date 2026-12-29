import { esc, getJSON, normaliseSite, icons, mountLogo, keepLastWords } from './common.js';

mountLogo();
keepLastWords(document.querySelector('main') || document.body);
document.querySelectorAll('[data-icon]').forEach((node) => { node.innerHTML = icons[node.dataset.icon] || ''; });

const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const form = document.getElementById('lookup');
const input = document.getElementById('site');
const error = document.getElementById('site-error');

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const site = normaliseSite(input.value);
  if (!site) {
    error.textContent = 'Enter a website address, like company.com.';
    error.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  error.hidden = true;
  input.removeAttribute('aria-invalid');
  window.location.href = `run.html?site=${encodeURIComponent(site.href)}`;
});

input.addEventListener('input', () => {
  if (!error.hidden) {
    error.hidden = true;
    input.removeAttribute('aria-invalid');
  }
});

document.querySelectorAll('[data-to-lookup]').forEach((link) => {
  link.addEventListener('click', (event) => {
    event.preventDefault();
    form.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
    setTimeout(() => input.focus({ preventScroll: true }), calm ? 0 : 550);
  });
});

const nav = document.getElementById('nav');
const sky = document.getElementById('sky');
const hero = document.querySelector('.hero');
const preview = document.getElementById('preview');

let ticking = false;
function onScroll() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    ticking = false;
    nav.classList.toggle('is-scrolled', window.scrollY > 12);
    if (calm) return;
    const heroH = hero.offsetHeight || 1;
    sky.style.setProperty('--scroll', Math.min(1, Math.max(0, window.scrollY / heroH)).toFixed(3));
    const rect = preview.getBoundingClientRect();
    const vh = window.innerHeight;
    const progress = Math.min(1, Math.max(0, (rect.top - vh * 0.25) / (vh * 0.75)));
    preview.style.setProperty('--tilt', progress.toFixed(3));
  });
}
window.addEventListener('scroll', onScroll, { passive: true });
window.addEventListener('resize', onScroll);
onScroll();

function countUp(node) {
  const target = Number(node.dataset.count);
  const decimals = Number(node.dataset.decimals || 0);
  if (calm || !Number.isFinite(target)) return;
  const start = performance.now();
  const duration = 1200;
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    node.textContent = (target * eased).toFixed(decimals);
    if (t < 1) requestAnimationFrame(step);
  };
  node.textContent = (0).toFixed(decimals);
  requestAnimationFrame(step);
}

const revealer = 'IntersectionObserver' in window
  ? new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-in');
      if (entry.target === preview) preview.querySelectorAll('[data-count]').forEach(countUp);
      revealer.unobserve(entry.target);
    });
  }, { rootMargin: '0px 0px -12% 0px', threshold: 0.12 })
  : null;

function watch(nodes) {
  nodes.forEach((node) => { if (revealer) revealer.observe(node); else node.classList.add('is-in'); });
}
watch([...document.querySelectorAll('[data-reveal]'), preview]);

function spotlight(root) {
  root.querySelectorAll('.spot').forEach((card) => {
    card.addEventListener('pointermove', (event) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${event.clientX - r.left}px`);
      card.style.setProperty('--my', `${event.clientY - r.top}px`);
    });
  });
}
spotlight(document);

const list = document.getElementById('sample-list');
getJSON('data/presets.json')
  .then((presets) => {
    list.innerHTML = presets.map((p) => `
      <a class="sample spot" href="readout.html?id=${encodeURIComponent(p.id)}">
        <span class="tag">${esc(p.industry)}</span>
        <span>
          <span class="sample__name">${esc(p.name)}</span>
          <span class="sample__meta">${esc(p.summary)}${p.sample ? ' (fictional company)' : ''}</span>
        </span>
        <span class="sample__open">Open readout</span>
      </a>`).join('');
    keepLastWords(list);
    spotlight(list);
  })
  .catch(() => {
    list.innerHTML = '<p class="thin">Sample readouts could not be loaded. Refresh the page to try again.</p>';
  });
