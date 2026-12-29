import { CONFIG, esc, normaliseSite, icons, mountLogo, keepLastWords } from './common.js';

mountLogo();

const app = document.getElementById('run-app');
const site = normaliseSite(new URLSearchParams(location.search).get('site'));

const STEPS = [
  { key: 'profile', name: 'Company profile', detail: 'Size, location and founding year', sample: 'Found' },
  { key: 'posts', name: 'Leaders and posts', detail: 'The CEO, founders and active senior people', sample: '17 posts' },
  { key: 'roles', name: 'Open roles', detail: 'The careers page first, then job sites', sample: '18 roles' },
  { key: 'reviews', name: 'Customer reviews', detail: 'Review sites and app stores', sample: '40 reviews' },
  { key: 'social', name: 'Social sentiment', detail: 'Reddit and X posts about the company', sample: '142 posts' },
  { key: 'trending', name: 'Trending keywords', detail: 'Trending posts in communities around the company', sample: '140 posts' },
  { key: 'news', name: 'News', detail: 'Regulatory and industry news', sample: '4 items' },
  { key: 'write', name: 'Writing your readout', detail: 'Themes, takeaways and checks', sample: 'Ready' }
];

const SAMPLE_DETAILS = {
  name: 'Kitepay',
  domain: 'kitepay.example',
  industry: 'Fintech',
  focus: 'Payments and small-business lending',
  hq: 'Bengaluru, India',
  founded: 2019,
  employees: '201–500',
  linkedinUrl: '',
  logo: ''
};

const aside = `
  <aside class="panel" aria-labelledby="next-title">
    <h2 id="next-title" style="font-size:var(--fs-24);line-height:1.3">What happens next</h2>
    <ul class="list-rows" style="margin-top:20px">
      <li><span>A readout takes up to 2 minutes.</span></li>
      <li><span>Keep this page open. The readout opens by itself when it is ready.</span></li>
      <li><span>Hawkeye keeps no copy of your readout. It stays in this tab until you close it.</span></li>
      <li><span>Every finding links back to where it came from.</span></li>
    </ul>
  </aside>`;

function page(title, intro, body) {
  app.innerHTML = `
    <div style="padding-top:48px">
      <h1 style="font-size:var(--fs-40);line-height:1.2;letter-spacing:-0.03em">${esc(title)}</h1>
      ${intro ? `<p class="run__intro">${esc(intro)}</p>` : ''}
    </div>
    <div class="run">${body}${aside}</div>`;
  keepLastWords(app);
}

async function api(path, options) {
  const res = await fetch(`${CONFIG.apiBase}${path}`, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { userMessage: data.error });
  return data;
}

function renderNoSite() {
  page('Enter a website to start', 'Hawkeye needs a company website to begin.', `
    <section class="panel">
      <p class="muted">Go back and paste a website address, like company.com.</p>
      <p style="margin-top:24px"><a class="btn btn--primary" href="index.html#lookup">Enter a website</a></p>
    </section>`);
}

function renderProblem(title, message) {
  page(title, message || 'Try again later, or open a sample readout to see what you will get.', `
    <section class="panel">
      <div style="display:flex;gap:12px;flex-wrap:wrap">
        <a class="btn btn--primary" href="index.html#samples">See sample readouts</a>
        <a class="btn" href="index.html#lookup">Try another website</a>
      </div>
    </section>`);
}

function renderLooking() {
  page('Looking up the company', `Reading ${site.host} and finding its public company profile.`, `
    <section class="panel" aria-busy="true">
      <p style="display:flex;align-items:center;gap:14px" class="muted"><span class="spinner" aria-hidden="true"></span>This takes about 30 seconds.</p>
    </section>`);
}

function renderConfirm(details, { preview }) {
  const facts = [
    details.industry && { label: 'Industry', value: details.industry },
    details.hq && { label: 'Headquarters', value: details.hq.split(',')[0] },
    details.founded && { label: 'Founded', value: String(details.founded) },
    details.employees && { label: 'Employees', value: details.employees }
  ].filter(Boolean);
  const initial = esc(String(details.name || '?').charAt(0).toUpperCase());
  const logo = /^https:\/\//.test(details.logo || '')
    ? `<img class="confirm__logo" src="${esc(details.logo)}" alt="" width="64" height="64" referrerpolicy="no-referrer">`
    : `<span class="confirm__logo" aria-hidden="true">${initial}</span>`;
  page('Is this the right company?', 'Check that these details match the company you want to read.', `
    <section class="panel confirm" aria-label="Company details">
      ${preview ? `<p class="notice" style="margin-bottom:28px">Preview: live readouts are switched off on this copy of the app, so this walkthrough uses the sample company, Kitepay. You entered ${esc(site.host)}.</p>` : ''}
      <div class="confirm__head">
        ${logo}
        <div>
          <p class="confirm__name">${esc(details.name)}</p>
          <p class="confirm__links">
            <span class="muted">${esc(details.domain || site.host)}</span>
            ${/^https:\/\//.test(details.linkedinUrl || '') ? `<a href="${esc(details.linkedinUrl)}" target="_blank" rel="noopener noreferrer">LinkedIn page<span class="sr-only"> (opens in a new tab)</span></a>` : ''}
          </p>
        </div>
      </div>
      ${details.focus ? `<p class="confirm__focus">${esc(details.focus)}</p>` : ''}
      ${facts.length ? `<dl class="facts">${facts.map((f) => `<div><dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd></div>`).join('')}</dl>` : '<p class="thin" style="margin-top:28px">No public company profile was found, so the readout will lean on the website and other public sources.</p>'}
      <p class="lookup__error" id="confirm-error" role="alert" hidden></p>
      <div class="confirm__actions">
        <button class="btn btn--primary btn--lg" type="button" id="start">Yes, start the readout</button>
        <a class="btn btn--lg" href="index.html#lookup">Not this company</a>
      </div>
    </section>`);
  const img = app.querySelector('img.confirm__logo');
  if (img) img.addEventListener('error', () => { img.outerHTML = `<span class="confirm__logo" aria-hidden="true">${initial}</span>`; });
  document.getElementById('start').addEventListener('click', () => startRun(preview, { token: details.token }));
}

