# Good Dose

Il mio social personale: solo video istruttivi a tutto schermo, da canali YouTube scelti a mano, più i link che incollo io. Una dose al giorno (10, 15 o 25 clip), poi basta. È una web app installabile (PWA), senza framework e senza build: file statici serviti da GitHub Pages.

- `index.html`, `app.css`, `app.js`: l'app
- `channels.json`: i canali (si modifica a mano)
- `feed.json`: i video, lo riscrive il workflow ogni ora
- `scripts/build-feed.mjs`: legge i feed pubblici di YouTube e scrive `feed.json` (Node 20+, zero dipendenze)
- `.github/workflows/feed.yml`: aggiorna il feed e pubblica il sito

## Aggiungere un canale

1. Trova l'ID del canale (24 caratteri, inizia con `UC`): su YouTube, pagina del canale, "Condividi canale" → "Copia ID canale".
2. Aggiungi una voce in `channels.json`:
   ```json
   { "id": "UC…", "name": "Nome", "handle": "@nome", "topic": "tech", "lang": "it", "shorts": true, "why": "perché lo seguo" }
   ```
   `topic` è uno fra `tech`, `innovazione`, `politica`, `geopolitica`, `crescita`.
3. Fai commit su `main`: il workflow parte da solo e in un paio di minuti il canale è nel feed.

Prova in locale senza rete: `node scripts/build-feed.mjs --fixture scripts/fixtures --channels scripts/fixtures/channels.json --out /tmp/feed.json`

## Pubblicare

1. Crea il repo `good-dose` su GitHub e carica questi file sul ramo `main`.
2. Settings → Pages → Build and deployment → Source: **GitHub Actions**.
3. Settings → Actions → General → Workflow permissions: **Read and write**.
4. Actions → "Feed e pubblicazione" → Run workflow (oppure fai un push). Il feed poi si aggiorna da solo ogni ora.

Tutti i percorsi sono relativi: il sito funziona sia su `utente.github.io` sia su `utente.github.io/good-dose/`.

## Installare sul telefono

- **iPhone (Safari)**: apri il sito → Condividi → "Aggiungi alla schermata Home".
- **Android (Chrome)**: apri il sito → menu ⋮ → "Installa app". Una volta installata, compare fra le app di "Condividi": un link condiviso da YouTube, Instagram o TikTok finisce direttamente nei tuoi link.

## App iPhone (TestFlight)

In `ios/` c'è un'app nativa minima (una WKWebView a tutto schermo) che apre il sito: i video partono da soli con l'audio, anche con l'interruttore silenzioso. Gli aggiornamenti del sito arrivano senza rifare l'app. Il progetto Xcode si genera con XcodeGen da `ios/project.yml`; build e invio a TestFlight li fa GitHub Actions su un Mac in cloud.

Serve, una volta sola:

1. Account Apple Developer (a pagamento) con gli accordi accettati in App Store Connect.
2. Su App Store Connect → App → "+" → Nuova app: iOS, nome "Good Dose", bundle ID `com.darioscafidi.gooddose` (se non compare nell'elenco, registralo prima in developer.apple.com → Identifiers).
3. App Store Connect → Utenti e accessi → Integrazioni → Chiavi API del team: genera una chiave con ruolo **Admin** (con ruoli inferiori la firma automatica in cloud fallisce) e scarica il file `.p8` (si scarica una sola volta).
4. Nel repo, Settings → Secrets and variables → Actions, crea i segreti:
   - `ASC_KEY_ID`: ID della chiave
   - `ASC_ISSUER_ID`: Issuer ID (in cima alla pagina delle chiavi)
   - `ASC_KEY_P8`: tutto il contenuto del file `.p8`, righe BEGIN/END comprese
   - `APPLE_TEAM_ID`: Team ID (developer.apple.com → Account → Membership)

Per fare una build: Actions → "iOS TestFlight" → Run workflow. Dopo l'invio Apple elabora la build per qualche minuto, poi compare in TestFlight; il numero di build è il numero della run. Le build TestFlight scadono dopo 90 giorni: basta lanciarne una nuova.

## Gesti

Scorri in su per il video dopo. Tocco: audio sì/no. Doppio tocco: salva. Pressione lunga: pausa. Sul computer: frecce su/giù, barra spaziatrice per la pausa, `M` audio, `S` salva.

I dati (visti, salvati, link, serie) restano solo nel browser del telefono.
