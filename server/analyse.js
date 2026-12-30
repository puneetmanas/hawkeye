import { gemini } from './core.js';

const RULES = `Write in plain, neutral English, sentence case, no markdown, no emoji.
Never mention data vendors, scraping, AI or how the data was collected.
Return only JSON in exactly the shape asked for.`;

const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

const byNumber = (answers, n) => {
  const usable = answers && typeof answers === 'object' && (!Array.isArray(answers) || answers.length === n) ? answers : {};
  return Array.from({ length: n }, (_, i) => usable[i]);
};

export async function lookupCompany(site, page, linkedin) {
  return gemini(`${RULES}
You are preparing a company research report. Identify this exact company precisely, so later searches never pick up a different company with a similar name.
Return:
{"name": "company name as customers know it",
 "industry": "1-3 word industry, e.g. Fintech",
 "focus": "what it sells, 3-7 words",
 "country": "country of its main market, e.g. India",
 "founded": the year it was founded as a number, from the text or from what is widely known about this company; null if unsure,
 "identity": "two sentences that pin down this company: what it makes or sells, for whom, where it is based, and anything that sets it apart from similarly named companies",
 "ambiguous": true if the company name is also an everyday word, a common name, or shared by other known companies (e.g. Figure, Notion, Linear, Apple), otherwise false,
 "searchName": "the most specific name to search for: the plain name if it is distinctive, otherwise a qualified form people actually use, like 'Figure AI'",
 "products": ["0-4 distinctive names of products this company itself sells, other than the company name; never a market, job type or category such as 'GTM engineering'"],
 "searchTerms": ["2-4 exact terms people use when posting about this company: its searchName, distinctive product names, the company's own @handle; never a market or category; when ambiguous, never the bare everyday word"],
 "exclude": ["0-4 words or phrases from unrelated posts that share the name (e.g. 'figure skating', 'action figure'); never a part of the company's own name"],
 "namesakes": ["0-5 other companies, products or things with the same or a similar name, with a few words on each, e.g. 'Figure Technology, a US fintech lender'"],
 "communities": ["4-5 large, active, English-language subreddit names (without r/) where this company's customers, users and wider market talk every day; real communities with tens of thousands of members or more; never the company's own subreddit"],
 "communityTerms": ["3 short, popular words, phrases or hashtags people use on X when talking about this market, without the company name, e.g. '#edtech', 'college admissions', 'UPI'"],
 "newsQuery": "a short news search query for regulation and industry news in this market and country, without the company name",
 "leaders": [{"name": "full name", "title": "job title"}]  (only current employees named in the text with their titles: the chief executive, founders and other senior leaders, at most 6; never advisors, investors or board-only members),
 "founders": [{"name": "full name", "title": "e.g. Co-founder and CEO"}]  (the founders and the current chief executive of this exact company, from the text or from what is widely known; never people from namesake companies; empty if unsure)
}
Website: ${site.host}
Title: ${clip(page.title, 200)}
X handle found: ${page.xHandle ? '@' + page.xHandle : 'none'}
LinkedIn page: ${linkedin ? `${linkedin.linkedinUrl}, ${clip(linkedin.industry, 60)}, ${clip(linkedin.hq, 80)}. ${clip(linkedin.description, 800)}` : 'not found'}
Homepage text: ${clip(page.text, 5000)}
About or team page text: ${clip(page.aboutText, 6000)}`, { tier: 'smart' });
}

export async function foundersFrom(company, results) {
  if (!results.length) return { founders: [], founded: null };
  const out = await gemini(`${RULES}
These web search results may be about ${company.name} (${company.domain}): ${clip(company.identity, 400)}
Different companies with similar names: ${(company.namesakes || []).join('; ') || 'none known'}
${results.map((r, i) => `${i}. ${clip(r.title, 160)}. ${clip(r.description, 400)}`).join('\n')}
Using only these results, name the founders and the current chief executive of this exact company, and the year it was founded.
Leave out former leaders, investors, other employees and anyone from a different company with a similar name.
Return {"founders": [{"name": "full name", "title": "e.g. Co-founder and CEO"}], "founded": the year as a number, or null if the results do not give it}`);
  const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const text = plain(results.map((r) => `${r.title} ${r.description}`).join(' '));
  const year = Number(out?.founded);
  return {
    founders: (Array.isArray(out?.founders) ? out.founders : []).filter((f) => f && String(f.name || '').trim().includes(' ') && text.includes(plain(f.name).trim())).slice(0, 5),
    founded: year > 1600 && new RegExp(`\\b${year}\\b`).test(text) ? year : null
  };
}

