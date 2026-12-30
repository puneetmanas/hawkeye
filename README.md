# Hawkeye

**Outside-in company intelligence.** Enter a company's website and get one clear readout built from publicly available information, in about two minutes.

**[Try it live](https://gethawkeye.vercel.app)**, or open one of the ready-made sample readouts for Firecrawl, Clay and smallcase.

![Hawkeye link preview](public/assets/og.png)

## Why I built it

Every company has a public story, and not all of it is on its website. What customers complain about, which teams are hiring, what the founders keep posting about and what the industry is worried about all sit in different places. Hawkeye pulls them into one page, so you can size up a competitor, a partner or a prospective employer quickly.

## What a readout covers

| Lens | What it shows | Where it looks |
|---|---|---|
| Company and people | Size, location, leaders and what they post about | LinkedIn, the company's own website |
| Hiring | Open roles by team, seniority and location | The careers page first, then job sites |
| Customer reviews | Rating, plus what customers like and dislike | Trustpilot, Capterra or G2, App Store, Google Play |
| Social sentiment | Volume, mood and main themes | Reddit and X |
| Trending keywords | What the communities around the company talk about | Reddit and X |
| News | Recent company, industry and regulatory news, and why it matters | Google News |

Posts, reviews, roles and news link back to their sources wherever a public link exists.

## How it works

1. **Look up.** Hawkeye reads the company's website and LinkedIn page, then shows you which company it found so you can confirm it.
2. **Collect.** Six collectors run in parallel, each with a cap on how much it can fetch.
3. **Check identity.** Many companies share a name. Leaders, apps, review pages and job listings are compared with the confirmed company, and anything that doesn't clearly match is dropped. The CEO and founders always appear, without a profile link when their LinkedIn profile can't be confirmed.
4. **Analyse.** Gemini groups reviews and posts into themes and labels the mood. The counts, ratings and shares on the page are calculated in code.
5. **Stream.** Progress and the finished readout are streamed to the browser in a single request.

## Decisions worth knowing about

- **Gaps are shown, not filled.** When there is too little data for a figure, the readout says so.
- **Claims need evidence.** A team is named as leading the hiring only when it is clearly ahead, a post counts only if it names the company, and a founding year is shown only when a source gives it.
- **Readouts aren't stored online.** On the live site, a finished readout stays in the visitor's browser tab. The server keeps only daily usage counts, using a hashed visitor ID that changes every day.
- **Limits protect a small budget.** There is a daily cap per visitor and for the whole site, plus a minimum balance check before each run.
- **Only public websites can be looked up.** The address a visitor enters is checked at every connection and redirect, so the server can't be pointed at private or internal addresses.
- **No npm dependencies.** The front end is plain HTML, CSS and JavaScript. The back end is plain Node.js.

## Run it locally

You need Node.js 20 or newer.

```bash
git clone https://github.com/puneetmanas/hawkeye.git
cd hawkeye
npm start
```

Then open http://127.0.0.1:4174. On Windows you can also double-click `start.bat`.

Without API keys, the app runs as a walkthrough using Kitepay, a fictional company. For live readouts, copy `.env.example` to `.env` and add your own keys:

| Setting | Used for |
|---|---|
| `APIFY_TOKEN` | LinkedIn, Reddit and X data |
| `GEMINI_API_KEY` | Analysis and identity checks |
| `FIRECRAWL_API_KEY` | Web search and pages that need a browser |

Live runs use your own Apify and Firecrawl credit.

## Project layout

```
public/            the website, plus the sample readouts
api/               serverless entry points for Vercel
server/api.js      request handling, shared by Vercel and the local server
server/pipeline.js runs the collectors and assembles the readout
server/collect.js  LinkedIn, Trustpilot, Reddit, X and news
server/careers.js  job boards and job sites
server/apps.js     App Store and Google Play reviews
server/capterra.js Capterra reviews
server/g2.js       G2 reviews
server/analyse.js  prompts and text analysis
server/limits.js   daily limits
server/core.js     safe fetching, API clients and shared helpers
server.js          local server
```

## Please note

Hawkeye is a personal project for informational purposes only and is not a substitute for due diligence. It is not affiliated with or endorsed by the companies or sources that appear in the readouts. Sample readouts are snapshots from December 2026.

Made by [Puneet Manas](https://puneetmanas.com) with Claude Code.
