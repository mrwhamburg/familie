# Familien-App (eigene Version mit Supabase + GitHub Pages)

Die vollständige Schritt-für-Schritt-Anleitung liegt als Dokument bei Claude:
„Anleitung: Familien-App mit Supabase & GitHub einrichten“.

Kurzfassung:
1. Supabase-Projekt anlegen (Free, Region Frankfurt).
2. Alle Dateien dieses Ordners außer dem Ordner „NICHT-bei-GitHub-hochladen“ in ein GitHub-Repository `familie` hochladen, GitHub Pages einschalten.
3. `setup.html` auf eurer GitHub-Pages-Adresse öffnen und den Schritten folgen.
4. Auf jedem iPhone: App in Safari öffnen → Zum Home-Bildschirm → anmelden → Benachrichtigungen einschalten.

Dateien:
- index.html, supabase-adapter.js, config.js, sw.js, manifest.webmanifest, Icons – die App
- setup.html – Einrichtungs-Helfer (erzeugt Schlüssel und fertige Texte)
- supabase/schema.sql – Datenbank, Zugriffsregeln, Echtzeit, Speicher, Zeitplan
- NICHT-bei-GitHub-hochladen/daten-umzug.sql – bisherige Daten (enthält deine PIN, nur in Supabase einfügen, nicht hochladen)
- supabase/functions/notify/index.ts – Server-Funktion (Push, Telegram, Erinnerungen, Kalender-Abo)
