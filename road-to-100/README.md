# Road to 100

A VA combined disability rating tracker for the web, iPhone and Android. It has the same Tracker, Appointment Tracker, My Claims, Games and Account tabs as the Claude version, with real username and password accounts.

- **Web app:** a fast static site you can host free on Netlify, Vercel or Cloudflare Pages. People can also add it to their home screen.
- **iPhone and Android apps:** the same code, packaged with [Capacitor](https://capacitorjs.com).
- **Accounts and data:** [Supabase](https://supabase.com) handles sign-in (passwords are hashed by Supabase, never stored by the app) and stores each person's profile, appointments and claims. Row level security makes them private to their owner. The high score board is public.
- **VA rules and rates:** these live in one data file, `src/va-rules.json`, published at `/va-rules.json`. Every copy of the app checks that file at launch, so new VA rates reach the website and the phone apps without a new app store release. See `WATCHER.md`.

## What's in the folder

| Path | What it is |
|---|---|
| `index.html` | Page layout and styles |
| `src/main.js` | App logic: ratings math, charts, pay, games, appointments, claims, sign-in |
| `src/va-rules.json` | VA milestones, pay and SMC rates, claim steps, "rules current as of" line |
| `src/pay.js`, `src/rules.js` | Pay math and the rules-file shape check (shared with `scripts/check-rules.mjs`) |
| `src/backend.js`, `src/config.js` | Supabase sign-in and storage, and your project settings |
| `supabase/schema.sql` | Database tables, privacy rules and account functions |
| `scripts/check-rules.mjs` | Checks `va-rules.json`; runs before every build |
| `public/` | Icons, web app manifest, offline support, privacy policy draft |
| `capacitor.config.json` | iPhone and Android app settings |

## 1. Set up Supabase (accounts and data)

1. Create a free project at supabase.com.
2. In **SQL Editor**, paste all of `supabase/schema.sql` and click **Run**.
3. In **Authentication > Sign In / Providers > Email**, turn **off** "Confirm email". People sign in with a username, and the app never sends email. Leave the Email provider itself on.
4. In **Project Settings > API**, copy the **Project URL** and the **anon public** key.
5. Copy `.env.example` to `.env` and paste them in:

   ```
   VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
   VITE_SUPABASE_ANON_KEY=your-anon-key
   ```

   The anon key is meant to be public. The rules in `schema.sql` are what keep each person's data private. Never put the `service_role` key in this app.

## 2. Run it on your computer

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm run dev
```

Then open the address it prints. `npm run build` makes the finished site in `dist/`.

## 3. Put the website online

1. Put this folder in a GitHub repository (a private one is fine).
2. In Netlify, Vercel or Cloudflare Pages, import the repository. Use build command `npm run build` and output folder `dist`.
3. Add the same `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` values as environment variables in the host's settings.
4. Optional: connect your own domain.

Every change pushed to the repository republishes the site automatically. That includes the rules watcher's updates to `va-rules.json`.

## 4. Build the iPhone and Android apps

Before building the phone apps, add the full address of your published rules file to `.env`. The phone apps don't run on your website, so they need to know where to look:

```
VITE_RULES_URL=https://your-site.example.com/va-rules.json
```

Also change `appId` in `capacitor.config.json` to an ID you own, written as a reversed domain (for example `com.yourname.roadto100`). It can't be changed after the app is published.

**Android** (Windows, Mac or Linux, with [Android Studio](https://developer.android.com/studio)):

```
npx cap add android      # first time only
npm run android          # builds, syncs and opens Android Studio
```

In Android Studio, use **Build > Generate Signed App Bundle** and upload the `.aab` to Google Play Console.

**iPhone** (needs a Mac with Xcode, or a cloud build service such as Ionic Appflow or Codemagic):

```
npx cap add ios          # first time only
npm run ios              # builds, syncs and opens Xcode
```

In Xcode, set your team under Signing & Capabilities, then **Product > Archive** and upload to App Store Connect.

App icons: use `public/icons/icon-1024.png` as the source. The `@capacitor/assets` tool can generate every size from it, or you can use Xcode and Android Studio's icon tools.

After any code or rules change, run `npm run android` or `npm run ios` again to update the native projects.

## Before you submit to the app stores

- **Privacy policy:** both stores require one at a public web address. `public/privacy.html` is a starting draft that describes what this app stores. Fill in the bracketed parts and review it, ideally with someone who knows privacy law. It's published at `/privacy.html`.
- **Account deletion:** Apple requires that people can delete their account inside the app. The Account tab has **Delete my account and sign-in**, which permanently removes the account and everything in it.
- **App review notes:** give Apple and Google a test username and password, since most features are behind sign-in. Mention that the app is an independent planning tool and isn't affiliated with or endorsed by the Department of Veterans Affairs.
- **Data safety forms:** Google Play's Data safety form and Apple's App Privacy labels should list the account username, profile details, and the appointment and claim notes people enter, as data linked to the user and not used for tracking.

## Known limits

- **Forgotten passwords:** there's no email reset yet, because accounts use usernames rather than emails. You can set a new password for someone in Supabase under **Authentication > Users**. Adding an optional recovery email is a good next step.
- **Ratings and pay settings:** like the Claude version, these are saved on each device, not in the account.
- **Reminders:** appointment reminders show while the app is open. The calendar buttons add phone alerts. Push notifications would need an extra Capacitor plugin.
- **`AUTH_EMAIL_DOMAIN`:** don't change this setting (in `src/config.js`) after people sign up, or they won't be able to sign in. Each username is stored internally as an address on this domain, but no email is ever sent there.
