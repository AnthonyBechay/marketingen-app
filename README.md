# marketingen — multi-tenant social post generator

A self-hostable SaaS that turns ideas into branded Instagram carousels and stories. Each user manages multiple projects (one per brand). Each project has its own brand identity, campaign queue, and post history. Claude generates the post content; Playwright renders the slides; Cloudflare R2 stores the images.

**Stack:** Next.js 16 App Router · TypeScript · Tailwind CSS v4 · Prisma + PostgreSQL · Anthropic SDK · Playwright · Cloudflare R2 (S3-compatible) · Coolify-friendly Docker.

---

## Features

- **Multi-tenant auth**: register / login / logout with bcrypt + httpOnly session cookies.
- **One project per client**: each has its own brand kit, campaign, idea queue and posts.
- **Import a brand from a website**: paste the client's URL (on project creation or on the Brand page). Headless Chromium loads the site, measures the colors actually painted on screen, the fonts in use and the logo, takes a screenshot, and Claude maps it all onto the brand palette and drafts voice, audience, hashtags and CTA. You pick which parts to keep. Fonts are matched to Google Fonts; the logo is copied to R2.
- **Live slide preview** on the Brand page (Instagram and LinkedIn styles) before saving.
- **Guided setup**: a checklist on the overview, a "next step" bar on every project page and dots on tabs that still need setup.
- **Platform-specific posts**: Instagram posts get bold visuals, a punchy hook and 8ish hashtags; LinkedIn posts get clean, report-style slides, insight-led copy and few hashtags. Choosing both makes one version per platform.
- **Full generation control**: number of posts (1-10 per run, max 12 posts), platforms, format (auto, single, carousel, story, case study, LinkedIn text-only), slides per carousel, image shape (4:5 or 1:1), tone, caption length, hashtags, emoji, pillar, language (RTL for Arabic), CTA and extra instructions. Batches are planned first so each post has a distinct angle.
- **Background generation**: runs in the server process, the Generate page shows progress and links each post as it lands. "Fill week" on the Calendar uses the same runner and schedules each post on its platform.
- **9 on-brand slide types**: cover, numbered, comparison, feature_grid, big_stat, quote, case_study, terminal, cta. Colors, heading/body fonts and logo come from the brand; light and dark backgrounds both work; long text auto-shrinks to fit.
- **Edit slide text and re-render** on the post page, or re-render after changing the brand.
- **Publishing**: Instagram (single, carousel, story; JPEG as Instagram requires) and LinkedIn (single image, multi-image, text-only) with scheduling via cron.

---

## Local development

### Prerequisites

- Node 22 or 24 LTS and pnpm (`.nvmrc` says 22; Prisma 7 warns on Node 25)
- Postgres (any 14+; v16 in the compose file)
- An Anthropic API key
- A Cloudflare R2 bucket with public access enabled, plus an API token

### Setup

```bash
git clone https://github.com/AnthonyBechay/marketingen-app.git
cd marketingen-app
pnpm install

cp .env.example .env.local
# fill in DATABASE_URL, ANTHROPIC_API_KEY, R2_*

pnpm db:migrate                  # create tables
pnpm dev                         # http://localhost:3000
```

For Playwright to render slides locally, install Chromium once:

```bash
pnpm exec playwright install chromium
```

### Local Postgres in a container

```bash
cp .env.example .env.local       # fill in ANTHROPIC_API_KEY and R2_*
docker compose -f docker-compose.dev.yml up -d   # just Postgres
pnpm db:migrate
pnpm dev
```

App on `localhost:3000`, Postgres on `localhost:5432`.

---

## Deploying to Coolify

