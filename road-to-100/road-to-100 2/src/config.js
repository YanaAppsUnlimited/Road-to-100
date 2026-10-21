// Fill these in from your Supabase project: Project Settings > API.
// The anon key is meant to be public; your data is protected by the row level security rules in supabase/schema.sql.
// You can also set them as VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in a .env file instead of editing this file.
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || "";
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "";

// Where the app checks for updated VA rules and rates at launch (the published copy of src/va-rules.json).
// The website build can use the default. For the iPhone and Android builds set VITE_RULES_URL to the full address,
// e.g. https://roadto100.example.com/va-rules.json, since the phone apps don't run on your website.
export const RULES_URL = import.meta.env.VITE_RULES_URL || "/va-rules.json";

// Optional: an email address shown in the Feedback section ("Or email us at ...").
// Leave it empty to show only the feedback form. Set VITE_CONTACT_EMAIL in Netlify to add it later.
export const CONTACT_EMAIL = import.meta.env.VITE_CONTACT_EMAIL || "";
