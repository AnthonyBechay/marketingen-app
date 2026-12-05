# marketingen — multi-tenant social post generator

A self-hostable SaaS that turns ideas into branded Instagram carousels and stories. Each user manages multiple projects (one per brand). Each project has its own brand identity, campaign queue, and post history. Claude generates the post content; Playwright renders the slides; Cloudflare R2 stores the images.

**Stack:** Next.js 16 App Router · TypeScript · Tailwind CSS v4 · Prisma + PostgreSQL · Anthropic SDK · Playwright · Cloudflare R2 (S3-compatible) · Coolify-friendly Docker.

---

## Features

- **Multi-tenant auth** — register / login / logout with bcrypt + httpOnly session cookies.
- **Per-user projects** — one workspace per brand. Switch between them freely.
- **Brand editor** — colors (color pickers), logo SVG, fonts, voice, audience, pricing anchors, hashtag pool, default CTA. The renderer reads all of this so every generated slide matches.
- **Campaign editor** — define content pillars, tone rules, idea queue. Or click _"Help me build a campaign"_ and Claude drafts pillars + an 8-12 idea queue from a brief.
- **AI post generation** — pull from queue or describe a fresh idea. The system prompt embeds your brand voice and the last 8 published posts so Claude doesn't repeat angles.
- **7 slide types** — cover, numbered, comparison, cta, terminal, case_study, feature_grid. Plus 21 Lucide-style icons.
- **R2 image storage** — every slide PNG uploads to your bucket. Public URLs in the post detail view.
- **Post management** — mark posted (auto-stamps `postedAt`), mark draft, archive, delete (also cleans up R2).
- **Copy caption** — one click to clipboard; paste straight into Instagram.

---

## Local development

### Prerequisites

- Node 22+ and pnpm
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

For each post, the system prompt sent to Claude includes:

1. **Brand voice + audience + pricing anchors** from `Brand`.
2. **Active content pillars + tone rules** from `Campaign`.
3. **Last 8 published post summaries** (memory) so it picks an angle that hasn't been used.
4. **The 7 slide-type schemas** + the icon library + brand-specific defaults.

Claude returns a JSON post (`{name, caption, slides: [...]}`) through structured outputs, so the reply always matches the Zod schema in `lib/ai-post.ts`. The dispatcher in `lib/slides.ts` turns each slide spec into HTML, Playwright renders to PNG, and `lib/r2.ts` uploads. The post + slide URLs are persisted in `Post`.

When pulled from the queue (`generateFromQueueAction`), the queue item is removed in the same transaction as the post creation — so a successful generate decrements the queue, a failure leaves it intact.

---

## Database schema (overview)

- `User` ← `Session` (cookie-backed sessions, no NextAuth)
- `User` → `Project[]`
  - `Project` 1:1 `Brand` (colors, logo, voice, fonts, anchors, hashtags)
  - `Project` 1:1 `Campaign` (goal, pillars, tone rules)
  - `Project` → `QueueItem[]` (ordered idea queue)
  - `Project` → `Post[]` (generated posts: caption, slidesJson, imageUrls, status)

Cascade deletes wired everywhere — deleting a project nukes its brand, campaign, queue, and posts.

---

## Roadmap (good first PRs)

- Edit a post's slides JSON in-app and re-render
- Cron-mode for auto-generating from queue on a schedule
- Per-user usage tracking and rate limiting
- Stripe billing for paid tiers

---

Built by [Anthony Bechay](https://bechai.ai). MIT.