This repo follows the same pattern as PropGroup and Mozuk: external Postgres on your Hetzner server, app on the `coolify` network, no `ports:` exposed (Coolify's reverse proxy handles it), migrations chained into the compose `command:`.

### Steps

1. **Postgres** — already on your Hetzner server (or create a Coolify Postgres service). Just need the connection string.
2. **R2 bucket** in Cloudflare:
   - Create a bucket (e.g. `marketingen`).
   - In bucket _Settings_, enable public access (gives you a `pub-xxxxx.r2.dev` URL) **or** attach a custom domain.
   - In _Manage R2 API tokens_, create an _Object Read & Write_ token scoped to the bucket.
3. **New Application in Coolify**, point at https://github.com/AnthonyBechay/marketingen-app, build pack = Docker Compose.
4. **Environment variables** in the Coolify UI:

   | Var | Example |
   |---|---|
   | `DATABASE_URL` | `postgresql://user:pw@your-hetzner-host:5432/marketingen` |
   | `ANTHROPIC_API_KEY` | `sk-ant-...` |
   | `ANTHROPIC_MODEL` | optional, defaults to `claude-opus-5-5` (e.g. `claude-sonnet-5-5` for lower cost) |
   | `R2_ACCOUNT_ID` | your Cloudflare account id |
   | `R2_ACCESS_KEY_ID` | from the R2 token |
   | `R2_SECRET_ACCESS_KEY` | from the R2 token |
   | `R2_BUCKET` | `marketingen` |
   | `R2_PUBLIC_URL` | `https://pub-xxxxx.r2.dev` (or your custom domain) |

5. **Domain** — point your domain at the app in Coolify's UI. The container exposes port 3000; Coolify does the rest.
6. Deploy. The compose `command:` runs `prisma migrate deploy` then starts the server. The `/api/health` endpoint backs the healthcheck.

Subsequent pushes auto-deploy.

---

## Social publishing (Instagram + LinkedIn)

Each project can connect Instagram Business/Creator accounts and LinkedIn
profiles or pages on the **Connections** tab. Connected posts can be
published right away or scheduled from the post page and the calendar.

### One-time OAuth app setup

OAuth app credentials live in the database and are managed by an admin at
**/admin/oauth** (admins = `ADMIN_EMAILS`). Env vars
(`INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET` / `INSTAGRAM_REDIRECT_URI`,
`LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` / `LINKEDIN_REDIRECT_URI`)
are only a fallback when no row exists.

- **Instagram**: Meta app with the *Instagram API with Instagram Login*
  product. Use the Instagram app ID/secret from that product, and add
  `https://YOUR-DOMAIN/api/oauth/instagram/callback` as a redirect URI.
  The account must be Business or Creator; no Facebook Page needed.
- **LinkedIn**: app with *Sign In with LinkedIn using OpenID Connect* and *Share on LinkedIn*;
  redirect URI `https://YOUR-DOMAIN/api/oauth/linkedin/callback`. Set
  `LINKEDIN_ENABLE_ORG_POSTING=true` only after LinkedIn approves the
  Community Management API.

Also set `SESSION_SECRET` (signs OAuth state) and `CRON_SECRET`.

### Scheduling cron

`/api/cron/publish-scheduled` publishes every post whose `scheduledFor`
time has passed. Call it every minute.

**In Coolify**: New Resource → **Scheduled Task**, schedule `* * * * *`,
with the same `CRON_SECRET` env var and the command:

```
curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" \
     https://YOUR-DOMAIN/api/cron/publish-scheduled
```

### What can be published

| Format | Instagram | Notes |
|---|---|---|
| `single` | IMAGE | One 1080×1350 feed post |
| `carousel` / `case-study` | CAROUSEL | 2–10 slides; Instagram caps at 10 |
| `story` | STORIES | One image; no stickers/links via API |

Meta fetches images straight from `R2_PUBLIC_URL`, so the bucket must stay
public. Instagram long-lived tokens (60 days) are refreshed automatically
when a publish happens with less than 7 days left; an expired connection
shows a **Reconnect** button.

---

## How the AI generation works (short version)

`lib/generation.ts` runs each "Generate" click as a `GenerationJob`:

1. With more than one post from one idea, `planBatch()` asks Claude for N distinct angles first.
2. For each idea and platform, `generateAiPost()` (`lib/ai-post.ts`) sends a system prompt with the brand voice, audience and facts, campaign pillars and house rules, the platform playbook (Instagram vs LinkedIn), the user's settings and the last 15 posts (so angles aren't repeated). Structured outputs guarantee the reply matches the Zod schema.
3. `lib/slides.ts` turns each slide into HTML in the platform's visual style; `lib/render.ts` screenshots it with Playwright as JPEG (shrinking text that would overflow) and uploads to R2 under a versioned key.
4. The post is saved with its platform and settings, and queue items used are removed once their post exists.

Website import lives in `lib/brand-extract.ts`; every URL and every request the page makes passes the SSRF guard in `lib/safe-url.ts` (public hosts only).

Set `CHROMIUM_PATH` to use an installed Chrome instead of Playwright's bundled Chromium (handy on a Mac).

---

## Database schema (overview)

- `User` ← `Session` (cookie-backed sessions, no NextAuth)
- `User` → `Project[]`
  - `Project` 1:1 `Brand` (colors, logo, voice, fonts, anchors, hashtags)
  - `Project` 1:1 `Campaign` (goal, pillars, tone rules)
  - `Project` → `QueueItem[]` (ordered idea queue)
  - `Project` → `Post[]` (generated posts: caption, slidesJson, imageUrls, status, platform, options)
  - `Project` → `GenerationJob[]` (background generation runs and their progress)

Cascade deletes wired everywhere — deleting a project nukes its brand, campaign, queue, and posts.

---

## Roadmap (good first PRs)

- Cron-mode for auto-generating from queue on a schedule
- Per-user usage tracking and rate limiting
- Stripe billing for paid tiers

---

Built by [Anthony Bechay](https://bechai.ai). MIT.
