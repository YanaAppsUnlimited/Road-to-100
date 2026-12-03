# Road to 100 — VA Disability Rating Tracker

**Live app:** https://roadto100vet.netlify.app

A web / mobile app that helps veterans estimate their VA combined disability rating and monthly compensation, track appointments and claims, and stay organized through the claims process.

> Estimates only — not an official VA decision. Always confirm ratings and pay with VA.gov or an accredited VSO.

## Features

- **Rating tracker** — combined-rating math per 38 CFR 4.25 / 4.26 (bilateral factor included)
- **2027 pay tables** — updated to VA.gov's official December 1, 2026 compensation rates (100% alone: $4,080.37; SMC-K: $144.91)
- **Appointment tracker** — keep C&P exams and VA appointments in one place
- **My Claims** — track claim status and notes
- **Account** — Supabase-backed sign-in with row-level security; feedback form built in
- **Installable PWA** — works on iPhone and Android via Capacitor builds

## Tech stack

- Vite + vanilla JavaScript
- Capacitor (iOS / Android wrappers)
- Supabase (Postgres + Auth, row-level security)
- Netlify (hosting, auto-deploys from this repo)

## Run locally

```bash
npm install
npm run dev
```

Copy `.env.example` values into a local `.env` (never commit real keys):

```
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
```

## About the builder

Built by Ayana Taylor — IT professional (Systems Administration, AWS data center operations) and disabled veteran, building practical tools for veterans, families, and learners.

More projects: https://github.com/YanaAppsUnlimited
