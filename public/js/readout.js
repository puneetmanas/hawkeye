import { esc, getJSON, barsHTML, mountLogo, sourceLink, externalIcon, keepLastWords, CONFIG } from './common.js';

mountLogo();

const app = document.getElementById('app');

const SECTIONS = [
  ['summary', 'Summary'],
  ['people', 'Company and people'],
  ['hiring', 'Hiring'],
  ['reviews', 'Customer reviews'],
  ['social', 'Social sentiment'],
  ['trending', 'Trending keywords'],
  ['news', 'News'],
  ['about', 'About this readout']
];

const MIN_POSTS = 20;

const COUNTED = /^\s+(?:public\s+|verified\s+|customer\s+|total\s+)?(reviews?|ratings?|posts?|mentions?|roles?|openings?|employees?|followers?|people|users?|customers?|downloads?|reactions?|jobs?|comments?|stars?)\b/i;
const withCommas = (text) => String(text ?? '').replace(/(^|[^\d.,])(\d{4,})(?![\d.,]*\d)/g, (m, pre, num, offset, all) => {
  const n = Number(num);
  const after = all.slice(offset + m.length);
  if (num.length === 4 && n >= 1900 && n <= 2100 && !COUNTED.test(after)) return m;
  return pre + n.toLocaleString('en-US');
});

let isSample = false;
const src = (url, label = 'View source') => (url
  ? sourceLink(url, label)
  : isSample ? `<span class="source-link source-link--sample" title="In a real readout this opens the original source">${esc(label)}${externalIcon}</span>` : '');
