# Pilù: come metterla in funzione

Pilù è un'app personale per la posta: ognuno la installa sul suo telefono o computer ed entra con i suoi account. Non c'è un server: le mail passano solo tra il dispositivo e Google. La password non passa mai dall'app.

Per provarla subito con mail finte: http://localhost:5180/?demo

## Chi vede cosa

- Tu vedi solo gli account che colleghi tu. Tuo papà vede solo i suoi. Nessuno vede gli altri, nemmeno chi ha creato l'app.
- Ognuno può collegare più account (lavoro, personale, altro) e passare da uno all'altro.
- Attività, firma e persone importanti restano salvate su quel dispositivo, separate per account. **Impostazioni > Scollega** cancella anche quelle.
- Una sola cosa è visibile a chi gestisce il progetto Google (tu): l'elenco degli indirizzi abilitati (punto 2.6). Le mail no.
- Su un computer usato da più persone, ognuno usi il suo profilo del browser (Chrome: icona della persona in alto a destra > **Aggiungi**).

## 1. Pubblicare l'app (lo faccio io, dopo il tuo sì)

Google accetta l'accesso solo da un indirizzo https. Proposta: GitHub Pages, gratis, indirizzo tipo `https://familychatgpt111-png.github.io/app-mail/`. Nel codice non ci sono segreti né dati personali.

## 2. Progetto Google Cloud (lo fai tu, circa 10 minuti)

Login, password e codici li inserisci sempre tu.

1. Apri https://console.cloud.google.com e accedi con il tuo account Google.
2. In alto, accanto al logo, premi il selettore dei progetti, poi **Nuovo progetto**. Nome: `Pilu`. Premi **Crea** e selezionalo.
3. Menu (tre righe in alto a sinistra) > **API e servizi** > **Libreria**. Cerca **Gmail API**, aprila e premi **Abilita**.
4. Menu > **API e servizi** > **Schermata di consenso OAuth** (può chiamarsi **Google Auth Platform**). Premi **Inizia**:
   - Nome app: `Pilù`; email di assistenza: la tua.
   - Pubblico: **Esterno**.
   - Contatto: la tua email. Accetta le condizioni e premi **Crea**.
   - Dopo la pubblicazione, in **Branding** metti come link alle norme sulla privacy l'indirizzo dell'app seguito da `privacy.html`.
5. Sezione **Accesso ai dati** (o **Ambiti**) > **Aggiungi ambiti**. Cerca e spunta:
   - `https://www.googleapis.com/auth/gmail.modify` (leggere, segnare come letta, archiviare)
   - `https://www.googleapis.com/auth/gmail.send` (inviare le risposte che confermi)
   Premi **Aggiorna** e poi **Salva**.
6. Sezione **Pubblico** > **Utenti di test** > **Aggiungi utenti**. Scrivi **ogni indirizzo** che qualcuno vorrà collegare: i tuoi, quelli di tuo papà (anche quello di lavoro), di tua mamma, di tua sorella. Massimo 100. Lascia lo stato **In test**: non serve la verifica di Google.
7. Sezione **Client** > **Crea client**:
   - Tipo: **Applicazione web**. Nome: `Pilu web`.
   - **Origini JavaScript autorizzate**: aggiungi `http://localhost:5180` e l'indirizzo del punto 1 (solo la parte iniziale, es. `https://familychatgpt111-png.github.io`).
   - Lascia vuoti gli URI di reindirizzamento. Premi **Crea**.
8. Copia l'**ID client** (finisce con `.apps.googleusercontent.com`) e mandamelo in chat. Non è un segreto. Il "client secret" invece non serve: non mandarlo.

## Permessi e limiti da sapere

- **Schermata "Google non ha verificato questa app"**: compare al primo accesso perché l'app è privata. Si preme **Avanzate** > **Vai a Pilù** > **Continua** e si spuntano i permessi.
- **Indirizzo non tra gli utenti di test**: Google blocca l'accesso. Basta aggiungerlo al punto 2.6.
- **Mail di lavoro su Google Workspace** (Gmail con il dominio dell'azienda): l'amministratore IT dell'azienda può bloccare le app esterne. Se succede, deve autorizzare Pilù dalla console di amministrazione (Sicurezza > Controlli API > Controllo accesso app). Alcune aziende non lo permettono: in quel caso quell'account non si può collegare.
- **Mail di lavoro non Gmail** (Outlook, Microsoft 365, Aruba, Libero e simili): oggi non si collegano. Si può impostare l'inoltro automatico verso una Gmail, oppure aspettare l'accesso con Microsoft (funzione futura).
- **Durata dell'accesso**: circa un'ora; poi si tocca di nuovo l'account e si rientra con un tocco.

## 3. Installare l'app

Serve prima il punto 1 (indirizzo https) e il punto 2 (ID client).

**Telefono Android**
1. Apri l'indirizzo dell'app con **Chrome**.
2. Menu di Chrome (tre puntini) > **Aggiungi a schermata Home** > **Installa**. Compare l'icona di Pilù.
3. Apri l'app dall'icona e premi **Accedi con Google**.

**iPhone**
1. Apri l'indirizzo con **Safari** > tasto Condividi > **Aggiungi alla schermata Home**.

**Computer Mac o Windows**
1. Apri l'indirizzo dell'app con **Chrome** o **Edge**.
2. Nella barra degli indirizzi, a destra, premi l'icona **Installa** (un monitor con una freccia). Conferma con **Installa**.
3. L'app si apre in una finestra sua e compare tra le app (Launchpad su Mac, menu Start su Windows).

## Come si usa

- **Oggi**: cosa è arrivato, chi aspetta una risposta, cosa scade oggi.
- **Posta**: ultimi 7 giorni, dalla più importante, con il motivo. In alto c'è la ricerca in tutta la posta.
- **Mail aperta**: si segna come letta anche su Gmail. Puoi archiviarla (con Annulla), aggiungerla alle cose da fare o rispondere.
- **Risposte**: Pilù sceglie il tono (formale con il Lei, professionale, amichevole) da come ti hanno scritto; puoi cambiarlo. Mette Buongiorno o Buonasera in base all'ora, si scusa se rispondi dopo qualche giorno, chiude con Cordiali saluti o un saluto più leggero e la tua firma. Se nella mail c'erano altre persone, propone di rispondere a tutti mettendole in copia. Di sera tardi ti ricorda che una mail di lavoro è meglio mandarla al mattino. Niente parte senza il tuo tocco su **Invia risposta**.
- **Risposta automatica** (Impostazioni): quando arriva una mail che aspetta una risposta, Pilù scrive la bozza in Gmail e ti avvisa con una notifica. Non invia mai da solo. Funziona mentre l'app è aperta, anche in secondo piano; ad app chiusa no, perché servirebbe un server. Quando l'accesso a Google scade (circa ogni ora) arriva un avviso e la riattivi con un tocco.
- **Impostazioni**: account, firma per ogni account, persone importanti (sempre in cima).
- **Privacy**: l'informativa è nella pagina `privacy.html`.
- Le risposte usano regole scritte a mano, senza AI e senza costi. Con una chiave API a pagamento potrebbero diventare su misura per ogni mail.
