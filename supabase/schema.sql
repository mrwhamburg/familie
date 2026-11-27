-- ============================================================
-- Familien-App · Datenbank-Einrichtung für Supabase
-- Einmal komplett im Supabase SQL-Editor ausführen.
-- Platzhalter {{PROJECT_URL}}, {{CRON_SECRET}} und {{ICS_KEY}}
-- füllt der Einrichtungs-Helfer (setup.html) automatisch aus.
-- ============================================================

-- 1) Eine Tabelle für alle Daten der App (Aufgaben, Termine, Chat …)
create table if not exists public.docs (
  col        text        not null,
  id         text        not null,
  data       jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (col, id)
);
create index if not exists docs_col_idx on public.docs (col);
create index if not exists docs_chat_at_idx on public.docs (((data->>'at')::numeric)) where col = 'chat';
alter table public.docs replica identity full;

-- 2) Zugriff nur für angemeldete Familien-Konten
alter table public.docs enable row level security;
drop policy if exists "familie lesen"    on public.docs;
drop policy if exists "familie anlegen"  on public.docs;
drop policy if exists "familie aendern"  on public.docs;
drop policy if exists "familie loeschen" on public.docs;
create policy "familie lesen"    on public.docs for select to authenticated using (true);
create policy "familie anlegen"  on public.docs for insert to authenticated with check (col not in ('notilog'));
create policy "familie aendern"  on public.docs for update to authenticated using (col not in ('notilog')) with check (col not in ('notilog'));
create policy "familie loeschen" on public.docs for delete to authenticated using (col not in ('notilog'));

-- 3) Teil-Änderung eines Eintrags (wie "update" in der App)
create or replace function public.doc_merge(p_col text, p_id text, p_patch jsonb)
returns jsonb language sql security invoker as $$
  update public.docs
     set data = data || p_patch, updated_at = now()
   where col = p_col and id = p_id
  returning data;
$$;
grant execute on function public.doc_merge(text, text, jsonb) to authenticated;

-- 4) Echtzeit (Chat, Timer, Aufgaben sofort auf allen Geräten)
do $$ begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'docs') then
    execute 'alter publication supabase_realtime add table public.docs';
  end if;
end $$;

-- 5) Privater Speicher für Fotos, GIFs und Sprachnachrichten
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', false, 26214400)
on conflict (id) do nothing;
drop policy if exists "familie medien lesen"    on storage.objects;
drop policy if exists "familie medien hochladen" on storage.objects;
drop policy if exists "familie medien loeschen" on storage.objects;
create policy "familie medien lesen"     on storage.objects for select to authenticated using (bucket_id = 'media');
create policy "familie medien hochladen" on storage.objects for insert to authenticated with check (bucket_id = 'media');
create policy "familie medien loeschen"  on storage.objects for delete to authenticated using (bucket_id = 'media');

-- 6) Benachrichtigungen: bei neuen/geänderten Einträgen die Server-Funktion aufrufen
create extension if not exists pg_net;
create or replace function public.docs_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.col in ('chat', 'play', 'done', 'redeem', 'nudges', 'expenses') then
    perform net.http_post(
      url     := '{{PROJECT_URL}}/functions/v1/notify?route=event',
      headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', '{{CRON_SECRET}}'),
      body    := jsonb_build_object(
                   'type', tg_op, 'col', new.col, 'id', new.id,
                   'record', new.data - 'thumb' - 'gif',
                   'old', case when tg_op = 'UPDATE' then old.data - 'thumb' - 'gif' else null end)
    );
  end if;
  return new;
end $$;
drop trigger if exists docs_notify on public.docs;
create trigger docs_notify after insert or update on public.docs
  for each row execute function public.docs_notify();

-- 7) Alle 5 Minuten: Erinnerungen, Spielzeit-Ende, Morgen-Übersicht
create extension if not exists pg_cron;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'familie-tick') then
    perform cron.unschedule('familie-tick');
  end if;
end $$;
select cron.schedule(
  'familie-tick', '*/5 * * * *',
  $cron$ select net.http_post(
           url     := '{{PROJECT_URL}}/functions/v1/notify?route=tick',
           headers := '{"content-type":"application/json","x-cron-secret":"{{CRON_SECRET}}"}'::jsonb,
           body    := '{}'::jsonb) $cron$
);

