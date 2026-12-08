# Waterpolo Shots — Regia, Segnapunti & Overlay Live Pallanuoto

Applicazione web completa in **Next.js (App Router)**, **TypeScript**, **Tailwind CSS** e **Supabase** per gestire partite di pallanuoto in diretta:
- **Elenco Partite (`/matches`)**: filtro tra gare Live, Programmate e Concluse, ricerca squadre e link rapidi.
- **Nuova Partita (`/matches/new`)**: configurazione squadre, colori calottina, roster (calottine 1–15), regole di gara e credenziali RTMP fino a 1080p 60 fps.
- **Controller Bordo Vasca (`/matches/[matchId]/controller`)**: cronometro gara, *shot clock* (28s/18s o 30s/20s), gol con marcatore e situazione, espulsioni temporanee da 20s, conteggio 3 falli, timeout e *Undo*.
- **Overlay Trasparente (`/overlay/[matchId]`)**: sorgente Browser Source pronta per OBS Studio o regia esterna, sincronizzata via Supabase Realtime.
- **Tabellino Live (`/matches/[matchId]/boxscore`)**: parziali per tempo, classifica marcatori, falli per giocatore, play-by-play, generatore capitoli YouTube ed esportazione CSV/JSON.

## Setup rapido

1. Crea un progetto su [Supabase](https://supabase.com) ed esegui lo script SQL in `supabase/schema.sql`.
2. Copia `.env.example` in `.env.local` e inserisci `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
3. Installa le dipendenze e avvia in locale:
   ```bash
   npm install
   npm run dev
   ```
4. Carica il repository su GitHub e importalo su **Vercel** impostando le due variabili d'ambiente.