const numFmt = new Intl.NumberFormat('en-US');
const web = (url) => (/^https?:\/\//i.test(String(url || '')) ? url : '');

function panel(id, title, source, body) {
  return `<section class="panel" id="${id}" aria-labelledby="${id}-title">
    <div class="panel__head">
      <h2 id="${id}-title">${esc(title)}</h2>
      ${source ? `<p class="panel__source">${esc(source)}</p>` : ''}
    </div>
    ${body}
  </section>`;
}

const missing = (text) => `<p class="thin">${esc(text)}</p>`;

function statCards(stats) {
  const long = stats.some((s) => String(s.value).length > 6);
  return `<dl class="stat-cards${long ? ' stat-cards--long' : ''}">${stats.map((s) => `
    <div>
      <dt class="stat__label">${s.key ? `<i class="key" style="background:var(--${s.key})" aria-hidden="true"></i>` : ''}${esc(s.label)}</dt>
      <dd class="stat__value">${esc(s.value)}${s.unit ? `<span class="unit">${s.unit === '%' ? '' : ' '}${esc(s.unit)}</span>` : ''}</dd>
    </div>`).join('')}
  </dl>`;
}

function chart(title, body, intro) {
  return `<div class="chart">
    <h3>${esc(title)}</h3>
    ${intro ? `<p class="chart__intro">${esc(intro)}</p>` : ''}
    ${body}
  </div>`;
}

function columnsHTML(values, labels, { showValues = false, label = '' } = {}) {
  const max = Math.max(1, ...values);
  const slots = values.map((v) => `
    <span class="columns__slot">
      ${showValues ? `<span class="columns__value">${esc(v)}</span>` : ''}
      <span class="columns__bar" style="height:${((v / max) * (showValues ? 76 : 100)).toFixed(1)}%"></span>
    </span>`).join('');
  const axis = labels.map((l) => `<span>${esc(l)}</span>`).join('');
  return `<figure role="img" aria-label="${esc(label)}">
    <div class="columns">${slots}</div>
    <div class="columns__axis${labels.length <= 5 ? ' columns__axis--few' : ''}" aria-hidden="true">${axis}</div>
  </figure>`;
}

const kv = (rows) => `<div class="kv">${rows.map((r) => `<p><span class="muted">${esc(r.label)}</span><span>${esc(r.value)}</span></p>`).join('')}</div>`;

const quoteFooter = (meta, url, label) => `<footer><span>${esc(meta)}</span>${src(url, label)}</footer>`;

function companyHeader(d) {
  const c = d.company;
  const site = d.sample
    ? `<span class="company__site muted">${esc(c.domain)}</span>`
    : web(c.website) ? `<a class="company__site" href="${esc(web(c.website))}" target="_blank" rel="noopener noreferrer">${esc(c.domain)}</a>` : `<span class="company__site muted">${esc(c.domain)}</span>`;
  const tags = [c.industry, c.focus, c.hq, c.founded ? `Founded ${c.founded}` : ''].filter(Boolean);
  return `<section class="company" aria-label="Company">
    ${d.sample ? '<p class="notice" style="margin-bottom:24px">This is a sample readout of a fictional company. Its figures are made up; the news items are real articles.</p>' : ''}
    <div class="company__card">
      <h1>${esc(c.name)}</h1>
      <p class="company__links">${site}${c.linkedinUrl ? src(c.linkedinUrl, 'LinkedIn page') : ''}</p>
      ${tags.length ? `<div class="company__tags">${tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}
    </div>
  </section>`;
}

function summary(d) {
  const toneName = { pos: 'Positive', neg: 'Negative', neu: 'Neutral' };
  const list = d.summary.takeaways || [];
  const items = list.map((t) => `
    <li>
      <span class="takeaways__dot takeaways__dot--${esc(t.tone)}" aria-hidden="true"></span>
      <span><span class="sr-only">${toneName[t.tone] || ''}: </span>${esc(withCommas(t.text))}</span>
    </li>`).join('');
  return panel('summary', 'Summary', '', `
    ${statCards(d.summary.stats)}
    ${list.length ? `<div class="panel__block">
      <div class="block-head">
        <h3>Key takeaways</h3>
        <p class="legend" aria-hidden="true">
          <span><i style="background:var(--pos)"></i>Positive</span>
          <span><i style="background:var(--neg)"></i>Negative</span>
          <span><i style="background:var(--neu)"></i>Neutral</span>
        </p>
      </div>
      <ul class="takeaways">${items}</ul>
    </div>` : ''}`);
}

function people(d) {
  const p = d.people;
  if (!p) return panel('people', 'Company and people', '', missing('No public company profile was found for this company.'));
  const cp = p.companyPosts;
  const facts = p.facts.length ? `<dl class="facts">${p.facts.map((f) => `<div><dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd></div>`).join('')}</dl>` : '';
  const leaders = (p.leaders || []).map((l) => `
    <li class="leader">
      <div class="leader__head">
        <span class="leader__avatar" aria-hidden="true">${esc(l.initials)}</span>
        <span>${web(l.profile) ? `<a class="leader__name" href="${esc(web(l.profile))}" target="_blank" rel="noopener noreferrer">${esc(l.name)}<span class="sr-only"> (LinkedIn profile, opens in a new tab)</span></a>` : `<span class="leader__name">${esc(l.name)}</span>`}<span class="leader__title">${esc(l.title)}</span></span>
      </div>
      <p class="leader__meta"><span>Last posted</span><span>${esc(l.lastPosted)}</span></p>
      <p class="leader__summary">${l.summary ? `<span class="leader__label">Recent posts</span>${esc(l.summary)}` : `<span class="muted">${web(l.profile) ? (l.lastPosted === 'Not available' ? 'Their recent posts could not be checked.' : web(l.postUrl) ? 'Open their latest post to see what they share.' : 'No recent public posts to summarise.') : 'Their LinkedIn profile could not be confirmed, so posts are not shown.'}</span>`}</p>
      ${src(l.postUrl, 'View latest post')}
    </li>`).join('');
  const activity = cp.capped
    ? chart('Company page activity', `
        ${kv([
          { label: 'Latest posts read', value: String(cp.total) },
          { label: 'Period they cover', value: `Last ${cp.spanDays} ${cp.spanDays === 1 ? 'day' : 'days'}` },
          { label: 'Typical reactions per post', value: numFmt.format(cp.medianReactions) }
        ])}`, `Posts often: the ${cp.total} most recent posts all came in the last ${cp.spanDays} ${cp.spanDays === 1 ? 'day' : 'days'}`)
    : cp.total
      ? chart('Company page activity', `
        ${columnsHTML(cp.weekly, cp.weekLabels, { label: `Company posts per week over ${cp.weekly.length} weeks, ${cp.total} in total` })}
        <p class="chart__foot">A typical post draws ${esc(numFmt.format(cp.medianReactions))} reactions.</p>`,
      `${cp.total} posts in the last ${cp.days} days, about ${cp.perMonth} a month`)
      : chart('Company page activity', missing('No company posts in the last 90 days.'));
  const topics = cp.topics.length
    ? chart('What the posts are about', barsHTML(cp.topics, { tone: 'series', label: 'Topics of company posts', wide: true }), `Topics of the ${cp.total} company posts`)
    : chart('What the posts are about', missing('No posts to group into topics.'));
  return panel('people', 'Company and people', 'LinkedIn and the company website', `
    ${facts}
    <div class="split split--divided">${activity}${topics}</div>
    ${leaders ? `<div class="panel__block"><div class="block-head"><h3>Leaders</h3><p class="faint">The CEO and founders, plus the senior people who post most recently</p></div><ul class="leaders">${leaders}</ul></div>` : ''}`);
}

function hiring(d) {
  const h = d.hiring;
  if (!h || !h.total) return panel('hiring', 'Hiring', 'Careers page and job sites', missing('No open roles were found.'));
  const complete = h.complete !== false;
  const period = h.days ? `last ${h.days} days` : 'currently open';
  const source = complete ? `${h.sources ? 'Company careers page' : 'Open roles'}, ${period}` : `Job listings on ${(h.sources || []).map((s) => s.label).join(', ') || 'job sites'}, ${period}`;
  const senior = h.seniority.find((s) => s.label === 'Senior');
  const dated = h.newRoles !== undefined && h.newRoles !== null;
  const newest = h.analysed && h.analysed < h.total ? `${numFmt.format(h.analysed)} newest roles` : '';
  const recent = h.recent.map((r) => `
    <li>
      <span><strong>${esc(r.title)}</strong><br><span class="muted">${esc(r.meta || 'Location not stated')}</span></span>
      <span class="list-rows__side"><span class="faint">${esc(r.posted || (r.source ? `On ${r.source}` : ''))}</span>${src(r.url, 'View listing')}</span>
    </li>`).join('');
  return panel('hiring', 'Hiring', source, `
    ${statCards([
      { label: complete ? 'Open roles' : 'Open roles found', value: numFmt.format(h.total) },
      ...(dated ? [{ label: 'New in last 30 days', value: numFmt.format(h.newRoles) }] : []),
      { label: 'Hiring pace', value: h.pace },
      { label: 'Largest hiring team', value: h.largestTeam },
      ...(dated ? [] : [{ label: 'Senior roles', value: String(senior ? senior.count : 0) }])
    ])}
    <p class="muted" style="margin-top:20px">${esc(h.note)}</p>
    <div class="panel__block split split--divided">
      ${chart('By team', barsHTML(h.functions, { tone: 'series', label: 'Open roles by team', wide: true }), newest ? `Teams of the ${newest}` : 'Open roles in each team')}
      <div class="chart-stack">
        ${chart('By seniority', barsHTML(h.seniority, { tone: 'series', label: 'Open roles by seniority', wide: true }), newest ? `Levels of the ${newest}` : 'Open roles at each level')}
        ${chart('By location', barsHTML(h.locations, { tone: 'series', label: 'Open roles by location', wide: true }), newest ? `Cities of the ${newest}` : 'Open roles in each city')}
      </div>
    </div>
    ${h.reading ? `<div class="panel__block"><p class="callout"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/></svg><span>${esc(h.reading)}</span></p></div>` : ''}
    <div class="panel__block">
      <h3>Latest openings</h3>
      <ul class="list-rows">${recent}</ul>
    </div>`);
}

function reviewSide(side, title, intro, tone, max, emptyText) {
  if (!side || !side.sample) return chart(title, missing(emptyText));
  const quotes = side.quotes.map((q) => `
    <blockquote class="quote"><p>“${esc(q.text)}”</p>${quoteFooter(q.meta, q.url, 'View review')}</blockquote>`).join('');
  return chart(title, `
    ${barsHTML(side.themes, { tone, max, label: title, wide: true })}
    <div class="quotes">${quotes}</div>`, intro);
}

function reviews(d) {
  const r = d.reviews;
  if (!r) return panel('reviews', 'Customer reviews', '', missing('No public review profile was found for this company.'));
  const sources = r.sources && r.sources.length ? r.sources : [{ name: 'Trustpilot', rating: r.rating, total: r.total, url: r.url }];
  const multi = sources.length > 1;
  const noun = (x) => `${x.name === 'App Store' ? 'rating' : 'review'}${x.total === 1 ? '' : 's'}`;
  const names = sources.map((x) => x.name);
  const named = names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const toneFor = (stars) => (stars >= 4 ? 'pos' : stars === 3 ? 'neu' : 'neg');
  const dist = r.distribution || null;
  const maxPct = dist ? Math.max(1, ...dist.map((x) => x.pct)) : 1;
  const distHTML = dist ? `<ul class="bars bars--wide" aria-label="Share of reviews by star rating">${dist.map((x) => `
    <li class="bar">
      <span class="bar__label">${x.stars} ${x.stars === 1 ? 'star' : 'stars'}</span>
      <span class="bar__track" aria-hidden="true"><span class="bar__fill bar__fill--${toneFor(x.stars)}" style="width:${((x.pct / maxPct) * 100).toFixed(1)}%"></span></span>
      <span class="bar__value">${x.pct}%</span>
    </li>`).join('')}</ul>` : '';
  const card = (name, sub, value, count, link, overall) => `
    <div class="rating-card${overall ? ' rating-card--overall' : ''}">
      <p class="rating-card__name">${esc(name)}</p>
      <p class="rating-card__sub"${sub ? ` title="${esc(sub)}"` : ''}>${sub ? esc(sub) : '&nbsp;'}</p>
      <p class="rating-card__value">${esc(value)} <span class="unit">/ 5</span></p>
      <p class="rating-card__count">${esc(count)}</p>
      ${link ? `<div class="rating-card__link">${link}</div>` : ''}
    </div>`;
  const cards = [
    multi && card('Overall', 'All sources, weighted', r.rating, `${numFmt.format(r.total)} ratings`, '', true),
    ...sources.map((x) => card(x.name, x.app || '', x.rating, `${numFmt.format(x.total || 0)} ${noun(x)}`, src(d.sample ? '' : x.url, `Open on ${x.name}`), !multi))
  ].filter(Boolean).join('');
  const replies = r.replies && r.replies.length ? chart('Replies to reviews', kv(r.replies), 'How often the company answers its newest reviews') : '';
  const breakdown = dist ? chart(multi ? 'Trustpilot breakdown' : 'Rating breakdown', distHTML, multi ? 'Share of Trustpilot reviews at each rating' : 'Share of all reviews at each rating') : '';
  const second = replies && breakdown ? `<div class="panel__block split split--divided">${replies}${breakdown}</div>` : (replies || breakdown) ? `<div class="panel__block">${replies || breakdown}</div>` : '';
  const themeMax = Math.max(1, ...r.positive.themes.map((t) => t.count), ...r.negative.themes.map((t) => t.count));
  return panel('reviews', 'Customer reviews', `${named}, ${numFmt.format(r.total)} ${multi ? 'ratings' : r.total === 1 ? 'review' : 'reviews'}`, `
    ${r.total < 10 ? `<p class="thin" style="margin-bottom:28px">Only ${r.total} ${r.total === 1 ? 'review is' : 'reviews are'} available, so treat this rating with caution.</p>` : ''}
    <div class="rating-cards">${cards}</div>
    ${second}
    <div class="panel__block split split--divided">
      ${reviewSide(r.positive, 'What customers like', r.positive.sample === 1 ? 'Themes in the newest positive review' : `Themes in the ${r.positive.sample} newest positive reviews${multi ? ' across all sources' : ''}`, 'pos', themeMax, 'No recent positive reviews.')}
      ${reviewSide(r.negative, 'What customers dislike', r.negative.sample === 1 ? 'Theme in the one complaint found' : `Themes in ${r.negative.sample} customer complaints${multi ? ' across all sources' : ''}`, 'neg', themeMax, 'No recent negative reviews.')}
    </div>`);
}

function social(d) {
  const c = d.conversations;
  const title = 'Social sentiment';
  const platforms = (c && c.platforms) || ['Reddit', 'X'];
  const source = `${platforms.join(' and ')}, last 30 days`;
  const partial = !platforms.includes('X');
  if (!c || !c.relevant) return panel('social', title, source, missing(`No posts about this company were found on ${platforms.join(' or ')} in the last 30 days.${partial ? ' X could not be checked this time.' : ''}`));
  if (c.relevant < MIN_POSTS) {
    const posts = c.themes.map((t) => `<blockquote class="quote"><p>“${esc(t.quote)}”</p>${quoteFooter(t.where, t.url, 'View post')}</blockquote>`).join('');
    return panel('social', title, source, `
      <p class="thin">Only ${c.relevant} relevant ${c.relevant === 1 ? 'post was' : 'posts were'} found, too few to measure mood or trends reliably, so they are listed instead. ${partial ? 'X could not be checked this time, so there may be more.' : 'Little public conversation usually means a small or business-only customer base.'}</p>
      <div class="quotes">${posts}</div>`);
  }
  const m = c.mood;
  const total = m.positive + m.neutral + m.negative;
  const pct = (n) => Math.round((n / total) * 100);
  const themes = c.themes.map((t) => `
    <article class="theme">
      <div class="theme__head">
        <span class="theme__name">${esc(t.label)}</span>
        <span class="tag${t.tone === 'pos' ? ' tag--pos' : t.tone === 'neg' ? ' tag--neg' : ''}">${esc(t.share)}</span>
      </div>
      <p class="theme__count">${esc(t.count)} posts</p>
      <blockquote style="margin:0"><p>“${esc(t.quote)}”</p></blockquote>
      ${quoteFooter(t.where, t.url, 'View post')}
    </article>`).join('');
  return panel('social', title, source, `
    ${statCards([
      { label: 'Relevant posts', value: String(c.relevant) },
      { label: 'Positive', value: String(pct(m.positive)), unit: '%', key: 'pos' },
      { label: 'Neutral', value: String(pct(m.neutral)), unit: '%', key: 'neu' },
      { label: 'Negative', value: String(pct(m.negative)), unit: '%', key: 'neg' }
    ])}
    <div class="segbar" style="margin-top:16px" role="img" aria-label="Mood of ${total} posts: ${m.positive} positive, ${m.neutral} neutral, ${m.negative} negative">
      <span style="flex:${m.positive} 1 0;background:var(--pos)"></span>
      <span style="flex:${m.neutral} 1 0;background:var(--neu)"></span>
      <span style="flex:${m.negative} 1 0;background:var(--neg)"></span>
    </div>
    <div class="panel__block split split--divided">
      ${chart(c.capped ? 'Posts by week in this sample' : 'Mentions by week', `
        ${columnsHTML(c.weekly.map((w) => w.count), c.weekly.map((w) => w.label), { showValues: true, label: `Relevant posts per week: ${c.weekly.map((w) => w.count).join(', ')}` })}
        ${c.trend ? `<p class="chart__foot">${esc(c.trend)}</p>` : ''}
        ${c.capped ? '<p class="chart__foot">This company is discussed more than one readout can hold, so this shows when the most-engaged posts appeared, not total volume.</p>' : ''}`, c.capped ? 'Most-engaged relevant posts each week' : 'Relevant posts each week')}
      ${chart('Where people talk', barsHTML(c.where, { tone: 'series', label: 'Relevant posts by place', wide: true }), 'Relevant posts by platform and community')}
    </div>
    <div class="panel__block">
      <h3>Main themes</h3>
      <div class="themes">${themes}</div>
    </div>`);
}

function trending(d) {
  const k = d.keywords;
  const title = 'Trending keywords';
  const platforms = (k && k.platforms) || ['Reddit', 'X'];
  const source = `${platforms.join(' and ')}, last 30 days`;
  if (!k || !k.top) return panel('trending', title, source, missing('There were too few trending posts in the communities around this company to find keywords.'));
  if (!k.top.length) return panel('trending', title, source, missing(`No specific names or phrases stood out in ${k.posts} trending posts from the communities around this company this month.`));
  const traction = !k.rising.length && k.traction && k.traction.length;
  const rising = k.rising.length
    ? `<ul class="rising">${k.rising.map((r) => `<li><span class="muted">${esc(r.label)}</span><strong>${esc(r.change)}</strong></li>`).join('')}</ul>`
    : traction
      ? `<ul class="rising">${k.traction.map((r) => `<li><span class="muted">${esc(r.label)}</span><strong>${esc(r.value)}</strong></li>`).join('')}</ul>`
      : `<p class="muted">${k.canCompare === false ? 'Most of these trending posts are from the last two weeks, so there is not enough older talk to compare against.' : 'No term grew sharply this month.'}</p>`;
  const topics = (k.topics || []).map((t) => `<li class="topic"><span class="topic__name">${esc(t.label)}</span><span class="muted">${esc(t.description)}</span>${src(t.url, /^r\//.test(t.where || '') || /reddit\.com/.test(t.url || '') ? 'Example post on Reddit' : /^X/.test(t.where || '') || /(x|twitter)\.com/.test(t.url || '') ? 'Example post on X' : 'Example post')}</li>`).join('');
  const places = (k.places || []).map((p) => p.label).filter((p) => p.startsWith('r/'));
  const intro = places.length
    ? `What communities around this company are talking about, from ${k.posts} trending posts in ${places.join(', ')}${platforms.includes('X') ? ' and on X' : ''}, about ${k.scope}.`
    : `What the wider market is talking about, from ${k.posts} recent posts about ${k.scope}.`;
  return panel('trending', title, source, `
    <p class="muted" style="margin-bottom:28px">${esc(intro)}</p>
    <div class="split split--divided">
      ${chart('Most mentioned', barsHTML(k.top, { tone: 'series', label: 'Most mentioned terms', wide: true }), `Posts that use each term, out of ${k.posts}`)}
      ${traction ? chart('Getting the most traction', rising, 'Average likes, upvotes and replies on posts that use each term') : chart('Rising fastest', rising, 'Last 15 days compared with the 15 before')}
    </div>
    ${topics ? `<div class="panel__block"><h3>What these communities are talking about</h3><ul class="topics">${topics}</ul></div>` : ''}`);
}

function news(d) {
  if (!d.news || !d.news.length) return panel('news', 'News', '', missing('No regulatory or industry news was found for the last 30 days.'));
  const items = d.news.map((n) => `
    <li>
      <p class="news__meta"><span class="tag">${esc(n.type)}</span><span>${esc(n.publisher)}, ${esc(n.date)}</span></p>
      <h3>${web(n.url) ? `<a href="${esc(web(n.url))}" target="_blank" rel="noopener noreferrer">${esc(n.headline)}</a>` : esc(n.headline)}</h3>
      ${n.why ? `<p><strong style="color:var(--ink)">Why it matters:</strong> ${esc(n.why)}</p>` : ''}
      ${web(n.url) ? `<a class="news__source" href="${esc(web(n.url))}" target="_blank" rel="noopener noreferrer">Read on ${esc(n.publisher)}${externalIcon}<span class="sr-only"> (opens in a new tab)</span></a>` : ''}
    </li>`).join('');
  return panel('news', 'News', 'Regulatory and industry news, last 30 days', `<ul class="news">${items}</ul>`);
}

function verifiedNote(d) {
  const v = d.verification;
  if (!v || !v.removed) return '';
  const parts = [
    v.removed.people && `${v.removed.people} ${v.removed.people === 1 ? 'person' : 'people'}`,
    v.removed.roles && `${v.removed.roles} job ${v.removed.roles === 1 ? 'listing' : 'listings'}`,
    v.removed.apps && `${v.removed.apps} ${v.removed.apps === 1 ? 'app' : 'apps'}`,
    v.removed.reviewSites && `${v.removed.reviewSites} review ${v.removed.reviewSites === 1 ? 'page' : 'pages'}`
  ].filter(Boolean);
  if (!parts.length) return '<li>Every person, job listing, app and review page was checked against this company before use.</li>';
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `<li>Every person, job listing, app and review page was checked against this company. ${esc(list)} that belonged to similarly named companies ${parts.length === 1 && /^1 /.test(parts[0]) ? 'was' : 'were'} left out.</li>`;
}

function about(d) {
  const rows = d.coverage.map((c) => `<tr><td>${esc(c.section)}</td><td>${esc(c.basis)}</td><td${/^Last \d/.test(c.period) ? ' class="table__days"' : ''}>${esc(c.period)}</td></tr>`).join('');
  return panel('about', 'About this readout', '', `
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th scope="col">Section</th><th scope="col">Based on</th><th scope="col">Period</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="panel__block">
      <h3>How figures are checked</h3>
      <ul class="list-rows">
        <li>Posts that are not about the company are removed before anything is counted.</li>
        <li>Reviews whose text does not match their star rating are left out.</li>
        <li>When there is too little data for a figure, the readout says so.</li>
        <li>Usernames are never shown. Each quote links to its original post.</li>
        ${verifiedNote(d)}
      </ul>
    </div>`);
}

function render(d) {
  isSample = Boolean(d.sample);
  document.title = `${d.company.name}: Hawkeye`;
  const toc = SECTIONS.map(([id, label]) => `<a href="#${id}">${esc(label)}</a>`).join('');
  app.innerHTML = `
    ${companyHeader(d)}
    <div class="readout">
      <nav class="toc" aria-label="Readout sections">${toc}</nav>
      <div class="sections">
        ${summary(d)}${people(d)}${hiring(d)}${reviews(d)}${social(d)}${trending(d)}${news(d)}${about(d)}
      </div>
    </div>`;
  keepLastWords(app);
  watchSections();
}

function watchSections() {
  const links = new Map([...document.querySelectorAll('.toc a')].map((a) => [a.getAttribute('href').slice(1), a]));
  const first = links.values().next().value;
  if (first) first.setAttribute('aria-current', 'true');
  if (!('IntersectionObserver' in window)) return;
  const toc = document.querySelector('.toc');
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      links.forEach((a) => a.removeAttribute('aria-current'));
      const link = links.get(entry.target.id);
      if (!link) return;
      link.setAttribute('aria-current', 'true');
      if (toc && toc.scrollWidth > toc.clientWidth) toc.scrollTo({ left: link.offsetLeft - (toc.clientWidth - link.offsetWidth) / 2, behavior: 'smooth' });
    });
  }, { rootMargin: '-30% 0px -60% 0px' });
  document.querySelectorAll('.panel').forEach((p) => observer.observe(p));
}

function showError() {
  document.title = 'Readout not found: Hawkeye';
  app.innerHTML = `<div class="panel" style="margin-top:40px">
    <h1 style="font-size:var(--fs-32);line-height:1.25">This readout is no longer here</h1>
    <p class="muted" style="margin-top:12px">Hawkeye keeps no copy of readouts. Each one stays only in the browser tab where it was made, until that tab is closed.</p>
    <p style="margin-top:24px;display:flex;gap:12px;flex-wrap:wrap"><a class="btn btn--primary" href="index.html#lookup">Get a new readout</a><a class="btn" href="index.html#samples">See sample readouts</a></p>
  </div>`;
}

function stored(key) {
  try {
    const text = sessionStorage.getItem(`hawkeye:readout:${key}`);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

const rawId = new URLSearchParams(location.search).get('id') || CONFIG.sampleId;
const id = /^[a-z0-9-]{1,64}$/.test(rawId) ? rawId : null;

const kept = id ? stored(id) : null;
if (!id) showError();
else if (kept) render(kept);
else getJSON(`data/readouts/${id}.json`).then(render).catch(showError);