export async function verifyCandidates(company, items) {
  if (!items.length) return {};
  const out = await gemini(`${RULES}
You check research results before they go into a report about one specific company. Many companies share names, so be strict.
The company:
- Name: ${company.name}
- Website: ${company.domain}
- LinkedIn: ${company.linkedinUrl || 'unknown'}
- Who they are: ${clip(company.identity, 500)}
- Founders: ${(company.founders || []).map((f) => `${f.name} (${f.title})`).join(', ') || 'unknown'}
- Different companies with similar names: ${(company.namesakes || []).join('; ') || 'none known'}

For each item below decide whether it belongs to this exact company:
"same" only when the evidence clearly fits this company (its products, field, location, people);
"different" when it fits another company or thing; "unsure" when the evidence is too thin.
Job listings fit when the role and location make sense for this company's business and offices.
For people, check the title too: someone called a founder who is not one of the founders listed above is "unsure", unless the evidence clearly says they founded this company.
${items.map((it) => `${it.id}. [${it.kind}] ${clip(it.text, 420)}`).join('\n')}
Return {"verdicts": [{"id": "item id", "verdict": "same" | "different" | "unsure"}]} with one entry per item.`, { tier: 'smart' });
  const map = {};
  for (const v of (Array.isArray(out) ? out : out.verdicts || [])) if (v && v.id != null) map[String(v.id)] = String(v.verdict || '').toLowerCase();
  return map;
}

export async function postsAnalysis(companyPosts, leaderPosts) {
  const leaders = Object.entries(leaderPosts).filter(([, posts]) => posts.length);
  return gemini(`${RULES}
Company posts (numbered):
${companyPosts.map((p, i) => `${i}. ${clip(p.text, 400)}`).join('\n') || 'none'}

Leaders' latest posts:
${leaders.map(([name, posts]) => `${name}:\n${posts.map((p) => `- ${clip(p.text, 350)}`).join('\n')}`).join('\n\n') || 'none'}

Return {"postTopics": ["topic of company post 0", "topic of post 1", ...],
 "leaderSummaries": {"<leader name>": "one sentence, starting with a third-person verb such as Announces, Discusses or Shares, on what their latest posts cover; an empty string if the posts have no real text"}}
In leader summaries cover only work: the company, its products, the industry, hiring and events. Leave out personal matters such as housing, health, family, money or disputes, even when a post links them to work.
Use 3 to 5 distinct topic labels in total for the company posts, each 1-4 words, such as "Product launches", "Hiring and culture", "Customer stories", "Funding and press", "Events". Never use two labels that overlap.`);
}

