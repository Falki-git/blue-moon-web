# Blue Moon Apartment — CLAUDE.md

## Project Overview

Marketing website for **Blue Moon Apartment**, a luxury 2-bedroom short-term rental in Mandre, Croatia (island of Pag). The site drives direct bookings, showcases the property, and serves as an alternative to OTAs (Booking.com, Airbnb).

**Status: Live (v1.0) — launched 2026-05-08.** Treat all changes as production-affecting.

Operates seasonally (June–September). The site is live in **7 languages** — English (default, unprefixed) plus Croatian, German, Slovenian, Italian, Polish and Czech. See [Internationalization](#internationalization) before touching any user-facing copy.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | [Astro](https://astro.build) ^4.16.0 — static site generator |
| Output | `static` (all pages pre-rendered at build time, 0KB JS shipped by default) |
| Styling | Vanilla CSS — scoped component styles + global design system |
| Fonts | Google Fonts: Playfair Display (serif headings), Nunito (sans-serif body) |
| Hosting | Cloudflare Workers — static assets via `[assets]` binding; `src/worker/index.ts` is the Worker entry point |
| Database | Cloudflare D1 (SQLite at the edge) — reservations, manual date blocks, per-month pricing rules, promo codes, guest data, invoices, crew docs, settings |
| Forms | Worker-handled — `POST /api/contact` → `src/worker/contact.ts`; `POST /api/booking` → `src/worker/booking.ts` — both use Resend email API + Cloudflare Turnstile |
| Interactivity | Vanilla JS inline `<script>` blocks only — no frontend framework |

## Key Directories

```
src/
  layouts/          # BaseLayout.astro (root shell), PageLayout.astro (inner-page hero wrapper)
  components/       # Nav, Footer, WhatsAppButton, CookieBanner, BookingCalendar
    pages/          # One *Content.astro per page — the shared body both locale routes render
  pages/            # File-based routes — English at the root, other languages under [lang]/
  styles/           # global.css — CSS variables, resets, utility classes
  assets/
    gallery/        # Real apartment & destination photos — processed by Astro Image at build time
  i18n/             # en/hr/de/si/it/pl/cz.json translation strings + utils.ts (lang maps, lookup)
  worker/
    index.ts        # Worker entry point — routes all /api/* paths, serves assets
    contact.ts      # Contact form handler (Resend + Turnstile)
    booking.ts      # Booking form + availability API (creates reservations in D1, fires emails)
    admin.ts        # Admin dashboard API (list/approve/decline reservations, manage blocks, set pricing)
    crew.ts         # Cleaning-crew API — crew login, guest list, reference docs
    auth.ts         # Session cookie auth for admin and crew; signed decision tokens for owner emails
    db.ts           # D1 query layer — reservations, manual_blocks, pricing_rules, settings,
                    #   cleaning_guests, guest_stay_ranges, invoices, crew_docs, promo_codes tables
    email.ts        # Email builders (owner notification; guest pending/deposit/approved/welcome/eVisitor/invoice)
    invoice.ts      # Bilingual PDF invoice generation (pdf-lib + embedded DejaVu fonts)
    pricing.ts      # Per-month pricing logic, season config, deposit calculation
    promo.ts        # Promo codes — code format/generation, applying a code's per-month prices
public/
  images/           # logo.svg, nav-logo.svg, og-image.jpg, favicon.svg
  robots.txt        # Crawler directives; references sitemap-index.xml
  _redirects        # Cloudflare Workers static-asset redirect rules
  _headers          # Cloudflare Workers static-asset security/cache headers
```

Page copy lives in the `src/i18n/*.json` files rather than inline in the `.astro` files. Layout and styling stay in the components. Data that changes without a rebuild — availability, occupied dates, per-month pricing — lives in Cloudflare D1 and is fetched client-side from `/api/availability` on the booking page.

## Build & Dev Commands

```bash
npm run dev       # Dev server at localhost:4321
npm run build     # Static build → /dist
npm run preview   # Preview production build locally
```

No test or lint scripts are configured.

## Key Config Files

| File | Purpose |
|------|---------|
| `astro.config.mjs` | Site URL (`https://bluemoonmandre.eu`), `output: 'static'` mode, `@astrojs/sitemap` integration |
| `wrangler.toml` | Cloudflare Workers config — Worker entry, assets binding, env vars, D1 bindings (dev + production) |
| `src/styles/global.css` | CSS custom properties (colors, shadows, spacing), utility classes |
| `src/env.d.ts` | Astro TypeScript ambient declarations |

## Pages

Localized pages exist twice: `src/pages/<page>.astro` serves English at `/<page>`, and `src/pages/[lang]/<page>.astro` serves the other six at `/<lang>/<page>`. Both are thin shells around the same `src/components/pages/*Content.astro`.

| File | Route | Notes |
|------|-------|-------|
| `src/pages/index.astro` | `/` | Homepage — hero, features, pricing teaser, reviews |
| `src/pages/apartment.astro` | `/apartment` | Full property details with image carousels |
| `src/pages/gallery.astro` | `/gallery` | Photo gallery with Astro Image component, JS filter, lightbox |
| `src/pages/pricelist.astro` | `/pricelist` | Rates, policies, check-in times |
| `src/pages/booking.astro` | `/booking` | Direct booking page — calendar, availability fetch, pricing calc, guest form + Turnstile |
| `src/pages/contact.astro` | `/contact` | Short inquiry form → `/api/contact` |
| `src/pages/about-mandre.astro` | `/about-mandre` | Destination guide with image carousels and Google Maps embed |
| `src/pages/reviews.astro` | `/reviews` | Guest testimonials |
| `src/pages/directions.astro` | `/directions` | Travel info with Google Maps embed |
| `src/pages/guest-guide.astro` | `/guest-guide` | Pre-arrival guide sent to booked guests — arrival, parking, Wi-Fi, house notes (noindex) |
| `src/pages/[lang]/*.astro` | `/<lang>/…` | The same ten pages for hr, de, si, it, pl, cz |

Single-locale, English-only routes:

| File | Route | Notes |
|------|-------|-------|
| `src/pages/booking/confirm.astro` | `/booking/confirm` | Post-submission confirmation screen (noindex) |
| `src/pages/admin/login.astro` | `/admin/login` | Password login for admin (noindex) |
| `src/pages/admin/index.astro` | `/admin` | Reservations dashboard — pending/confirmed/declined, manual blocks, pricing (noindex) |
| `src/pages/cleaning/login.astro` | `/cleaning/login` | Password login for the cleaning crew (noindex) |
| `src/pages/cleaning/index.astro` | `/cleaning` | Cleaning-crew guest list from `/api/crew/guests`, plus doc links (noindex) |
| `src/pages/cleaning/docs/index.astro` | `/cleaning/docs` | Crew reference docs rendered from `/api/crew/docs` (noindex) |
| `src/pages/404.astro` | 404 | Custom error page |

## Internationalization

`src/i18n/utils.ts` holds `SUPPORTED_LANGS` (`en, hr, de, si, it, pl, cz`), the hreflang and `Intl` locale maps, and `getTranslations(lang)`.

`getTranslations` deep-merges the locale file over `en.json`, and treats `null`/`undefined`/`""` as "not yet translated". **A key missing from a locale file silently falls back to English rather than failing the build** — so a half-finished copy change looks fine locally and ships English text to six languages.

**IMPORTANT**: any change to user-facing copy must be applied to all seven `src/i18n/*.json` files — including new keys. `en.json` is the schema (`type Translations = typeof en`); add the key there first, then translate it everywhere else.

Copy edits go in the JSON files, never inline in the `.astro` components.

**Years**: never write a year into the copy. Use `{{season}}` (the current season — Season 2027 runs 1 Nov 2026 – 31 Oct 2027, see `src/worker/season.ts`) or `{{year}}` (calendar year, for copyright). `getTranslations` fills them in at build time, so a deploy after 1 November moves the site to the new season. Online booking for each new season starts **closed** until the owner opens it in Admin → Settings.

## Images

Two patterns coexist:

**Real photos (Astro `<Image>` component)** — The gallery page and all carousels (apartment, about-mandre) use real photos from `src/assets/gallery/`. Astro processes these at build time for optimized output.

**CSS placeholder divs** — Some page sections (hero backgrounds, static apartment detail shots) still use `.img-ph` + category modifier classes (`.ph-terrace`, `.ph-sea`, etc.) defined in `src/styles/global.css:207`. These are `<div>` elements with gradient placeholders. When replacing with real images, swap for `<img>` or Astro `<Image>` components, keeping any aspect-ratio wrapper class.

## Git Branching Workflow

### Branch purposes
| Branch | Purpose |
|--------|---------|
| `main` | Production only — always 100% identical to what is live on Cloudflare Workers. Never commit or push here directly. |
| `development` | Integration branch for all ongoing work. The default base for new branches. |
| Feature/fix branches | Short-lived branches cut from `development`, merged back via PR. |

### Workflow for any change
1. Branch from `development`: `git checkout development && git checkout -b <branch-name>`
2. Make changes on the feature/fix branch
3. Open a PR targeting `development` (never `main`)
4. Merge into `development` when ready

**IMPORTANT**: Never commit or push until the user explicitly asks. Make edits freely, then stop and wait for the go-ahead.

### Deploying to production
**IMPORTANT**: Never open a PR from `development` → `main` on your own initiative. Only open this PR when the user explicitly asks for it (e.g., "create a PR to main", "open the deployment PR"). Never merge `development` into `main` directly. 

1. When the user requests it, open a PR from `development` → `main`
2. User reviews, approves, and merges the PR
3. After user confirms the merge, sync `development`: `git checkout development && git merge main`
4. Continue new work from `development`

**IMPORTANT**: If a user doesn't specify details of opening a PR, always assume the user means opening a PR from a feature/bugfix branch against the `development` branch.

## Additional Documentation

- [`.claude/docs/architectural_patterns.md`](.claude/docs/architectural_patterns.md) — Recurring patterns, component conventions, CSS system; check when adding pages, components, or significant styling.