-- 8) Geheimer Schlüssel für das Kalender-Abo (nur für angemeldete Nutzer lesbar)
insert into public.docs (col, id, data)
values ('config', 'secret', jsonb_build_object('icsKey', '{{ICS_KEY}}'))
on conflict (col, id) do update set data = public.docs.data || excluded.data;

-- 9) Geschützte Tabelle für Geheimschlüssel der Server-Funktion (kein Zugriff für App-Nutzer)
create table if not exists public.app_secrets (name text primary key, value text not null);
alter table public.app_secrets enable row level security;
revoke all on public.app_secrets from anon, authenticated;

-- 10) Nur freigeschaltete E-Mail-Adressen sehen Daten (Schutz, falls sich jemand Fremdes registriert)
create table if not exists public.family_members_login (email text primary key);
alter table public.family_members_login enable row level security;
revoke all on public.family_members_login from anon, authenticated;
create or replace function public.is_family() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.family_members_login where lower(email) = lower(coalesce(auth.jwt()->>'email', '')))
$$;
grant execute on function public.is_family() to authenticated;
drop policy if exists "familie lesen"    on public.docs;
drop policy if exists "familie anlegen"  on public.docs;
drop policy if exists "familie aendern"  on public.docs;
drop policy if exists "familie loeschen" on public.docs;
create policy "familie lesen"    on public.docs for select to authenticated using (public.is_family());
create policy "familie anlegen"  on public.docs for insert to authenticated with check (public.is_family() and col not in ('notilog'));
create policy "familie aendern"  on public.docs for update to authenticated using (public.is_family() and col not in ('notilog')) with check (public.is_family() and col not in ('notilog'));
create policy "familie loeschen" on public.docs for delete to authenticated using (public.is_family() and col not in ('notilog'));
drop policy if exists "familie medien lesen"     on storage.objects;
drop policy if exists "familie medien hochladen" on storage.objects;
drop policy if exists "familie medien loeschen"  on storage.objects;
create policy "familie medien lesen"     on storage.objects for select to authenticated using (bucket_id = 'media' and public.is_family());
create policy "familie medien hochladen" on storage.objects for insert to authenticated with check (bucket_id = 'media' and public.is_family());
create policy "familie medien loeschen"  on storage.objects for delete to authenticated using (bucket_id = 'media' and public.is_family());
-- Familien-Login freischalten (E-Mail anpassen):
-- insert into public.family_members_login (email) values ('familie@beispiel.de') on conflict do nothing;

-- Fertig.

-- Rechte (neue Supabase-Projekte vergeben sie nicht mehr automatisch)
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on public.docs to authenticated, service_role;
grant select on public.app_secrets to service_role;
grant select, insert, update, delete on public.family_members_login to service_role;
grant execute on function public.doc_merge(text, text, jsonb) to authenticated, service_role;
grant execute on function public.is_family() to authenticated;
revoke all on public.docs from anon;

-- Benachrichtigungen für alle Änderungen (auch Termine, Aufgaben, Einkauf, Löschen)
create or replace function public.docs_notify() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare rec public.docs;
begin
  rec := coalesce(new, old);
  if rec.col in ('chat','play','done','redeem','nudges','expenses','events','tasks','shop','contacts') then
    perform net.http_post(
      url     := '{{PROJECT_URL}}/functions/v1/notify?route=event',
      headers := jsonb_build_object('content-type','application/json','x-cron-secret',(select value from public.app_secrets where name='CRON_SECRET')),
      body    := jsonb_build_object('type', tg_op, 'col', rec.col, 'id', rec.id,
                   'record', (case when tg_op='DELETE' then old.data else new.data end) - 'thumb' - 'gif' - 'thumbs',
                   'old', case when tg_op='UPDATE' then old.data - 'thumb' - 'gif' - 'thumbs' else null end));
  end if;
  return rec;
end $$;
drop trigger if exists docs_notify on public.docs;
create trigger docs_notify after insert or update or delete on public.docs for each row execute function public.docs_notify();