export async function extractJobs(company, url, markdown) {
  const out = await gemini(`${RULES}
Below is the careers page of ${company} (${url}), as text with links.
List every open job posting on it. Ignore navigation, perks, values, blog posts, "general application" or "don't see a role" entries, and jobs at other companies.
Use the link of each posting when there is one.
Page:
${clip(markdown, 14000)}
Return {"jobs": [{"title": "", "location": "", "team": "", "url": ""}]}, or {"jobs": []} if the page lists no openings.`);
  const list = Array.isArray(out) ? out : out.jobs || [];
  return list.filter((j) => j && j.title && String(j.title).length < 140).map((j) => ({ title: clip(j.title, 140), location: clip(j.location, 80), team: clip(j.team, 60), url: /^https?:\/\//.test(j.url || '') ? j.url : '' }));
}

export const TEAMS = ['Engineering', 'Product and design', 'Data and analytics', 'Sales and partnerships', 'Marketing', 'Customer support', 'Operations', 'Risk and compliance', 'Finance and legal', 'People and HR', 'Other'];
export async function jobTeams(jobs) {
  const out = await gemini(`${RULES}
Assign each job title to exactly one team from this list: ${TEAMS.join(', ')}.
${jobs.map((j, i) => `${i}. ${clip(j.title, 120)}${j.team ? ` (${clip(j.team, 60)})` : ''}`).join('\n')}
Return {"teams": {"0": "team for job 0", "1": "team for job 1", ...}} with every job number from 0 to ${jobs.length - 1}.`);
  return { teams: byNumber(out?.teams, jobs.length) };
}

const starred = (r) => (r.rating ? `(${r.rating} ${r.rating === 1 ? 'star' : 'stars'}) ` : '');

export async function reviewThemes(positive, negative) {
  const out = await gemini(`${RULES}
Positive reviews (numbered):
${positive.map((r, i) => `${i}. ${starred(r)}${clip(`${r.title}. ${r.text}`, 600)}`).join('\n') || 'none'}

Complaints (numbered). Some are answers to "What do you dislike?", which happy customers often answer with "nothing":
${negative.map((r, i) => `${i}. ${starred(r)}${clip(r.rating >= 4 && r.text ? r.text : `${r.title}. ${r.text}`, 600)}`).join('\n') || 'none'}

For each side, first choose the 4 themes that cover the most reviews. Each theme is 2-3 words and at most 24 characters, in sentence case, and names what reviewers talk about
(a feature, service or problem, like "Fast onboarding" or "Settlement delays"); never vague labels like "General praise".
Then put every review under the number of the theme that fits it best.
Use -1 for a complaint that names no actual problem, in any language, such as "Nothing so far", "No cons", "Rien à signaler" or "I haven't found a downside yet".
An answer like "Nothing major, but credits run out fast" does name a problem, so give it a theme. Use -1 also for a positive review that praises nothing.
"positiveGroups" gives the theme number for each of the ${positive.length} positive reviews by review number, and "negativeGroups" does the same for the ${negative.length} complaints. Leave none out.
Also list positive reviews that are really complaints, and complaints that are really praise.
Return {"positiveThemes": ["", "", "", ""], "positiveGroups": {"0": 0, "1": 2, ...}, "negativeThemes": ["", "", "", ""], "negativeGroups": {"0": 1, "1": 0, ...},
 "mismatchedPositive": [numbers], "mismatchedNegative": [numbers]}`);
  const label = (themes, groups, n) => byNumber(groups, n).map((g) => (Array.isArray(themes) ? themes : [])[Number(g)] || '');
  const none = (groups, n) => byNumber(groups, n).flatMap((g, i) => (Number(g) === -1 ? [i] : []));
  return {
    positive: label(out.positiveThemes, out.positiveGroups, positive.length),
    negative: label(out.negativeThemes, out.negativeGroups, negative.length),
    mismatchedPositive: [...(out.mismatchedPositive || []).map(Number), ...none(out.positiveGroups, positive.length)],
    mismatchedNegative: [...(out.mismatchedNegative || []).map(Number), ...none(out.negativeGroups, negative.length)]
  };
}

const VAGUE_THEME = /^(general|general discussion|discussion|discussions|misc|miscellaneous|other|others|various|mixed|news|company news|updates?|company updates?|mentions?|brand mentions?|comments?|opinions?|thoughts|feedback|product feedback|user feedback|customer feedback|questions?|engagement|announcements?|promotions?|marketing|reactions?|praise|complaints?|experiences?|user experiences?)$|\b(general|miscellaneous|various|overall|functionality)\b|^(platform|product|app|service|company|brand|user|customer)s? (features?|updates?|usage|experiences?|discussions?|news|mentions?|issues?|quality)$|^competitors?( comparisons?| mentions?| discussions?)?$/i;

export async function labelPosts(company, posts, identity = {}) {
  const out = await gemini(`${RULES}
These are recent public posts that may mention ${company}.
${company}: ${clip(identity.identity, 400)}
${identity.namesakes && identity.namesakes.length ? `Not to be confused with: ${identity.namesakes.join('; ')}.` : ''}
${identity.exclude && identity.exclude.length ? `Posts about these are unrelated: ${identity.exclude.join(', ')}.` : ''}
Step 1. For each post decide:
- relevant: true only if it is clearly about this exact ${company}, its products, something offered through it, or someone's experience with it (not a namesake, passing mention or everyday use of the word)
- mood: "pos" when the writer praises or recommends ${company} itself, "neg" when they criticise it or report a problem with it, otherwise "neu"; questions, news, ${company}'s own staff or ambassadors promoting it, and sellers or partners promoting what they offer through ${company} are "neu"
- quotable: false if the post calls a named person, or a named company or account other than ${company}, a scam, a fraud or dishonest, or shares someone's private life, or if it promotes ${company} on behalf of its own team or ambassador program (such as "we rebuilt" or "become an ambassador"); otherwise true
Step 2. Looking only at the relevant posts, choose up to 5 themes that cover the most of them. Each theme is 2-4 words, at most 28 characters, in sentence case,
and names the specific subject people discuss: a named product or feature, an event, a problem, a price, or a comparison with a named competitor
(like "Settlement delays", "Card limit increases", "Free tier limits", "Series B funding", "Ramp vs Brex pricing").
Never use vague labels such as "General discussion", "Company news", "Product feedback", "Platform functionality", "Competitor comparisons", "Mentions", "Opinions", "User experiences", "Other" or "Miscellaneous".
Step 3. Give each relevant post the number of the theme that fits it best, and -1 to posts that are not relevant.
${posts.map((p, i) => `${i}. [${p.platform}] ${clip(p.text, 1000)}`).join('\n')}
Return {"themes": ["theme 0", "theme 1", ...], "posts": {"0": {"relevant": true, "mood": "pos", "quotable": true, "theme": 0}, "1": {...}, ...}} with every post number from 0 to ${posts.length - 1} in "posts".`, { tier: 'steady' });
  const themes = (Array.isArray(out?.themes) ? out.themes : []).map((t) => String(t || '').trim());
  const list = byNumber(out?.posts, posts.length);
  const themeOf = (value) => {
    const label = typeof value === 'string' && !/^-?\d+$/.test(value.trim()) ? value.trim() : themes[Number(value)] || '';
    return label && !VAGUE_THEME.test(label) ? label : '';
  };
  return { posts: list.map((p) => ({ relevant: p?.relevant, mood: p?.mood, quotable: String(p?.quotable) !== 'false', theme: themeOf(p?.theme) })) };
}

export async function trendingTopics(focus, places, candidates, samples) {
  return gemini(`${RULES}
These are ${samples.length} trending posts from communities where the customers and market of a company in ${focus} talk (${places}).
Candidate terms found in the posts, with the number of posts using each. A * marks names: companies, products, people, places, regulators and acronyms.
${candidates.map((c) => `${c.label}${c.named ? '*' : ''} (${c.count})`).join(', ')}
Posts (numbered):
${samples.slice(0, 40).map((p, i) => `${i}. ${clip(p.text, 600)}`).join('\n')}

Pick 3 to 6 terms that tell someone new to this market something specific about what these communities care about right now:
named companies and competitors, products and tools, regulators and rules, events, people, and precise two-word phrases.
Reject any term that would fit almost any conversation in this market or in business generally: the industry itself, the plain words for what it sells,
and words like app, business, money, product, startup, team, tool, data, users, experience. Return fewer terms rather than a generic one.
Copy each term exactly as written in the candidate list, without the *.
Then name 3 topics these communities are talking about, each with a one-sentence description in sentence case, with the usual capitals for names of people, companies and places and for short forms like US and AI, and the number of the post that best shows it.
Return {"terms": ["term", ...], "topics": [{"label": "2-4 words", "description": "one sentence", "post": number}],
 "scope": "one short phrase describing what these communities discuss, like 'college admissions and studying abroad'"}`);
}

export function matchPicks(picks, items) {
  const plain = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const titles = items.map((n) => plain(clip(n.title, 200)));
  const seen = new Set();
  return picks.map((p) => {
    const said = plain(p?.headline);
    const i = said.length < 12 ? -1 : titles.findIndex((t) => t && (t.startsWith(said) || said.startsWith(t)));
    return { ...p, i };
  }).filter((p) => p.i >= 0 && !seen.has(p.i) && seen.add(p.i));
}

export async function newsPicks(company, focus, items) {
  const out = await gemini(`${RULES}
${company} works in ${focus}. Pick up to 5 news items below that matter most to it.
At most 2 may be published by ${company} itself, and only real announcements such as launches, funding, partnerships or senior hires; never its guides, how-to articles or behind-the-scenes posts. For the rest, prefer news from other publishers about its market, its competitors or its customers.
Leave out an item from an unrelated field or country rather than stretch to link it; fewer than 5 is fine.
${items.map((n, i) => `${i}. ${clip(n.title, 200)} (${n.publisher})`).join('\n')}
Copy each headline exactly as written, then explain that same headline.
For "why", do not restate the headline. Say what it means in practice for ${company}, its customers or its competitors,
in one sentence of at most 25 words that does not start with "It".
Return {"picks": [{"headline": "", "type": "Regulation" | "Industry" | "Company", "why": ""}]}`);
  return { picks: matchPicks(Array.isArray(out) ? out : out?.picks || [], items) };
}

export async function takeaways(facts) {
  return gemini(`${RULES}
Write 4 or 5 key takeaways from this company readout. Put positive findings first, then neutral, then negative.
Each takeaway is one sentence of at most 30 words that starts with a capital letter and cites a number from the facts.
Each takeaway covers one finding from one part of the facts; never join hiring, reviews, social posts or news in the same sentence.
Write like an analyst's briefing note: plain and direct, with the subject first, for example "116 roles are open, most of them in engineering" or "Trustpilot reviewers rate the company 1.6 out of 5 across 580 reviews".
Write the company name exactly as given and use it instead of "the company". The reviews are public customer reviews from the sites in reviews.bySource:
when citing a rating, name the site or sites it comes from, for example "App Store and Google Play users rate smallcase 4.6 out of 5 across 145,850 ratings".
Tone is "pos" for findings that are good for the company, "neg" for findings that are bad for it, and "neu" for the rest.
Skip any finding based on fewer than 5 posts or reviews.
When reviews.complaints is not empty, include one "neg" takeaway on the most common complaint, with its count and total, for example "Slow support is the most common complaint on Trustpilot, raised in 6 of the 14 complaints read".
When hiring.complete is false, the open roles are the ones found on job sites, so say "at least". When it is true, they are all the roles on the company's own careers page.
Name a team as having the most openings only when hiring.leadingTeam gives it; otherwise do not single out any team or role. Never call a team or role the fastest growing: the facts hold no growth figures for hiring.
When citing social mood, give the largest group first, and call it largely or mostly positive or negative only when that group is more than half of the posts.
Facts: ${JSON.stringify(facts)}
Return {"takeaways": [{"tone": "pos" | "neu" | "neg", "text": ""}]}`);
}


const STOP = new Set(`a about above after again against all also am an and any are aren as at be because been before being below between both but by can cannot could did do does doing don down during each few for from further get got had has have having he her here hers him his how i if in into is isn it its itself just let like me more most my no nor not now of off on once only or other our out over own same she should so some such than that the their them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours rt amp via new one two get got make made know think really much many need want going still even well back see use used using way day days time today year years week people anyone someone thing things good great best lot pls please thanks thank hi hello yes yeah also im ive dont cant wont didnt doesnt isnt https http www com co reddit since ago every without within across another able around always never first last next sure right left take took give gave come came keep kept said says say tell told look looking work works working start started try tried actually company companies website something anything everything maybe though feel felt guys post posts question questions edit update advice help else literally pretty kind sort probably definitely honestly basically everyone nothing lol omg tbh imo idk fyi btw ok okay etc via youre theyre were weve thats whats theres heres lets ill id youve shouldnt wouldnt couldnt wasnt arent havent hasnt hadnt already trying getting starting making running thinking holding seen read move place old set run far put find gives less longer either roughly extremely currently almost outside understand watch provide early different hey per name past fix link setup designed light mode straight sign together breaking just going doing done went goes gone lots stuff yet ever often usually around enough instead rather quite whole half true false three four five six seven eight nine ten hundred dozen january february march april june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday tonight tomorrow yesterday morning evening weekend`.split(/\s+/));

const GENERIC = new Set(`agent agents ai ml api app balance portfolio portfolios america american americans australia australian britain british canada canadian china chinese europe european germany global india indian indians japan uk usa apps application applications account accounts ad ads amount amounts analysis bank banks banking benefit benefits big bill bills brand budget build building builds built business businesses buy buying capital card cards career careers case cash change changes cheap check city client clients code coding community companies company content cost costs country course credit current customer customers daily data deal deals debt degree demo design dev developer developers development device digital dollar dollars earn earnings easy economy email employee employees end engineer engineers engineering entrepreneur entrepreneurs experience expensive family fee fees feature features finance financial fintech founder founders free friend friends full fund funding funds future global goal goals government grow growth hard health high hire hiring home hour hours house idea ideas income industry info information interest internet invest investing investment investments investor investors issue issues job jobs launch launched law learn learning life list loan loans local long low main manage management manager managers market marketing markets media million billion model models money month monthly months network news number numbers offer offers online open order part partner partners pay paid paying payment payments people percent person personal phone plan plans platform platforms point policy post price prices pricing problem problems process product products profit project projects promote public quality rate rates real reason research result results revenue risk role roles rule rules safe sale sales salary save saving savings school security sell selling send service services share shares short simple site skill skills small social software solution solutions spend spending start startup startups stock stocks store strategy student students support system systems tax taxes team teams tech technology thousand tool tools top total trade trades trading transaction transactions transfer trust update user users value video videos web website week world worth`.split(/\s+/));

function sentencesOf(text) {
  return String(text || '')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[@#][A-Za-z0-9_]+/g, ' ')
    .split(/[.!?\n;:,()[\]"“”|•/]+/)
    .map((s) => s.split(/\s+/).map((w) => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9+]+$/g, '').replace(/['’]s$/i, '').replace(/['’]/g, '')).filter(Boolean));
}

export function countTerms(posts, skipWords = []) {
  const skip = new Set(skipWords.flatMap((w) => String(w).toLowerCase().split(/[^a-z0-9]+/)).filter((w) => w.length > 1));
  const now = Date.now();
  const terms = new Map();
  const note = (key, raw, named, bigram) => {
    const t = terms.get(key) || { term: key, bigram, forms: new Map(), uses: 0, namedUses: 0, count: 0, recent: 0, earlier: 0, engagement: 0 };
    if (named !== null) t.uses += 1;
    if (named) t.namedUses += 1;
    t.forms.set(raw, (t.forms.get(raw) || 0) + 1);
    terms.set(key, t);
    return t;
  };
  for (const post of posts) {
    const seen = new Set();
    for (const words of sentencesOf(post.text)) {
      const titled = words.length >= 4 && words.filter((w) => /^[A-Z]/.test(w)).length / words.length >= 0.6;
      const kept = words.map((raw, i) => {
        const low = raw.toLowerCase();
        const acronym = /^[A-Z][A-Z0-9]{1,4}s?$/.test(raw);
        const shaped = acronym || /^[A-Z]?[a-z]+[A-Z][A-Za-z0-9]*$/.test(raw) || /^[A-Z][A-Za-z]*\d[A-Za-z0-9]*$/.test(raw);
        const capital = /^[A-Z][a-z0-9+]+$/.test(raw);
        const named = shaped ? true : capital ? (i === 0 || titled ? null : true) : /^[A-Z]{6,}$/.test(raw) ? null : false;
        const ok = (low.length > 2 || acronym) && !STOP.has(low) && !/^\d+$/.test(low) && !skip.has(low);
        return ok ? { raw, low, named } : null;
      });
      kept.forEach((w, i) => {
        if (!w) return;
        note(w.low, w.raw, w.named, false);
        seen.add(w.low);
        const next = kept[i + 1];
        if (next && next.low !== w.low) {
          const key = `${w.low} ${next.low}`;
          note(key, `${w.raw} ${next.raw}`, w.named === false || next.named === false ? false : w.named && next.named ? true : null, true);
          seen.add(key);
          const third = kept[i + 2];
          if (third && w.named !== false && next.named !== false && third.named !== false && [w, next, third].some((x) => x.named)) {
            const key3 = `${key} ${third.low}`;
            note(key3, `${w.raw} ${next.raw} ${third.raw}`, true, true);
            seen.add(key3);
          }
        }
      });
    }
    const recent = now - post.date < 15 * 86400000;
    for (const key of seen) {
      const t = terms.get(key);
      t.count += 1;
      t.engagement += Number(post.engagement) || 0;
      if (recent) t.recent += 1; else t.earlier += 1;
    }
  }
  const generic = (word) => GENERIC.has(word) || GENERIC.has(word.replace(/s$/, ''));
  const list = [...terms.values()].map((t) => {
    const named = t.uses ? t.namedUses / t.uses >= 0.6 : t.count >= 3 && [...t.forms.keys()].every((f) => /^[A-Z]/.test(f));
    const top = [...t.forms.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const label = named ? top : top.split(' ').map((w) => (/^[A-Z][A-Z0-9]{1,4}s?$/.test(w) || /^[A-Z]?[a-z]+[A-Z]/.test(w) ? w : w.toLowerCase())).join(' ');
    return { term: t.term, label, named, bigram: t.bigram, count: t.count, recent: t.recent, earlier: t.earlier, engagement: t.engagement };
  }).filter((t) => {
    const words = t.term.split(' ');
    if (t.bigram) return t.count >= 2 && !words.every(generic);
    if (generic(t.term)) return false;
    return t.named ? t.count >= 2 : t.count >= 5;
  });
  const longer = (t) => list.some((p) => p !== t && p.term.split(' ').length > t.term.split(' ').length && ` ${p.term} `.includes(` ${t.term} `) && p.count >= t.count * 0.7);
  return list
    .filter((t) => !longer(t))
    .sort((a, b) => (Number(b.named || b.bigram) - Number(a.named || a.bigram)) || b.count - a.count);
}