function renderProgress() {
  const rows = STEPS.map((s) => `
    <li data-step="${s.key}" data-state="waiting">
      <span class="progress__icon" style="color:var(--ink-3)">${icons.wait}</span>
      <span><span class="progress__name">${esc(s.name)}</span><br><span class="progress__detail">${esc(s.detail)}</span></span>
      <span class="progress__state">Waiting</span>
    </li>`).join('');
  page('Building your readout', 'This takes up to 2 minutes.', `
    <section class="panel" aria-label="Progress">
      <div class="meter" aria-hidden="true"><span id="meter" style="width:0%"></span></div>
      <p class="sr-only" id="progress-status" role="status"></p>
      <ul class="progress" style="margin-top:28px">${rows}</ul>
      <div id="done" style="margin-top:28px"></div>
    </section>`);
}

function setStep(key, state, result) {
  const row = app.querySelector(`[data-step="${key}"]`);
  if (!row || (row.dataset.state === state && row.dataset.result === (result || ''))) return;
  row.dataset.state = state;
  row.dataset.result = result || '';
  const icon = row.querySelector('.progress__icon');
  const label = row.querySelector('.progress__state');
  if (state === 'working') {
    icon.innerHTML = '<span class="spinner" aria-hidden="true"></span>';
    label.textContent = result || 'In progress';
  } else if (state === 'done') {
    icon.innerHTML = icons.check;
    icon.style.color = 'var(--accent)';
    label.textContent = result || 'Done';
  } else if (state === 'failed') {
    icon.innerHTML = icons.info;
    icon.style.color = 'var(--neg)';
    label.textContent = result || 'Not available';
  }
  const finished = app.querySelectorAll('[data-state="done"], [data-state="failed"]').length;
  document.getElementById('meter').style.width = `${Math.round((finished / STEPS.length) * 100)}%`;
  const name = row.querySelector('.progress__name').textContent;
  document.getElementById('progress-status').textContent = `${name}: ${label.textContent}`;
}

function openReadout(readoutId) {
  const href = `readout.html?id=${encodeURIComponent(readoutId)}`;
  document.querySelector('h1').textContent = 'Your readout is ready';
  document.querySelector('.run__intro').textContent = 'Opening it now…';
  document.getElementById('done').innerHTML = `<p class="muted">If nothing happens, <a href="${href}">open the readout</a>.</p>`;
  document.getElementById('progress-status').textContent = 'Your readout is ready. Opening it now.';
  setTimeout(() => { window.location.href = href; }, 900);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const holdPage = (event) => { event.preventDefault(); event.returnValue = ''; };

function keep(readout) {
  try {
    sessionStorage.setItem(`hawkeye:readout:${readout.id}`, JSON.stringify(readout));
    return true;
  } catch {
    return false;
  }
}

async function readEvents(body, onEvent) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return false;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (line.trim() && onEvent(JSON.parse(line))) return true;
    }
  }
}

async function startRun(preview, choices) {
  if (preview) {
    renderProgress();
    for (const step of STEPS) {
      setStep(step.key, 'working');
      await wait(600);
      setStep(step.key, 'done', step.sample);
    }
    openReadout(CONFIG.sampleId);
    return;
  }
  const button = document.getElementById('start');
  button.disabled = true;
  let res = null;
  try {
    res = await fetch(`${CONFIG.apiBase}/readouts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(choices) });
  } catch {
    res = null;
  }
  if (!res || !res.ok || !res.body) {
    const data = res ? await res.json().catch(() => ({})) : {};
    button.disabled = false;
    const box = document.getElementById('confirm-error');
    box.textContent = data.error || 'The readout could not start. Try again in a minute.';
    box.hidden = false;
    return;
  }
  renderProgress();
  window.addEventListener('beforeunload', holdPage);
  let outcome = null;
  try {
    await readEvents(res.body, (event) => {
      if (event.type === 'step') setStep(event.key, event.state, event.result);
      if (event.type === 'error' || event.type === 'done') { outcome = event; return true; }
      return false;
    });
  } catch {
    outcome = null;
  }
  window.removeEventListener('beforeunload', holdPage);
  if (outcome?.type === 'done' && outcome.readout?.id && keep(outcome.readout)) { openReadout(outcome.readout.id); return; }
  if (outcome?.type === 'done') { renderProblem('This readout could not be opened', 'Your browser did not allow the readout to be kept in this tab. Try again in a normal browser window.'); return; }
  if (outcome?.type === 'error') { renderProblem('This readout could not be finished', outcome.message); return; }
  renderProblem('We lost touch with the readout', 'Check your connection and try again.');
}

async function init() {
  if (!site) { renderNoSite(); return; }
  let live = false;
  try { live = (await api('/health')).live === true; } catch { live = false; }
  if (!live) { renderConfirm(SAMPLE_DETAILS, { preview: true }); return; }
  renderLooking();
  try {
    const details = await api('/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ site: site.href }) });
    renderConfirm(details, { preview: false });
  } catch (error) {
    renderProblem('We could not look up that company', error.userMessage);
  }
}

init();
