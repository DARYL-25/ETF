-- Newsletter sign-ups from the footer and /newsletter. Anyone may sign up; nobody can read the list through the
-- API. The owner exports it from the Supabase table editor. One row per address: a second sign-up is ignored.
create table if not exists public.newsletter_subscribers (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  email text not null check (char_length(email) between 5 and 254 and email like '%_@_%'),
  lang text not null default 'en' check (lang in ('en', 'fr')),
  source text check (char_length(source) <= 60),
  consent_text text not null check (char_length(consent_text) <= 400),
  unsubscribed_at timestamptz
);
create unique index if not exists newsletter_subscribers_email on public.newsletter_subscribers (lower(email));

alter table public.newsletter_subscribers enable row level security;

create policy "Anyone can sign up to the newsletter" on public.newsletter_subscribers
  for insert to anon, authenticated
  with check (unsubscribed_at is null);

grant insert (email, lang, source, consent_text) on public.newsletter_subscribers to anon, authenticated;
