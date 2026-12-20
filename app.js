import { GOOGLE_CLIENT_ID, MICROSOFT_CLIENT_ID, AI_GUARDIANO } from './config.js?v=81';
import * as ms from './outlook.js?v=81';
import * as ai from './gemini.js?v=81';
import { automatica, straniera, serveRisposta, efficienza, riassuntoMail, estrai, sollecito, giorniDa, riassunto, attivita, suggerimenti, registro, componi, consiglioOrario, altriDestinatari, aspettaRisposta, b64, corpoMime, serveFuoriPosto, isNewsletter, priorita } from './rules.js?v=81';

// Permessi: leggere e segnare come lette/archiviare (modify) + inviare le risposte che l'utente conferma.
// L'accesso di Google resta solo su questo dispositivo e scade da solo dopo circa un'ora. Non c'è nessun server: i dati vanno solo tra questo dispositivo e Google.
const SCOPE = 'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.send';
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const DEMO = new URLSearchParams(location.search).has('demo');

const conti = new Map(); // email -> { token, scade }
let attivo = '';
let messaggi = [];
let scheda = 'oggi';
let aperta = null;
let tonoScelto = null, suggScelto = null, anteprimaToccata = false; // tono e risposta scelti nella mail aperta
let ricerca = null; // { q, risultati } (archivio: true per le mail archiviate)
const archiviateQui = new Map(); // mail archiviate da Pilù: si vedono subito in Archiviate, anche prima che Gmail le indicizzi
const corpi = new Map();
let fuoriPosto = [];
let attese = []; // mail tue senza risposta da almeno 2 giorni // mail utili finite nello spam o fuori da Posta in arrivo: { ...mail, dove, perche }

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ridotto = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const largo = () => matchMedia('(min-width: 1024px)').matches;
const COLORI = ['#5b6ee8', '#ff6b8b', '#22b07d', '#ff9f43', '#a78bfa', '#38bdf8', '#f472b6', '#14b8a6'];
const coloreDi = (s) => COLORI[[...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORI.length];

// Dati salvati su questo dispositivo, separati per account.
const chiave = (k) => `posta:${attivo}:${k}`;
const leggi = (k, def) => { try { return JSON.parse(localStorage.getItem(chiave(k))) ?? def; } catch { return def; } };
const salva = (k, v) => localStorage.setItem(chiave(k), JSON.stringify(v));
// La prova (?demo) tiene i suoi account finti separati, così non compaiono mai nell'app vera.
const CHIAVE_CONTI = DEMO ? 'prova:conti' : 'posta:conti';
const CHIAVE_ULTIMO = DEMO ? 'prova:ultimo' : 'posta:ultimo';
// L'accesso di Google dura circa un'ora: lo teniamo su questo dispositivo fino alla scadenza,
// così chi chiude e riapre Pilù rientra da solo, senza scegliere di nuovo la mail.
const salvaAccesso = (email, c) => { if (!DEMO) localStorage.setItem(`posta:${email}:token`, JSON.stringify(c)); };
const togliAccesso = (email) => localStorage.removeItem(`posta:${email}:token`);
const elencoConti = () => {
  try {
    const l = JSON.parse(localStorage.getItem(CHIAVE_CONTI)) || [];
    return DEMO ? l : l.filter((e) => !e.endsWith('esempio.it')); // pulizia: versioni vecchie li mescolavano
  } catch { return []; }
};
const salvaConti = (l) => localStorage.setItem(CHIAVE_CONTI, JSON.stringify([...new Set(l)]));
const tokenDi = (email) => { const c = conti.get(email); return c && c.scade > Date.now() ? c.token : null; };
const tokenAttivo = () => tokenDi(attivo);
// Account Outlook, Hotmail, Live o Microsoft 365 (gli altri sono Gmail).
const èMs = (chi = attivo) => localStorage.getItem(`posta:${chi}:tipo`) === 'outlook';
const nomePosta = (chi = attivo) => (èMs(chi) ? 'Outlook' : 'Gmail');
const nomeServizio = (chi = attivo) => (èMs(chi) ? 'Microsoft' : 'Google');
// Riassunti intelligenti: Gemini attraverso il guardiano di Pilù (config.js), che parla con Google senza chiavi nel sito. Vuoto = riassunto semplice.
let pausaAI = 0; // dopo un errore (limite gratis finito, chiave sbagliata) per un po' non si riprova
let motivoAI = ''; // perché l'ultimo riassunto intelligente non è arrivato: si vede in piccolo sotto quello semplice
async function aiPronta() {
  if (!AI_GUARDIANO) return null;
  if (!navigator.onLine) { motivoAI = 'sei senza internet'; return null; }
  if (Date.now() < pausaAI) { motivoAI ||= 'l\'AI è occupata, riprovo tra poco'; return null; }
  // all'apertura dopo ore l'accesso è scaduto: prima lo rinnovo, poi chiedo il riassunto (prima qui si rinunciava)
  const token = DEMO ? '' : tokenAttivo() || (await rinnovaMs(attivo));
  const chiave = { guardiano: AI_GUARDIANO, token, tipo: DEMO ? 'demo' : èMs() ? 'ms' : 'google' };
  if (!DEMO && !chiave.token) { motivoAI = `accesso a ${nomePosta()} scaduto`; return null; }
  // La lista dei modelli si rinnova una volta al giorno (i modelli cambiano). Se il guardiano è lento a partire,
  // non si spegne l'AI per mezz'ora: si usa una lista sicura e si riprova più tardi.
  let modello = localStorage.getItem('pilu:modelli');
  if (!modello || Date.now() - Number(localStorage.getItem('pilu:modelliQuando') || 0) > 864e5) {
    try { modello = await ai.modelloPer(chiave); localStorage.setItem('pilu:modelli', modello); localStorage.setItem('pilu:modelliQuando', String(Date.now())); }
    catch (e) {
      if (e.message === 'chiave') { pausaAI = Date.now() + 2 * 6e4; motivoAI = 'l\'AI non riconosce il tuo accesso, riprovo tra poco'; return null; }
      modello ||= 'gemini-3.5-flash-lite,gemini-3.1-flash-lite';
    }
  }
  return { chiave, modello };
}
const trova = (id) => messaggi.find((x) => x.id === id) || ricerca?.risultati.find((x) => x.id === id) || fuoriPosto.find((x) => x.id === id) || attese.find((x) => x.id === id);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then((r) => r.update()).catch(() => {});
  // Tocco su una notifica: apre la mail giusta.
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.apri && trova(e.data.apri)) { mostraScheda('posta'); apriMail(e.data.apri); } });
}

// L'app installata sul telefono resta aperta in sottofondo per giorni: quando torni su Pilù (e ogni 15 minuti)
// controllo se è uscita una versione nuova e, se non stai leggendo o scrivendo, la carico da sola.
const VERSIONE = new URL(import.meta.url).searchParams.get('v') || '';
let versioneNuova = false;
async function controllaVersione() {
  if (DEMO || !navigator.onLine || !VERSIONE) return;
  try {
    const html = await fetch('./?nuova=' + Date.now(), { cache: 'no-store' }).then((r) => r.text());
    const v = html.match(/app\.js\?v=(\d+)/)?.[1];
    if (v && v !== VERSIONE) versioneNuova = true;
  } catch { return; }
  ricaricaSePuoi();
}
function ricaricaSePuoi() {
  if (!versioneNuova || document.hidden || aperta !== null || document.querySelector('dialog[open]')) return;
  location.reload();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) controllaVersione(); });
setInterval(controllaVersione, 15 * 6e4);
setTimeout(controllaVersione, 5000);
// appena chiudi una mail o una finestra, se c'è la versione nuova la carico
document.addEventListener('close', () => setTimeout(ricaricaSePuoi, 400), true);

// ---------- Icone (stile lucide) ----------
const P = {
  oggi: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  posta: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  importanti: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  dafare: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  impostazioni: '<path d="M20 7h-9M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  persone: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  aggiorna: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  chiudi: '<path d="M18 6 6 18M6 6l12 12"/>',
  invia: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  piu: '<path d="M5 12h14M12 5v14"/>',
  freccia: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  lampo: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  euro: '<path d="M4 10h12"/><path d="M4 14h9"/><path d="M19 6a7.7 7.7 0 0 0-5.2-2A7.9 7.9 0 0 0 6 12c0 4.4 3.5 8 7.8 8 2 0 3.8-.8 5.2-2"/>',
  calendario: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  telefono: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  copia: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  chiave: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
  orologio: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  banca: '<path d="M3 21h18M5 21V10M19 21V10M9 21V10M15 21V10M12 3 3 8h18z"/>',
  esci: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
  invia: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  esci: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  cestino: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  attivita: '<path d="M11 12H3M16 6H3M16 18H3M18 9v6M21 12h-6"/>',
  esterno: '<path d="M15 3h6v6M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  avviso: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  immagine: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  matita: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  sole: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2"/>',
  archivia: '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
  cerca: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  lucchetto: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  luna: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  campanella: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  scarica: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  spunta: '<path d="M20 6 9 17l-5-5"/>',
};
const icona = (n) => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ''}</svg>`;
document.querySelectorAll('[data-icona]').forEach((el) => el.insertAdjacentHTML('afterbegin', icona(el.dataset.icona)));
document.querySelectorAll('.punti li').forEach((li, i) => li.style.setProperty('--i', i));

// ---------- Pilù, la mascotte ----------
let svgBase = '', copie = 0;
// Ogni copia ha id propri: se una copia è nascosta, Chrome non disegna i colori che le altre prendono da lei.
const pilu = () => svgBase.replace(/(id="|url\(#)(pc-[a-z]+)/g, `$1$2-${++copie}`);
const piluPronto = fetch('piccio.svg').then((r) => r.text()).then((t) => (svgBase = t)).catch(() => {});
const piccio = (mossa = '', frase = '') =>
  `<div class="piccio-box ${mossa}"><div class="piccio" role="img" aria-label="Pilù, il piccione postino">${pilu()}</div>${frase ? `<p class="fumetto">${esc(frase)}</p>` : ''}</div>`;
piluPronto.then(() => document.querySelectorAll('[data-piccio]').forEach((el) => (el.innerHTML = pilu())));

const FRASI = ['Ciao, sono Pilù, il tuo postino', 'Ogni mattina ti dico cosa è arrivato', 'Metto in cima le mail che contano', 'Ti preparo le risposte, formali o amichevoli', 'Lavoro e personale, tutto in un posto'];
let fraseN = 0;
setInterval(() => {
  const f = $('fumettoBenvenuto');
  if ($('accesso').hidden || document.hidden) return;
  f.textContent = FRASI[(fraseN = (fraseN + 1) % FRASI.length)];
  f.classList.remove('cambia'); void f.offsetWidth; f.classList.add('cambia');
}, 3800);

// Gli occhi seguono il dito o il mouse.
let inAttesa = false;
addEventListener('pointermove', (e) => {
  if (inAttesa) return;
  inAttesa = true;
  requestAnimationFrame(() => {
    inAttesa = false;
    document.querySelectorAll('.pc-pupille').forEach((p) => {
      const b = p.closest('svg').getBoundingClientRect();
      if (!b.width) return;
      const dx = e.clientX - (b.left + b.width / 2), dy = e.clientY - (b.top + b.height * 0.35);
      const d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 300);
      p.style.transform = `translate(${(dx / d) * 7 * k}px, ${(dy / d) * 6 * k}px)`;
    });
  });
});

// Ogni tanto Pilù fa un gesto a sorpresa.
setInterval(() => {
  if (document.hidden || ridotto()) return;
  const visibili = [...document.querySelectorAll('.piccio:not(.mini)')].filter((p) => p.offsetParent);
  const p = visibili[Math.floor(Math.random() * visibili.length)];
  if (!p) return;
  const t = ['trucco-cappello', 'trucco-guarda', 'trucco-salto', 'trucco-ali'][Math.floor(Math.random() * 4)];
  p.classList.add(t);
  setTimeout(() => p.classList.remove(t), 1700);
}, 5500);

function festaPilu(p) {
  p.classList.remove('felice'); void p.offsetWidth; p.classList.add('felice');
  const b = p.getBoundingClientRect();
  cuori(b.left + b.width / 2, b.top + b.height * 0.3);
}

// ---------- Accesso ----------
let client;
// Il guardiano (lo stesso dei riassunti) sa rinnovare l'accesso Gmail solo se ha il segreto di Google: lo chiedo una volta al giorno.
const alGuardiano = (dati) => (AI_GUARDIANO ? fetch(AI_GUARDIANO, { method: 'POST', body: JSON.stringify(dati) }).then((x) => x.json()).catch(() => null) : Promise.resolve(null));
let puòRinnovare = localStorage.getItem('pilu:rinnovoGoogle') || 'no';
if (!DEMO && (puòRinnovare !== 'si' || Date.now() - Number(localStorage.getItem('pilu:rinnovoGoogleQuando') || 0) > 864e5)) {
  alGuardiano({ azione: 'stato' }).then((x) => {
    if (x?.stato !== 200) return;
    puòRinnovare = x.testo;
    localStorage.setItem('pilu:rinnovoGoogle', x.testo); localStorage.setItem('pilu:rinnovoGoogleQuando', String(Date.now()));
  });
}
function chiediAccesso(email = '') {
  $('errore').textContent = '';
  if (DEMO) return entraDemo(email);
  if (email && èMs(email)) return accediMicrosoft(email);
  if (!window.google?.accounts?.oauth2) return errore('Google non risponde. Controlla la connessione e riprova.');
  if (GOOGLE_CLIENT_ID.startsWith('INSERISCI')) {
    $('errore').innerHTML = 'Pilù non è ancora collegata a Google: tra poco potrai entrare con la tua Gmail. Intanto puoi <a href="?demo">provarla con mail di esempio</a>.';
    return;
  }
  const erroreGoogle = (e) => (rinnovoZitto ? (rinnovoZitto = false, disegnaCollegamento()) : errore(e.type === 'popup_closed' ? 'Hai chiuso la finestra di Google prima di finire.'
      : e.type === 'popup_failed_to_open' ? `Il browser ha bloccato la finestra di Google. ${mobile ? 'Tocca Consenti sempre nel messaggio in basso' : 'Clicca l\'icona con la finestra barrata a destra dell\'indirizzo e scegli Consenti sempre'}, poi riprova.`
      : 'Accesso non riuscito. Riprova.'));
  // Con il segreto nel guardiano: accesso con codice, che Pilù poi rinnova da sola senza finestre.
  if (puòRinnovare === 'si') {
    google.accounts.oauth2.initCodeClient({
      client_id: GOOGLE_CLIENT_ID, scope: SCOPE, ux_mode: 'popup', select_account: !email, ...(email ? { login_hint: email } : {}),
      callback: async (r) => {
        rinnovoZitto = false;
        if (r.error) return errore('Accesso non riuscito. Riprova.');
        const x = await alGuardiano({ azione: 'codice', codice: r.code });
        if (x?.stato !== 200) return errore('Accesso non riuscito. Riprova.');
        const t = JSON.parse(x.testo);
        entraGoogle({ ...t, scope: t.scope || r.scope }, t.refresh_token);
      },
      error_callback: erroreGoogle,
    }).requestCode();
    return;
  }
  client ??= google.accounts.oauth2.initTokenClient({
    client_id: GOOGLE_CLIENT_ID,
    scope: SCOPE,
    callback: (r) => {
      const zitto = rinnovoZitto; rinnovoZitto = false;
      if (r.error) return zitto ? disegnaCollegamento() : errore('Accesso non riuscito. Riprova.');
      entraGoogle(r);
    },
    error_callback: erroreGoogle,
  });
  // Account nuovo: Google fa scegliere. Account già noto: lo propone subito.
  client.requestAccessToken(email ? { hint: email, prompt: '' } : { prompt: 'select_account' });
}
async function entraGoogle(r, rinnovo = '') {
  if (!google.accounts.oauth2.hasGrantedAllScopes(r, ...SCOPE.split(' '))) avviso('Mancano dei permessi: senza, non posso inviare risposte o archiviare');
  try {
    let p;
    for (let i = 0; i < 4; i++) {
      const x = await fetch(API + '/profile', { headers: { Authorization: `Bearer ${r.access_token}` } });
      if (x.status !== 429) { p = await x.json(); break; }
      await new Promise((ok) => setTimeout(ok, 1000 * 2 ** i));
    }
    if (!p) throw new Error('Gmail è occupata: riprova tra un minuto.');
    if (!p.emailAddress) throw new Error(p.error?.status === 'PERMISSION_DENIED' ? 'Hai tolto la spunta a un permesso: rientra e spunta tutto.' : (p.error?.message || ''));
    conti.set(p.emailAddress, { token: r.access_token, scade: Date.now() + (r.expires_in - 60) * 1000 });
    salvaAccesso(p.emailAddress, conti.get(p.emailAddress));
    if (rinnovo) localStorage.setItem(`posta:${p.emailAddress}:rinnovo`, rinnovo);
    salvaConti([...elencoConti(), p.emailAddress]);
    attivo = p.emailAddress;
    avvia();
  } catch (e) { errore('Non riesco a leggere il tuo indirizzo Gmail. ' + (e.message || 'Riprova.')); }
}
function errore(t) { $('errore').textContent = t; if (!$('guscio').hidden) avviso(t); }
// Per un account nuovo prima spiego l'avviso "app non verificata" di Google, poi apro l'accesso.
function accediNuovo() { $('finestraScegli').showModal(); }
$('finestraScegli').onclick = (e) => {
  const b = e.target.closest('[data-scegli]');
  if (!b) return;
  $('finestraScegli').close();
  if (b.dataset.scegli === 'google') $('finestraGoogle').showModal();
  else if (b.dataset.scegli === 'ms') accediMicrosoft(); // nello stesso tocco, così il browser non blocca la finestra
};

// ---------- Accesso con Microsoft (Outlook, Hotmail, Live, Microsoft 365) ----------
// Finestra di Microsoft con PKCE: Pilù non vede la password e nel codice non c'è nessun segreto.
async function accediMicrosoft(email = '') {
  $('errore').textContent = '';
  if (DEMO) return entraDemo(email || 'marco@esempio.it');
  if (!MICROSOFT_CLIENT_ID) {
    $('errore').innerHTML = 'L\'accesso con Outlook e Hotmail arriva tra poco. Intanto puoi <a href="?demo">provare Pilù con mail di esempio</a>.';
    if (!$('guscio').hidden) avviso('L\'accesso con Outlook e Hotmail arriva tra poco');
    return;
  }
  // La finestra si apre subito, nel tocco: dopo un'attesa il browser la bloccherebbe.
  const finestra = open('about:blank', 'pilu-ms', mobile ? '' : 'popup,width=480,height=680');
  if (!finestra) return errore(`Il browser ha bloccato la finestra di Microsoft. ${mobile ? 'Tocca Consenti sempre nel messaggio in basso' : 'Clicca l\'icona con la finestra barrata a destra dell\'indirizzo e scegli Consenti sempre'}, poi riprova.`);
  try {
    const verifica = ms.casuale(), stato = ms.casuale(), ritorno = new URL('ms.html', location.href).href;
    finestra.location.href = `${ms.MS_LOGIN}/authorize?` + new URLSearchParams({
      client_id: MICROSOFT_CLIENT_ID, response_type: 'code', response_mode: 'query', redirect_uri: ritorno, scope: ms.MS_SCOPE,
      code_challenge: await ms.sfida(verifica), code_challenge_method: 'S256', state: stato,
      ...(email ? { login_hint: email } : { prompt: 'select_account' }),
    });
    // ms.html (la pagina di ritorno) manda qui il risultato e si chiude.
    const codice = await new Promise((ok, no) => {
      const canale = new BroadcastChannel('pilu-ms');
      const fine = (f, v) => { canale.close(); clearInterval(t); f(v); };
      canale.onmessage = (e) => {
        const p = new URLSearchParams(e.data);
        if (p.get('state') !== stato) return;
        if (p.get('code')) fine(ok, p.get('code'));
        else fine(no, new Error(ms.erroreAccessoMs(p.get('error'), p.get('error_description'))));
      };
      const t = setInterval(() => { if (finestra.closed) { clearInterval(t); setTimeout(() => fine(no, new Error('Hai chiuso la finestra di Microsoft prima di finire.')), 1500); } }, 700);
    });
    const r = await fetch(`${ms.MS_LOGIN}/token`, { method: 'POST', body: new URLSearchParams({ client_id: MICROSOFT_CLIENT_ID, grant_type: 'authorization_code', code: codice, redirect_uri: ritorno, code_verifier: verifica, scope: ms.MS_SCOPE }) }).then((x) => x.json());
    if (!r.access_token) throw new Error(ms.erroreAccessoMs(r.error, r.error_description));
    const io = await fetch(`${ms.GRAPH}?$select=mail,userPrincipalName`, { headers: { Authorization: `Bearer ${r.access_token}` } }).then((x) => x.json());
    const indirizzo = (io.mail || io.userPrincipalName || '').toLowerCase();
    if (!indirizzo.includes('@')) throw new Error('Non riesco a leggere il tuo indirizzo. Riprova.');
    localStorage.setItem(`posta:${indirizzo}:tipo`, 'outlook');
    if (r.refresh_token) localStorage.setItem(`posta:${indirizzo}:rinnovo`, r.refresh_token);
    conti.set(indirizzo, { token: r.access_token, scade: Date.now() + (r.expires_in - 60) * 1000 });
    salvaAccesso(indirizzo, conti.get(indirizzo));
    salvaConti([...elencoConti(), indirizzo]);
    attivo = indirizzo;
    avvia();
  } catch (e) {
    if (!finestra.closed) finestra.close();
    errore(e instanceof TypeError ? 'Microsoft non risponde. Controlla la connessione e riprova.' : e.message);
  }
}
$('finestraGoogle').onclick = (e) => {
  const b = e.target.closest('[data-google]');
  if (!b) return;
  $('finestraGoogle').close();
  if (b.dataset.google === 'si') chiediAccesso(); // nello stesso tocco, così il browser non blocca la finestra di Google
};
$('accedi').onclick = () => $('finestraGoogle').showModal();
$('accediMs').onclick = () => accediMicrosoft();

// Chi è già entrato su questo dispositivo rientra con un tocco: Google riconosce l'account e non chiede di sceglierlo.
// Quando l'accesso di Google è scaduto (dopo circa un'ora) basta un tocco: l'ultimo account usato è il primo.
function disegnaRientro() {
  const l = elencoConti();
  const accedi = $('accedi');
  accedi.disabled = false;
  accedi.textContent = l.length ? 'Usa un altro account Gmail' : 'Accedi con Google';
  $('accediMs').textContent = l.length ? 'Usa un account Outlook o Hotmail' : 'Accedi con Outlook o Hotmail';
  accedi.className = l.length ? 'secondario grande' : 'primario grande';
  $('rientro').hidden = !l.length;
  const ultimo = localStorage.getItem(CHIAVE_ULTIMO);
  const ordine = [...l].sort((a, b) => (b === ultimo) - (a === ultimo));
  $('rientro').innerHTML = ordine.map((e, i) => `<button class="${i === 0 ? 'primario' : 'secondario'} grande rientra" data-rientra="${esc(e)}"><span class="pallino" style="--c:${coloreDi(e)}">${esc(e[0].toUpperCase())}</span><span>Entra come <b>${esc(e)}</b></span></button>`).join('');
}
$('rientro').onclick = (ev) => { const b = ev.target.closest('[data-rientra]'); if (b) { attivo = b.dataset.rientra; chiediAccesso(attivo); } };
// All'apertura riprendo gli accessi ancora validi (l'ingresso automatico è in fondo al file).
for (const e of elencoConti()) {
  try { const c = JSON.parse(localStorage.getItem(`posta:${e}:token`)); if (c?.scade > Date.now()) conti.set(e, c); else togliAccesso(e); } catch { togliAccesso(e); }
}
disegnaRientro();

function vaiA(email) {
  if (email === attivo) return;
  attivo = email;
  ricerca = null;
  chiudiLettore();
  mostraSalvate(); // subito le mail salvate di questo account, mai quelle dell'altro
  if (tokenAttivo() || DEMO) return avvia();
  chiediAccesso(email);
}
// Mostra l'app con le mail salvate dell'account attivo (anche senza connessione o con l'accesso scaduto).
function mostraSalvate() {
  messaggi = leggi('elenco', []);
  corpi.clear();
  fuoriPosto = [];
  attese = [];
  ultimoConto = attivo;
  $('accesso').hidden = true; $('guscio').hidden = false;
  disegnaConti();
  disegna();
}
// ---------- Rinnovo automatico dell'accesso ----------
// Con il codice di rinnovo Pilù rinnova da sola, senza finestre e anche quando riapri l'app dopo ore.
// Outlook: lo dà Microsoft (valido 24 ore, si rinnova a ogni uso). Gmail: lo dà Google tramite il guardiano.
const rinnoviMs = new Map();
function rinnovaMs(email) {
  const rt = localStorage.getItem(`posta:${email}:rinnovo`);
  if (DEMO || !rt || !navigator.onLine) return Promise.resolve(null);
  if (!rinnoviMs.has(email)) rinnoviMs.set(email, (async () => {
    try {
      let r;
      if (èMs(email)) r = await fetch(`${ms.MS_LOGIN}/token`, { method: 'POST', body: new URLSearchParams({ client_id: MICROSOFT_CLIENT_ID, grant_type: 'refresh_token', refresh_token: rt, scope: ms.MS_SCOPE }) }).then((x) => x.json());
      else { const x = await alGuardiano({ azione: 'rinnova', rinnovo: rt }); r = x?.stato === 200 ? JSON.parse(x.testo) : { error: x?.testo }; }
      if (!r.access_token) { if (r.error === 'invalid_grant') localStorage.removeItem(`posta:${email}:rinnovo`); return null; }
      if (r.refresh_token) localStorage.setItem(`posta:${email}:rinnovo`, r.refresh_token);
      conti.set(email, { token: r.access_token, scade: Date.now() + (r.expires_in - 60) * 1000 });
      salvaAccesso(email, conti.get(email));
      return r.access_token;
    } catch { return null; } finally { rinnoviMs.delete(email); disegnaCollegamento(); }
  })());
  return rinnoviMs.get(email);
}
// Gmail: Google non dà un codice di rinnovo alle app senza server. Allora, quando mancano meno di 10 minuti
// (o è già scaduto), al tuo primo tocco nell'app Pilù chiede a Google un accesso nuovo: la finestra si apre e si chiude da sola.
let rinnovoZitto = false, ultimoRinnovo = 0;
document.addEventListener('click', (e) => {
  if (DEMO || !attivo || èMs(attivo) || localStorage.getItem(`posta:${attivo}:rinnovo`) || $('guscio').hidden || !navigator.onLine || e.target.closest('[data-ricollega]')) return;
  if ((conti.get(attivo)?.scade || 0) - Date.now() > 10 * 6e4 || Date.now() - ultimoRinnovo < 2 * 6e4) return;
  ultimoRinnovo = Date.now();
  rinnovoZitto = true;
  chiediAccesso(attivo);
}, true);
// Outlook: controllo ogni minuto e quando riapri l'app.
function rinnovaPrima() { for (const e of elencoConti()) if ((conti.get(e)?.scade || 0) - Date.now() < 10 * 6e4) rinnovaMs(e); }
setInterval(rinnovaPrima, 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden) rinnovaPrima(); });

// Avviso in alto quando l'accesso a Google è scaduto: un tocco e si riprende, senza uscire dall'app.
function disegnaCollegamento() {
  const b = $('ricollega');
  if (!b) return;
  const serve = !DEMO && !$('guscio').hidden && !!attivo && !tokenAttivo();
  b.hidden = !serve;
  if (!serve) return;
  const quando = leggi('elencoOra', 0);
  b.querySelector('span').innerHTML = `<b>Collegamento a ${nomeServizio()} scaduto</b>${quando ? `Mail aggiornate alle ${esc(ora(quando))}` : 'Ricollega per vedere la posta'}`;
}
setInterval(disegnaCollegamento, 30e3);

// Scollega un account: toglie permesso, elenco e tutti i suoi dati da questo dispositivo.
function scollega(email) {
  if (!confirm(`Scollegare ${email} da questo telefono?\n\nLe sue mail restano su ${nomePosta(email)}. Qui si cancellano firma, cose da fare e impostazioni di questo account.`)) return;
  const t = conti.get(email)?.token;
  const rt = localStorage.getItem(`posta:${email}:rinnovo`);
  if (!DEMO && !èMs(email)) for (const x of [t, rt]) if (x) google.accounts.oauth2.revoke(x, () => {});
  conti.delete(email);
  togliAccesso(email);
  if (localStorage.getItem(CHIAVE_ULTIMO) === email) localStorage.removeItem(CHIAVE_ULTIMO);
  salvaConti(elencoConti().filter((x) => x !== email));
  Object.keys(localStorage).filter((k) => k.startsWith(`posta:${email}:`)).forEach((k) => localStorage.removeItem(k));
  avviso(`${email} scollegato da questo dispositivo`);
  if (email !== attivo) return disegnaImpostazioni(), disegnaConti();
  chiudiLettore();
  const altro = elencoConti()[0];
  attivo = '';
  if (altro) return vaiA(altro);
  messaggi = [];
  $('guscio').hidden = true; $('accesso').hidden = false;
  disegnaRientro();
}

function disegnaConti() {
  $('conti').innerHTML = elencoConti().map((email) => {
    const [nome, dominio] = email.split('@');
    return `<button class="conto ${email === attivo ? 'attivo' : ''}" data-conto="${esc(email)}" style="--c:${coloreDi(email)}" title="${esc(email)}" ${email === attivo ? 'aria-current="true"' : ''}>
      <span class="pallino">${esc(email[0].toUpperCase())}</span><span class="conto-nome">${esc(nome)}<small>@${esc(dominio)}</small></span></button>`;
  }).join('') + `<button class="conto aggiungi" data-aggiungi="1"><span class="pallino">${icona('piu')}</span><span class="conto-nome">Aggiungi account</span></button>`;
  $('conti').querySelector('.attivo')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}

// ---------- Gmail (e Outlook, con gli stessi percorsi tradotti da outlook.js) ----------
// opzioni.chi: l'account per cui si chiede (di solito quello attivo quando la richiesta è partita).
async function gmail(percorso, opzioni = {}, tentativo = 0) {
  const { chi = attivo, ...richiesta } = opzioni;
  let t = tokenDi(chi);
  if ((conti.get(chi)?.scade || 0) - Date.now() < 5 * 6e4) t = (await rinnovaMs(chi)) || t;
  if (!t) throw new Error('scaduto');
  const outlook = èMs(chi);
  const headers = { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json', ...richiesta.headers };
  // ImmutableId: in Outlook l'id di una mail resta lo stesso anche quando la archivi
  if (outlook) headers.Prefer = ['IdType="ImmutableId"', richiesta.headers?.Prefer].filter(Boolean).join(', ');
  const r = await fetch((outlook ? ms.GRAPH : API) + percorso, { ...richiesta, headers });
  // 429 = troppe richieste: aspetta (quanto dice Google, se lo dice) e riprova, fino a 5 volte
  // Gmail a volte dice "troppe richieste" con un 403 (rateLimitExceeded): si tratta come un 429
  const lento = r.status === 429 || (r.status === 403 && /rateLimitExceeded|userRateLimitExceeded|concurrent/i.test(await r.clone().text()));
  if (lento && tentativo < 5) {
    const attesa = Number(r.headers.get('Retry-After')) * 1000 || 1000 * 2 ** tentativo;
    await new Promise((ok) => setTimeout(ok, Math.min(attesa, 15000) + Math.random() * 400));
    return gmail(percorso, { ...richiesta, chi }, tentativo + 1);
  }
  if (lento) throw new Error(`${nomePosta(chi)} chiede di rallentare: riprova tra un minuto`);
  if (r.status === 401) { conti.delete(chi); togliAccesso(chi); throw new Error('scaduto'); }
  if (r.status === 403) throw new Error(`${nomeServizio(chi)} non dà il permesso: controlla la guida, sezione permessi`);
  if (!r.ok) throw new Error(`${nomePosta(chi)} ha risposto con l'errore ${r.status}`);
  const testo = await r.text(); // Outlook risponde senza testo a invio e spostamenti
  return testo ? JSON.parse(testo) : {};
}
const modifica = (id, cosa) => (DEMO ? Promise.resolve()
  : èMs() ? Promise.all(ms.azioniGraph(id, cosa).map(([p, o]) => gmail(p, o)))
  : gmail(`/messages/${id}/modify`, { method: 'POST', body: JSON.stringify(cosa) }));
// Tante mail insieme: Gmail le cambia in una sola richiesta (tutte o nessuna); Outlook una alla volta.
// Restituisce le mail che NON è riuscito a cambiare.
async function modificaTante(lista, cosa) {
  if (DEMO || !lista.length) return [];
  if (!èMs()) {
    try { await gmail('/messages/batchModify', { method: 'POST', body: JSON.stringify({ ids: lista.map((m) => m.id), ...cosa }) }); return []; }
    catch { return lista; }
  }
  const fallite = [];
  for (const m of lista) await modifica(m.id, cosa).catch(() => fallite.push(m));
  return fallite;
}
// Outlook: le cartelle Posta in arrivo, Inviata e Posta indesiderata servono per capire dove sta ogni mail.
const cartelleMs = new Map();
async function leggiMailMs(q, quante, chi) {
  const percorso = ms.richiestaGraph(q, quante);
  if (!percorso) return [];
  if (!cartelleMs.has(chi)) cartelleMs.set(chi, Object.fromEntries(await Promise.all(['inbox', 'sentitems', 'junkemail'].map(async (c) => [c, (await gmail(`/mailFolders/${c}?$select=id`, { chi })).id]))));
  const { value = [] } = await gmail(percorso, { chi });
  return value.map((x) => { const m = ms.daGraph(x, chi.toLowerCase(), cartelleMs.get(chi)); return { ...m, snippet: pulisci(m.snippet), unsubscribe: linkDisiscrizione(m.unsubscribe) }; });
}

// List-Unsubscribe: "<https://...>, <mailto:...>". Meglio la pagina web; '' se non c'è.
const linkDisiscrizione = (v = '') => { const l = [...v.matchAll(/<([^>]+)>/g)].map((x) => x[1]); return l.find((x) => x.startsWith('https://')) || l.find((x) => x.startsWith('mailto:')) || (v ? true : ''); };
async function leggiMail(q, quante) {
  const chi = attivo, io = attivo.toLowerCase();
  if (èMs(chi)) return leggiMailMs(q, quante, chi);
  const elenco = await gmail('/messages?' + new URLSearchParams({ q, maxResults: String(quante) }), { chi });
  const intestazioni = ['From', 'To', 'Cc', 'Subject', 'Date', 'List-Unsubscribe', 'Message-ID', 'Reply-To'].map((h) => `metadataHeaders=${h}`).join('&');
  // Gmail concede circa 250 "unità" al secondo per utente e ogni mail ne costa 5:
  // a gruppi di 5, con almeno 250 ms per gruppo, si resta sotto la metà del limite.
  const ids = (elenco.messages || []).map((m) => m.id);
  const pieni = [];
  for (let i = 0; i < ids.length; i += 5) {
    const [gruppo] = await Promise.all([
      Promise.all(ids.slice(i, i + 5).map((id) => gmail(`/messages/${id}?format=metadata&${intestazioni}`, { chi }))),
      new Promise((ok) => setTimeout(ok, 250)),
    ]);
    pieni.push(...gruppo);
  }
  return pieni.map((m) => {
    const h = Object.fromEntries((m.payload.headers || []).map((x) => [x.name.toLowerCase(), x.value]));
    const from = h.from || '';
    const fromEmail = (from.match(/<([^>]+)>/)?.[1] || from).toLowerCase();
    return {
      id: m.id, threadId: m.threadId, from, fromEmail, replyTo: h['reply-to'] || from, to: h.to || '', cc: h.cc || '',
      subject: h.subject || '', snippet: pulisci(decodifica(m.snippet || '')), labels: m.labelIds || [],
      date: Number(m.internalDate), unsubscribe: linkDisiscrizione(h['list-unsubscribe']), messageId: h['message-id'] || '',
      lastFromMe: fromEmail === io,
    };
  });
}
const caricaMail = async () => {
  if (DEMO) return demo();
  const chi = attivo;
  return segnaRisposte(await leggiMail('in:inbox newer_than:7d', 50), chi);
};
// Capisce da solo a quali mail hai già risposto (anche da Gmail o da un'altra app): nello stesso filo c'è una tua mail più recente.
async function segnaRisposte(lista, chi = attivo) {
  const fili = new Set(lista.filter((m) => !m.lastFromMe).map((m) => m.threadId));
  if (!fili.size) return lista;
  try {
    const mieDate = {}; // per ogni filo, quando hai scritto tu
    if (èMs(chi)) (await leggiMailMs('in:sent newer_than:30d', 100, chi)).forEach((x) => fili.has(x.threadId) && (mieDate[x.threadId] ||= []).push(x.date));
    const inviate = èMs(chi) ? {} : await gmail('/messages?' + new URLSearchParams({ q: 'in:sent newer_than:30d', maxResults: '100' }), { chi });
    const mie = (inviate.messages || []).filter((x) => fili.has(x.threadId));
    for (let i = 0; i < mie.length; i += 5) {
      const [gruppo] = await Promise.all([Promise.all(mie.slice(i, i + 5).map((x) => gmail(`/messages/${x.id}?format=minimal`, { chi }))), new Promise((ok) => setTimeout(ok, 250))]);
      gruppo.forEach((x) => (mieDate[x.threadId] ||= []).push(Number(x.internalDate)));
    }
    return lista.map((m) => {
      const dopo = (mieDate[m.threadId] || []).filter((d) => d > m.date);
      // tempo = quanto ci hai messo a rispondere la prima volta (serve per "Come rispondi")
      return dopo.length ? { ...m, lastFromMe: true, risposto: true, tempo: Math.min(...dopo) - m.date } : m;
    });
  } catch { return lista; } // senza questo controllo l'app funziona lo stesso
}
function decodifica(s) { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; }
// Le mail in HTML portano righe fatte solo di spazi e caratteri invisibili (usati dalle newsletter per
// riempire l'anteprima): senza toglierli si vedono buchi enormi tra un paragrafo e l'altro.
const INVISIBILI = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0]/g;
function pulisci(t) {
  return t.replace(INVISIBILI, '').replace(/\r/g, '').replace(/[ \t\u00a0\u2000-\u200a\u3000]+/g, ' ')
    .split('\n').map((r) => r.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Testo completo di una mail. Mostrato sempre come testo semplice, mai come HTML.
// shortcut: decodifica tutto come UTF-8; le rare mail in altri set di caratteri possono avere lettere strane.
async function corpoMail(m) {
  if (corpi.has(m.id)) return corpi.get(m.id);
  if (DEMO) return m.corpo || m.snippet;
  if (èMs()) {
    const x = await gmail(`/messages/${m.id}?$select=body`, { headers: { Prefer: 'outlook.body-content-type="text"' } });
    const testo = pulisci(x.body?.content || m.snippet);
    corpi.set(m.id, testo);
    return testo;
  }
  const full = await gmail(`/messages/${m.id}?format=full`);
  const dec = (d) => new TextDecoder().decode(Uint8Array.from(atob(d.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
  let semplice = '', html = '';
  (function giro(p) {
    if (!p) return;
    if (p.mimeType === 'text/plain' && p.body?.data && !semplice) semplice = dec(p.body.data);
    else if (p.mimeType === 'text/html' && p.body?.data && !html) html = dec(p.body.data);
    (p.parts || []).forEach(giro);
  })(full.payload);
  let testo = semplice;
  if (!testo && html) {
    const doc = new DOMParser().parseFromString(html.replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)[^>]*>/gi, '$&\n'), 'text/html');
    doc.querySelectorAll('style, script, head').forEach((e) => e.remove());
    testo = doc.body.textContent;
  }
  testo = pulisci(testo || m.snippet);
  corpi.set(m.id, testo);
  return testo;
}

// Ingresso animato (3,6 s, si salta con un tocco). Senza animazioni ridotte: niente scena.
function avviaIntro() {
  if (ridotto() || !svgBase) return null;
  const el = $('intro');
  el.querySelector('[data-scena]').innerHTML = pilu();
  el.className = 'intro';
  el.hidden = false;
  void el.offsetWidth; // riparte da capo anche alla seconda volta
  el.classList.add('gioca');
  let salta;
  const fine = new Promise((ok) => { salta = ok; setTimeout(ok, 3700); });
  el.onclick = () => { el.classList.remove('gioca'); salta(); };
  fine.then(() => el.classList.add('attende'));
  return {
    fine,
    chiudi() { el.classList.add('esce'); setTimeout(() => { el.hidden = true; el.className = 'intro'; }, 450); },
  };
}

// Torna true se la posta è stata letta. Dentro l'app (aggiorna, cambio account) niente intro né schermata di caricamento.
let ultimoConto = '', ultimoAggiornamento = 0;
// Tornando su Pilù dopo un po', la posta si aggiorna da sola (se l'accesso è ancora valido).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !$('guscio').hidden && (DEMO || tokenAttivo()) && Date.now() - ultimoAggiornamento > 5 * 60e3) aggiornaPosta();
});
async function avvia({ conIntro = true } = {}) {
  const primaVolta = $('guscio').hidden;
  await piluPronto;
  // L'intro solo quando entri tu, una volta per sessione: non quando Pilù rientra da sola o si ricarica.
  const intro = primaVolta && conIntro && !sessionStorage.getItem('pilu:intro') ? avviaIntro() : null;
  if (intro) sessionStorage.setItem('pilu:intro', '1');
  if (primaVolta && !intro) $('caricamento').hidden = false;
  $('accedi').disabled = true; $('accedi').textContent = 'Un attimo…';
  const per = attivo;
  try {
    await piluPronto;
    const nuovi = await caricaMail();
    if (attivo !== per) return; // nel frattempo è stato scelto un altro account: ci pensa il suo caricamento
    messaggi = nuovi;
    corpi.clear();
    try { salva('elenco', nuovi); salva('elencoOra', Date.now()); } catch { /* spazio pieno: si va avanti senza copia */ }
    navigator.setAppBadge?.(nuovi.filter((m) => m.labels.includes('UNREAD')).length).catch(() => {});
    if (primaVolta || fuoriPosto[0]?.conto !== attivo) fuoriPosto = [];
    if (attese[0] && attese[0].to !== attivo) attese = [];
    if (intro) await intro.fine;
    $('accesso').hidden = true; $('guscio').hidden = false;
    disegnaConti();
    if (primaVolta || ultimoConto !== attivo) animaIngresso(); // aggiornare non rifà le entrate animate
    ultimoConto = attivo;
    localStorage.setItem(CHIAVE_ULTIMO, attivo);
    ultimoAggiornamento = Date.now();
    disegna();
    riassumiImportanti(); // subito, senza aspettare i voti: così aprendo una mail il riassunto c'è già
    giudicaAI().then(() => { faiPunto(); riassumiImportanti(); });
    if (leggi('auto', false)) { preparaBozze(messaggi); avviaAuto(); }
    if (inSospeso) setTimeout(riapriSospeso, 600);
    setTimeout(cercaFuoriPosto, DEMO ? 1200 : 2000);
    setTimeout(cercaAttese, DEMO ? 1600 : 5000); // dopo la ricerca fuori posto, per non sommare richieste a Gmail // dopo, così non si sommano troppe richieste a Gmail
    navigator.storage?.persist?.(); // chiede al browser di non cancellare da solo i dati salvati
    if (!localStorage.getItem('posta:guidaVista')) { localStorage.setItem('posta:guidaVista', '1'); setTimeout(apriGuida, 900); }
    else if (!AI_GUARDIANO && leggi('riassuntoVisto', '') !== new Date().toDateString() && daFareOggi().length) setTimeout(() => { if (!document.querySelector('dialog[open]') && aperta === null) apriRiassunto(); }, 2600);
    else if (!localStorage.getItem('posta:permessiVisti')) { localStorage.setItem('posta:permessiVisti', '1'); setTimeout(apriPermessi, 900); }
    return true;
  } catch (e) {
    if (attivo === per) {
      if (e.message === 'scaduto') disegnaCollegamento();
      else errore(!navigator.onLine || e instanceof TypeError ? 'Sei senza connessione: ti mostro le mail salvate' : 'Non riesco a leggere la posta. ' + e.message);
    }
    return false;
  } finally {
    disegnaRientro();
    $('caricamento').hidden = true;
    intro?.chiudi();
  }
}

// ---------- Aggiorna: tirando giù la pagina o con il bottone in alto ----------
// Pilù scende dall'alto: mentre controlla sbatte le ali, poi dice quante mail nuove sono arrivate.
let aggiornando = false;
function tirare(stato, testo = '', quanto = 0) {
  const t = $('tirare');
  if (!t.firstElementChild.innerHTML && svgBase) t.firstElementChild.innerHTML = pilu();
  const testa = document.querySelector('.lato').getBoundingClientRect(), c = document.querySelector('.contenuto').getBoundingClientRect();
  t.style.top = `${largo() ? 16 : testa.bottom + 8}px`;
  t.style.left = `${c.left + c.width / 2}px`;
  t.className = `tirare ${stato}`;
  if (testo) t.lastElementChild.textContent = testo;
  t.style.setProperty('--tira', quanto);
  t.hidden = stato === 'via';
}
async function aggiornaPosta() {
  if (aggiornando) return;
  if (!DEMO && !tokenAttivo()) { tirare('via'); return chiediAccesso(attivo); } // il tocco o il gesto permettono di aprire Google
  if (!navigator.onLine) { tirare('errore', 'Sei senza connessione', 1); setTimeout(() => tirare('via'), 1800); return; }
  aggiornando = true;
  tirare('lavora', 'Controllo la posta…', 1);
  const prima = new Set(messaggi.map((m) => m.id)), inizio = Date.now();
  const ok = await avvia();
  await new Promise((r) => setTimeout(r, Math.max(0, 700 - (Date.now() - inizio)))); // abbastanza per vederlo
  const nuove = messaggi.filter((m) => !prima.has(m.id)).length;
  tirare(ok ? 'fatto' : 'errore', !ok ? 'Non riesco a controllare' : nuove ? (nuove === 1 ? 'È arrivata 1 mail nuova' : `Sono arrivate ${nuove} mail nuove`) : 'Nessuna mail nuova', 1);
  setTimeout(() => { tirare('esce', '', 0); setTimeout(() => { tirare('via'); aggiornando = false; }, 300); }, 1500);
}
$('aggiorna').onclick = aggiornaPosta;
// Mail nuove quasi subito: ogni 20 secondi, con l'app aperta, chiedo a Gmail o Outlook solo un segno leggerissimo
// (non tutta la posta). Se è cambiato, aggiorno in silenzio e ti avviso. Ad app chiusa il telefono ferma Pilù.
let segnoVisto = '';
async function segnoPosta() {
  if (èMs()) { const { value = [] } = await gmail('/mailFolders/inbox/messages?$top=1&$select=id&$orderby=receivedDateTime desc'); return value[0]?.id || ''; }
  return String((await gmail('/profile')).historyId || '');
}
let ultimoGuardo = 0;
async function guardaNuove() {
  if (document.hidden && Date.now() - ultimoGuardo < 55e3) return; // in secondo piano basta una volta al minuto
  ultimoGuardo = Date.now();
  if (DEMO || aggiornando || !navigator.onLine || $('guscio').hidden || !tokenAttivo()) return;
  const per = attivo;
  const s = await segnoPosta().catch(() => '');
  if (!s || attivo !== per) return;
  if (!segnoVisto.startsWith(per + '|')) { segnoVisto = per + '|' + s; return; }
  if (segnoVisto === per + '|' + s || aperta !== null || document.querySelector('dialog[open]')) return; // con una mail aperta aspetto che finisci
  aggiornando = true;
  const prima = new Set(messaggi.map((m) => m.id));
  const ok = await avvia().catch(() => false);
  aggiornando = false;
  if (!ok || attivo !== per) return;
  segnoVisto = per + '|' + s;
  const nuove = messaggi.filter((m) => !prima.has(m.id) && !m.lastFromMe);
  if (!nuove.length) return;
  if (!document.hidden) avviso(nuove.length === 1 ? `Nuova mail da ${nome(nuove[0])}` : `Sono arrivate ${nuove.length} mail nuove`);
  avvisaNuove(nuove, per);
}
// Notifiche delle mail nuove, secondo quanto contano: le importanti restano sullo schermo e vibrano.
async function avvisaNuove(nuove, per) {
  const scelta = leggi('notificheMail', 'importanti');
  if (scelta === 'nessuna') return;
  // L'importanza la decide Gemini leggendo la mail e il contesto (chi scrive, cosa chiede, conseguenze).
  // Se un giudizio è già in corso aspetto che finisca, poi faccio giudicare le mail nuove rimaste.
  for (let i = 0; giudicando && i < 40; i++) await new Promise((r) => setTimeout(r, 500));
  await giudicaAI().catch(() => {});
  if (attivo !== per) return;
  const g = leggi('giudizi', {}), persone = leggi('persone', []);
  for (const m of nuove.slice(0, 5)) {
    const voto = g[m.id]?.voto;
    const { punti, motivi } = priorita(m, persone, new Date(), g[m.id]);
    const persona = motivi.includes('persona importante');
    // Con Gemini: 3 = importante (resta sullo schermo e vibra), 2 = da vedere (notifica normale), 0-1 niente.
    // Senza Gemini (non risponde): regole prudenti, e nel dubbio una notifica normale invece del silenzio.
    const alta = persona || (voto !== undefined ? voto === 3 : punti >= 6);
    const conta = alta || (voto !== undefined ? voto >= 2 : !isNewsletter(m) && punti >= 3);
    if (!conta && scelta === 'importanti') continue;
    if (scelta === 'tutte' && (voto === 0 || (voto === undefined && isNewsletter(m)))) continue;
    const perche = g[m.id]?.perche || motivi[0] || '';
    notifica(alta ? `Importante: ${nome(m)}` : `Nuova mail da ${nome(m)}`, [m.subject, perche].filter(Boolean).join(' · '), 'nuova-' + m.id,
      { livello: alta ? 'alta' : 'normale', id: m.id, toast: false });
  }
}
setInterval(guardaNuove, 20e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(guardaNuove, 1500); });
(() => {
  let y0 = null, x0 = 0, tira = 0;
  const libero = () => !$('guscio').hidden && scrollY <= 0 && aperta === null && !document.querySelector('dialog[open]') && !aggiornando;
  addEventListener('touchstart', (e) => { y0 = libero() && e.touches.length === 1 ? e.touches[0].clientY : null; x0 = e.touches[0].clientX; tira = 0; }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (y0 === null) return;
    const dy = e.touches[0].clientY - y0, dx = e.touches[0].clientX - x0;
    if (dy <= 0 || scrollY > 0 || Math.abs(dx) > dy) { if (tira) tirare('via'); tira = 0; return; }
    tira = Math.min(1, dy / 140);
    tirare(tira >= 0.6 ? 'pronto' : 'tira', tira >= 0.6 ? 'Lascia per aggiornare' : 'Tira giù per aggiornare', tira);
  }, { passive: true });
  const fine = () => {
    if (y0 === null) return;
    y0 = null;
    if (tira >= 0.6) aggiornaPosta(); else if (tira) tirare('via');
    tira = 0;
  };
  addEventListener('touchend', fine);
  addEventListener('touchcancel', () => { y0 = null; if (tira && !aggiornando) tirare('via'); tira = 0; });
})();

// ---------- Sezioni ----------
// Niente View Transitions: sul telefono le loro copie finivano sopra la barra in alto e quella in basso.
function transizione(fn) { fn(); }
// Tasto Indietro (Android, gesto, browser): prima chiude la mail aperta, poi torna a Oggi, poi esce.
let guardia = false, ignoraPop = false;
function sincronizzaIndietro() {
  const serve = !$('guscio').hidden && (aperta !== null || scheda !== 'oggi');
  if (serve && !guardia) { history.pushState({ pilu: 1 }, ''); guardia = true; }
  else if (!serve && guardia) { guardia = false; ignoraPop = true; history.back(); }
}
addEventListener('popstate', () => {
  if (ignoraPop) { ignoraPop = false; return; }
  guardia = false;
  if ($('finestraBozza').open) { $('finestraBozza').close(); return sincronizzaIndietro(); }
  if (aperta !== null) chiudiLettore(); else if (scheda !== 'oggi') mostraScheda('oggi');
  sincronizzaIndietro();
});
function mostraScheda(nome) {
  if (nome === scheda) return;
  scheda = nome;
  scrollTo({ top: 0, behavior: 'instant' }); // subito in cima, prima di mostrare la nuova pagina
  document.querySelectorAll('[data-scheda]').forEach((b) => (b.dataset.scheda === nome ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  document.querySelectorAll('.pannello').forEach((p) => {
    p.hidden = p.id !== nome;
    p.classList.remove('mostra');
    if (!p.hidden) { void p.offsetWidth; p.classList.add('mostra'); }
  });
  sincronizzaIndietro();
}

const ora = (d) => {
  const data = new Date(d);
  return data.toDateString() === new Date().toDateString()
    ? data.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })
    : data.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric' });
};
const nome = (m) => m.from.split('<')[0].replace(/"/g, '').trim() || m.fromEmail;
const faccia = (testo, grande = false) => `<span class="faccia" style="--c:${coloreDi(testo)}${grande ? ';width:48px;height:48px' : ''}" aria-hidden="true">${esc((testo.match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase())}</span>`;
const classeMotivo = (t) => (/già risposto|segnata come importante/.test(t) ? 'p-news' : /aspetta/.test(t) ? 'p-risposta' : t.includes('persona') ? 'p-persona' : /urgent|scade oggi|scritto/.test(t) ? 'p-urgente' : t.includes('risposta') ? 'p-risposta' : t.includes('newsletter') ? 'p-news' : '');
const motivi = (m) => (m.motivi?.length ? `<p class="perche">${m.motivi.map((x) => `<span class="${classeMotivo(x)}">${esc(x.charAt(0).toUpperCase() + x.slice(1))}</span>`).join('')}</p>` : '');

function riga(m, i, conMotivo) {
  return `<li class="mail ${m.labels.includes('UNREAD') ? 'non-letta' : ''} ${aperta === m.id ? 'scelta' : ''}" style="--i:${Math.min(i, 10)}" data-apri="${esc(m.id)}" tabindex="0" role="button" aria-label="Apri la mail di ${esc(nome(m))}: ${esc(m.subject)}">
    ${faccia(nome(m))}
    <div>
      <div class="mail-testa"><span class="mail-da">${esc(nome(m))}</span>${leggi('bozze', {})[m.id] ? '<span class="bozza-pronta">Bozza pronta</span>' : ''}<span class="ora">${ora(m.date)}</span></div>
      <p class="mail-oggetto">${esc(m.subject || '(senza oggetto)')}</p>
      ${(() => { const r = aiDi(m.id) || riassuntoMail(m, corpi.get(m.id) || m.corpo || ''); return r.daFare ? `<p class="mail-fare">${icona('freccia')}${esc(r.fare)}</p>` : `<p class="mail-anteprima">${esc(m.snippet)}</p>`; })()}
      ${conMotivo ? motivi({ motivi: m.motivi?.slice(0, 2) }) : ''}
    </div></li>`;
}
const vuoto = (titolo, testo, ic = 'sole') => `<div class="vuoto">${icona(ic)}<div><b>${esc(titolo)}</b>${esc(testo)}</div></div>`;
const lista = (arr, vuotoHtml, conMotivo = false) => (arr.length ? `<ul class="lista">${arr.map((m, i) => riga(m, i, conMotivo)).join('')}</ul>` : vuotoHtml);

function disegna() {
  // Se si sta scrivendo in un campo (firma, ricerca, persone), dopo il ridisegno il testo e il cursore restano.
  const f = document.activeElement, campo = f?.id && /^(INPUT|TEXTAREA)$/.test(f.tagName) && !['file', 'checkbox'].includes(f.type) ? f : null;
  const scritto = campo && { id: campo.id, v: campo.value, a: campo.selectionStart, b: campo.selectionEnd };
  ridisegna();
  disegnaCollegamento();
  const n = scritto && $(scritto.id);
  if (n && n !== campo) { n.value = scritto.v; n.focus({ preventScroll: true }); try { n.setSelectionRange(scritto.a, scritto.b); } catch { /* campo senza cursore */ } }
}
function ridisegna() {
  const r = riassunto(messaggi, leggi('persone', []), new Date(), leggi('giudizi', {}));
  messaggi = r.ordinati;
  disegnaOggi(r);
  disegnaPosta(r);
  disegnaAttivita();
  disegnaImpostazioni();
  conteggi(r);
}

function conteggi(r = riassunto(messaggi, leggi('persone', []), new Date(), leggi('giudizi', {}))) {
  const valori = { oggi: new Set([...r.daRispondere, ...r.scadonoOggi, ...fuoriPosto].map((m) => m.id)).size, posta: r.nonLette, dafare: leggi('attivita', []).filter((a) => !a.fatto).length };
  for (const [k, v] of Object.entries(valori)) {
    const el = document.querySelector(`[data-conteggio="${k}"]`);
    const nuovo = v ? String(v) : '';
    if (el.textContent !== nuovo) { el.textContent = nuovo; el.classList.remove('nuovo'); void el.offsetWidth; el.classList.add('nuovo'); }
  }
}

// Nome ricavato dall'indirizzo: andrea.rossi -> Andrea Rossi, m.rossi -> M. Rossi
const partiNome = () => attivo.split('@')[0].split(/[._-]+/).filter((x) => /^\p{L}+$/u.test(x)).map((x) => x[0].toUpperCase() + x.slice(1));
const primoNome = () => (partiNome()[0]?.length > 1 ? partiNome()[0] : '');
const mioNome = () => leggi('firma', '').trim() || partiNome().map((x) => (x.length === 1 ? x + '.' : x)).join(' ');

function frasePilu(r, nuove) {
  const h = new Date().getHours();
  const ciao = `${h >= 5 && h < 12 ? 'Buongiorno' : h >= 12 && h < 18 ? 'Buon pomeriggio' : 'Buonasera'}${primoNome() ? ', ' + primoNome() : ''}.`;
  if (!DEMO && !tokenAttivo() && !messaggi.length) return `${ciao} Tocca Ricollega qui sopra e ti mostro la posta`;
  if (fuoriPosto.length) return `${ciao} ${fuoriPosto.length === 1 ? 'Una mail che ti serve è finita fuori posto' : `${fuoriPosto.length} mail che ti servono sono finite fuori posto`}: ${fuoriPosto.length === 1 ? "te l'ho messa" : 'te le ho messe'} qui sotto`;
  if (!messaggi.length) return `${ciao} Questa settimana non è arrivato niente. Tutto tranquillo`;
  if (r.scadonoOggi.length) return r.scadonoOggi.length === 1 ? `${ciao} Oggi scade una cosa: te l'ho messa qui sotto` : `${ciao} Oggi scadono ${r.scadonoOggi.length} cose: te le ho messe qui sotto`;
  const attesa = r.daRispondere.map((m) => [m, giorniDa(m)]).sort((a, b) => b[1] - a[1])[0];
  if (attesa && attesa[1] >= 2) return `${ciao} ${nome(attesa[0])} ti aspetta da ${attesa[1]} giorni${r.daRispondere.length > 1 ? `, e in tutto ${r.daRispondere.length} persone aspettano una risposta` : ''}`;
  if (r.daRispondere.length) return `${ciao} ${r.daRispondere.length === 1 ? 'Una persona aspetta' : r.daRispondere.length + ' persone aspettano'} una tua risposta`;
  if (nuove) return `${ciao} ${nuove === 1 ? 'È arrivata una mail nuova' : `Sono arrivate ${nuove} mail nuove`}, niente di urgente`;
  return `${ciao} Niente di urgente oggi. Ti ho messo tutto in ordine`;
}

const puntoPronto = () => leggi('punto', {}).firma?.startsWith(new Date().toDateString());
function puntoHtml() {
  const p = leggi('punto', {}), giorno = new Date().toDateString(), via = inutili();
  const testo = p.firma?.startsWith(giorno) ? p.testo : '';
  if (!testo && !via.length) return '';
  const chi = [...new Set(via.map((m) => nome(m)))].slice(0, 3).join(', ');
  return `<section class="punto">
    ${testo ? `<h2>${icona('lampo')}Il punto di oggi</h2><p>${esc(testo)}</p>${p.voci?.length || daFareOggi().length ? `<button type="button" class="link punto-lista" data-riassunto="1">Vedi mail per mail${icona('freccia')}</button>` : ''}` : ''}
    ${via.length ? `<div class="pulizia"><span><b>${via.length === 1 ? 'Una mail non ti serve' : `${via.length} mail non ti servono`}</b><small>${esc(chi)}${via.length > 3 ? ' e altre' : ''}</small></span><button type="button" class="secondario" data-pulizia="1">${icona('archivia')}Archivia</button></div>` : ''}
  </section>`;
}
function disegnaOggi(r) {
  const oggi = new Date().toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  const nuove = messaggi.filter((m) => Date.now() - m.date < 864e5);
  const daLeggere = nuove.filter((m) => m.labels.includes('UNREAD')).length;
  $('oggi').innerHTML = `
    ${piccio('saluta', frasePilu(r, nuove.length))}
    ${puntoHtml()}
    ${puntoPronto() ? '' : `<button class="riassumi" data-riassunto="1">${icona('lampo')}<span><b>Riassumimi la giornata</b><small>Chi ti chiede cosa, e cosa devi fare</small></span>${icona('freccia')}</button>`}
    <header class="testata"><h1>${esc(oggi.charAt(0).toUpperCase() + oggi.slice(1))}</h1><p class="sec">${esc(attivo)}${leggi('auto', false) ? ' · <span class="stato-auto">Risposta automatica attiva</span>' : ''}</p></header>
    ${sezioneFuoriPosto()}
    ${sezioneAttese()}
    <div class="colonne">
      <section id="sez-scadenze"><h2 class="sezione">Scade oggi</h2>${lista(r.scadonoOggi, vuoto('Niente in scadenza oggi', 'Nessuna mail chiede qualcosa per oggi'))}</section>
      <section id="sez-risposta"><h2 class="sezione">Aspettano una tua risposta</h2>${lista(r.daRispondere.filter((m) => !r.scadonoOggi.includes(m)).slice(0, 6), (r.daRispondere.length ? vuoto('Solo quelle qui sopra', 'Chi aspetta una risposta è già nella lista in scadenza') : vuoto('Nessuno ti aspetta', 'Hai risposto a tutti')))}</section>
    </div>
    ${sezioneEfficienza()}`;
  contaNumeri();
  const eff = $('sez-efficienza'); if (eff) osservaEff.observe(eff);
}

function disegnaPosta(r = riassunto(messaggi, leggi('persone', []), new Date(), leggi('giudizi', {}))) {
  const primo = r.ordinati[0];
  $('posta').innerHTML = `
    ${piccio('salta', ricerca?.archivio ? 'Qui ritrovi le mail che hai archiviato' : ricerca?.risposta ? 'Ho letto le tue mail della settimana' : ricerca ? 'Ecco cosa ho trovato in tutta la tua posta' : primo ? `In cima c'è ${nome(primo)}${primo.motivi[0] ? ': ' + primo.motivi[0] : ''}` : 'Questa settimana non è arrivato niente')}
    <header class="testata"><h1>Posta</h1><p class="sec">${ricerca?.archivio ? 'Le mail archiviate negli ultimi 30 giorni. Aprine una per rimetterla in Posta' : ricerca ? 'Risultati della ricerca. Tocca una mail per leggerla e rispondere' : VISTE[vistaPosta()][1]}</p></header>
    <form id="formCerca" class="cerca" role="search">
      ${icona('cerca')}<input id="testoCerca" type="search" placeholder="Cerca o fai una domanda" aria-label="Cerca nella posta o fai una domanda" value="${esc(ricerca?.archivio ? '' : ricerca?.q || '')}" enterkeyhint="search">
      <button class="primario">Cerca</button>
    </form>
    ${ricerca?.risposta ? `<section class="risposta-ai" aria-live="polite"><h2>${icona('lampo')}Pilù risponde</h2><p>${esc(ricerca.risposta)}</p></section>` : ''}
    ${ricerca?.risposta && !ricerca.risultati.length ? `<p class="sec piccolo"><button type="button" class="link" data-fine-ricerca="1">Torna alla posta</button></p>` : ricerca ? `<h2 class="sezione">${ricerca.archivio ? 'Archiviate' : ricerca.risposta ? 'Dalle tue mail' : `Risultati per “${esc(ricerca.q)}”`} <span class="quanti">${ricerca.risultati.length}</span><button type="button" class="link" data-fine-ricerca="1" style="margin-left:auto">Torna alla posta</button></h2>
      ${lista(ricerca.risultati, ricerca.archivio ? vuoto('Nessuna mail archiviata', 'Quando archivi una mail la ritrovi qui', 'posta') : vuoto('Nessun risultato', 'Prova con un\'altra parola o con il nome di chi ti ha scritto', 'cerca'))}`
      : `<div class="viste" role="group" aria-label="Come ordinare la posta">${Object.entries(VISTE).map(([k, [t]]) => `<button type="button" class="chip neutro vista" data-vista="${k}" aria-pressed="${k === vistaPosta()}">${t}${k !== 'importanti' && k !== 'recenti' ? ` <span class="quanti">${inVista(k, r).length}</span>` : ''}</button>`).join('')}<button type="button" class="chip neutro vista" data-archiviate="1">${icona('archivia')}Archiviate</button></div>
        ${vistaPosta() === 'importanti' ? postaOrdinata(r.ordinati) : lista(inVista(vistaPosta(), r), vuoto(...VUOTI[vistaPosta()]), vistaPosta() !== 'recenti')}`}`;
}

// Viste della posta: scegli tu come vederla. La scelta resta per ogni account.
const VISTE = {
  importanti: ['Importanti', 'Le mail degli ultimi 7 giorni, le più importanti in alto. Tocca una mail per leggerla e rispondere'],
  recenti: ['Più recenti', 'Tutte le mail degli ultimi 7 giorni, in ordine di arrivo'],
  rispondere: ['Da rispondere', 'Chi ti aspetta da più tempo è in alto'],
  nonlette: ['Non lette', 'Le mail che non hai ancora aperto, le più importanti in alto'],
};
const VUOTI = {
  recenti: ['Nessuna mail', 'Negli ultimi 7 giorni non è arrivato niente'],
  rispondere: ['Nessuno aspetta', 'Hai risposto a tutti'],
  nonlette: ['Tutto letto', 'Non ci sono mail da aprire'],
};
const vistaPosta = () => (VISTE[leggi('vista', '')] ? leggi('vista', '') : 'importanti');
function inVista(k, r) {
  if (k === 'recenti') return [...r.ordinati].sort((a, b) => b.date - a.date);
  // chi aspetta da più tempo in alto, con quanti giorni sono passati
  if (k === 'rispondere') return r.daRispondere.filter((m) => !m.risposto).sort((a, b) => a.date - b.date)
    .map((m) => { const g = giorniDa(m); return g ? { ...m, motivi: [g === 1 ? 'aspetta da ieri' : `aspetta da ${g} giorni`, ...(m.motivi || []).filter((x) => !/aspetta/.test(x))] } : m; });
  if (k === 'nonlette') return r.ordinati.filter((m) => m.labels.includes('UNREAD'));
  return r.ordinati;
}

// Prima le mail vere, poi newsletter e promozioni raccolte in un gruppo chiuso: si apre con un tocco.
let promoAperte = false;
function postaOrdinata(ordinati) {
  if (!ordinati.length) return vuoto('Nessuna mail', 'Negli ultimi 7 giorni non è arrivato niente');
  const promo = ordinati.filter(isNewsletter), vere = ordinati.filter((m) => !isNewsletter(m));
  return `${lista(vere, vuoto('Solo newsletter e promozioni', 'Questa settimana non ti ha scritto nessuno di persona'), true)}
    ${promo.length ? `<details class="promo" ${promoAperte ? 'open' : ''}><summary><span>${icona('posta')}Newsletter e promozioni</span><span class="quanti">${promo.length}</span></summary>${notizieHtml(promo)}${lista(promo, '', false)}</details>` : ''}`;
}
document.addEventListener('toggle', (e) => { if (e.target.classList?.contains('promo')) { promoAperte = e.target.open; if (promoAperte) faiNotizie(); } }, true);
// Notizie in breve: si chiede a Gemini solo quando apri le newsletter, e solo se sono almeno 2.
const promoDi = () => messaggi.filter(isNewsletter);
const firmaNotizie = (promo) => promo.map((m) => m.id).sort().join(',');
function notizieHtml(promo) {
  if (promo.length < 2 || !AI_GUARDIANO) return '';
  const n = leggi('notizie', {});
  return `<p class="notizie">${icona('lampo')}<span>${n.firma === firmaNotizie(promo) ? esc(n.testo) : 'Leggo le newsletter per te…'}</span></p>`;
}
let facendoNotizie = false;
async function faiNotizie() {
  const promo = promoDi(), firma = firmaNotizie(promo);
  if (promo.length < 2 || !AI_GUARDIANO || facendoNotizie || leggi('notizie', {}).firma === firma) return;
  const per = attivo;
  facendoNotizie = true;
  try {
    const g = await aiPronta();
    if (!g) throw new Error('spento');
    const testo = await ai.notizie(g.chiave, g.modello, promo.slice(0, 20));
    if (attivo !== per) return;
    salva('notizie', { firma, testo });
  } catch { if (attivo === per) salva('notizie', { firma, testo: 'Adesso non riesco a riassumerle: aprile una per una.' }); }
  finally { facendoNotizie = false; if (attivo === per) document.querySelectorAll('.notizie span').forEach((el) => { el.textContent = leggi('notizie', {}).testo; }); }
}

// Una domanda ("cosa mi ha chiesto Giulia?") la passo a Gemini con le mail della settimana; il resto è una ricerca normale.
const èDomanda = (q) => !!AI_GUARDIANO && q.split(/\s+/).length >= 3 && (/\?$/.test(q) || /^(chi|cosa|che|quando|dove|quanto|quanti|quante|come|perch[eé]|qual[ie]?|devo|ho|mi|c'è|ci sono)\b/i.test(q));
async function rispondi(q) {
  const g = await aiPronta();
  if (!g) return null;
  const mail = messaggi.slice(0, 40).map((m) => ({ ...m, testo: aiDi(m.id)?.riassunto ? `${aiDi(m.id).riassunto} ${m.snippet}` : m.snippet }));
  const r = await ai.chiedi(g.chiave, g.modello, q, mail, { io: mioNome() || attivo });
  return { risposta: r.risposta, risultati: r.mail.map((i) => messaggi[i]).filter(Boolean) };
}
async function cerca(q) {
  q = q.trim();
  if (!q) { ricerca = null; return transizione(() => disegnaPosta()); }
  const b = $('formCerca').querySelector('button'), per = attivo;
  b.disabled = true; b.textContent = 'Cerco…';
  try {
    if (èDomanda(q)) {
      b.textContent = 'Ci penso…';
      const risposta = await rispondi(q).catch(() => null);
      if (attivo !== per) return;
      if (risposta) { ricerca = { q, ...risposta }; return transizione(() => disegnaPosta()); }
    }
    const parole = q.toLowerCase().split(/\s+/);
    const soloQui = !DEMO && (!tokenAttivo() || !navigator.onLine); // senza Google cerco tra le mail salvate
    if (soloQui) avviso(tokenAttivo() ? 'Senza connessione cerco solo tra le mail salvate' : `Cerco tra le mail salvate. Per cercare in tutta ${nomePosta()} ricollega ${nomeServizio()}`, tokenAttivo() ? undefined : { etichetta: 'Ricollega', fn: () => chiediAccesso(attivo) });
    const risultati = DEMO || soloQui
      ? messaggi.filter((m) => parole.every((p) => `${m.from} ${m.subject} ${m.snippet}`.toLowerCase().includes(p)))
      : await segnaRisposte(await leggiMail(q, 25), per);
    if (attivo !== per) return;
    ricerca = { q, risultati };
    transizione(() => disegnaPosta());
  } catch (e) {
    avviso(e instanceof TypeError ? 'Sei senza connessione: riprova quando torna' : 'Ricerca non riuscita, riprova');
    b.disabled = false; b.textContent = 'Cerca';
  }
}

// Le entrate animate partono solo quando si apre una scheda o si entra: dopo un'azione
// (archivia, leggi, aggiorna) la pagina si aggiorna ferma, senza far saltare tutto.
let animaFino = 0, animaTimer;
function animaIngresso() {
  const c = document.querySelector('.contenuto');
  c.classList.add('anima');
  animaFino = Date.now() + 1400;
  clearTimeout(animaTimer);
  animaTimer = setTimeout(() => c.classList.remove('anima'), 1400);
}

// I numeri salgono da 0 al valore vero (solo all'entrata).
function contaNumeri() {
  document.querySelectorAll('[data-conta]').forEach((el) => {
    const fine = Number(el.dataset.conta), t0 = performance.now() + 250;
    if (ridotto() || !fine || Date.now() > animaFino) return (el.textContent = fine);
    const passo = (t) => { const k = Math.max(0, Math.min(1, (t - t0) / 800)); el.textContent = Math.round(fine * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(passo); };
    requestAnimationFrame(passo);
  });
}

// ---------- Mail aperta ----------
const TONI = [['lei', 'Formale (Lei)'], ['collega', 'Professionale'], ['amico', 'Amichevole']];
const tonoDi = (m) => tonoScelto || registro(m, corpi.get(m.id) || '');

function disegnaRisposte(m) {
  const box = $('risposte');
  if (!box) return;
  const tono = tonoDi(m);
  const sugg = suggerimenti(m, { tono, mioNome: mioNome() });
  const colori = ['', 'rosa', 'menta'];
  const pronta = leggi('bozze', {})[m.id];
  const daAI = aiDi(m.id)?.risposta;
  // Il testo è già pronto: di base la risposta su misura di Gemini, altrimenti la prima proposta.
  const scelta = suggScelto ?? (daAI ? -5 : 0);
  // se l'hai già cambiato a mano, un aggiornamento in arrivo (riassunto di Gemini) non te lo cancella
  const testoScelto = anteprimaToccata && $('anteprima') ? $('anteprima').value : scelta === -5 ? componi(m, daAI || '', { tono, mioNome: mioNome() }) : sugg[scelta]?.testo || '';
  box.innerHTML = `
    ${pronta ? `<div class="bozza-auto"><div><b>Ho già preparato una risposta</b><span class="sec piccolo">È tra le bozze di ${nomePosta()}. Controllala e inviala tu.</span></div><button class="primario" data-bozza-auto="${esc(m.id)}">Rivedi e invia</button></div>` : ''}
    <h3>${pronta ? 'Oppure rispondi in un altro modo' : 'Rispondi'}</h3>
    <p class="sec piccolo passo">1. Scegli il tono</p>
    <div class="toni" role="radiogroup" aria-label="Tono della risposta">${TONI.map(([k, t]) => `<button role="radio" aria-checked="${k === tono}" data-tono="${k}">${t}</button>`).join('')}</div>
    <p class="nota tono-nota">${tonoScelto ? 'Hai scelto tu il tono' : 'Il tono l\'ho scelto io in base a come ti hanno scritto'}</p>
    <p class="sec piccolo passo">2. Scegli cosa rispondere: il testo cambia subito qui sotto</p>
    <div class="chip-riga" role="radiogroup" aria-label="Cosa rispondere">
      ${daAI ? `<button class="chip ai" role="radio" aria-checked="${scelta === -5}" data-scegli="-5">${icona('lampo')}Su misura</button>` : ''}
      ${sugg.map((x, k) => `<button class="chip ${colori[k] || ''}" role="radio" aria-checked="${scelta === k}" style="--k:${k}" data-scegli="${k}">${esc(x.etichetta)}</button>`).join('')}
      <button class="chip neutro" style="--k:${sugg.length}" data-rispondi="${esc(m.id)}" data-sugg="-1">${icona('matita')}La scrivo io</button>
    </div>
    <textarea id="anteprima" class="anteprima" rows="8" aria-label="Testo della risposta, puoi cambiarlo">${esc(testoScelto)}</textarea>
    <button class="primario usa-testo" data-usa-testo="${esc(m.id)}">${icona('invia')}Rivedi e invia</button>
    <button class="secondario" data-attivita="${esc(m.id)}">${icona('attivita')}Aggiungi alle cose da fare</button>`;
}

// Traduzione con un tocco; un altro tocco torna al testo originale.
const tradotte = new Map(), originali = new Map();
async function traduciMail(b) {
  const id = b.dataset.traduci, c = $('corpoMail');
  if (!b.dataset.tradotta) originali.set(id, c.textContent);
  const orig = originali.get(id);
  if (b.dataset.tradotta) { c.textContent = orig; delete b.dataset.tradotta; b.lastChild.textContent = 'Traduci in italiano'; return; }
  b.disabled = true; b.lastChild.textContent = 'Traduco…';
  try {
    if (!tradotte.has(id)) { const g = await aiPronta(); if (!g) throw new Error('spento'); tradotte.set(id, await ai.traduci(g.chiave, g.modello, orig)); }
    if (aperta !== id) return;
    c.textContent = tradotte.get(id); b.dataset.tradotta = '1'; b.lastChild.textContent = 'Mostra l\'originale';
  } catch { b.lastChild.textContent = 'Traduci in italiano'; avviso('Non riesco a tradurla adesso: riprova tra poco'); }
  finally { b.disabled = false; }
}

async function apriMail(id, da) {
  const m = trova(id);
  if (!m) return;
  aperta = id;
  tonoScelto = null; suggScelto = null; anteprimaToccata = false;
  sincronizzaIndietro();
  document.querySelectorAll('.mail').forEach((li) => li.classList.toggle('scelta', li.dataset.apri === id));
  const quando = new Date(m.date).toLocaleString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const copia = altriDestinatari(m, attivo);
  const fuori = fuoriPosto.find((x) => x.id === id);
  $('lettoreContenuto').innerHTML = `
    ${!fuori && ricerca?.archivio && !m.labels.includes('INBOX') ? `<div class="fuori-mail lettore-fuori"><p class="fuori-titolo">${icona('archivia')}Questa mail è archiviata</p><p class="fuori-perche">Non è in Posta in arrivo. Se ti serve ancora, rimettila lì</p><div class="fuori-azioni"><button class="primario" data-rimetti-arch="${esc(id)}">Rimettila in Posta</button></div></div>` : ''}
    ${fuori ? `<div class="fuori-mail lettore-fuori"><p class="fuori-titolo">${icona('avviso')}${fuori.dove === 'spam' ? `È ${nelloSpam()}, ma ti serve` : 'Non è in Posta in arrivo, ma ti serve'}</p><p class="fuori-perche">${esc(fuori.perche.charAt(0).toUpperCase() + fuori.perche.slice(1))}</p><div class="fuori-azioni"><button class="primario" data-rimetti="${esc(id)}">Rimettila in Posta</button></div></div>` : ''}
    ${motivi(m)}
    <h2 class="lettore-oggetto">${esc(m.subject || '(senza oggetto)')}</h2>
    <div class="mittente">${faccia(nome(m), true)}<div><b>${esc(nome(m))}</b><span class="meta">${esc(m.fromEmail)} · ${esc(quando)}</span>${copia.length ? `<span class="meta">In copia anche: ${esc(copia.join(', '))}</span>` : ''}</div></div>
    <div id="inBreve"></div>
    <div class="corpo-mail" id="corpoMail"><div class="scheletro"><i></i><i></i><i></i></div></div>
    <div class="rispondi-box" id="risposte"></div>`;
  disegnaRisposte(m);
  disegnaInBreve(m, m.corpo || m.snippet);
  $('apriGmail').href = èMs() ? (/^https:\/\//.test(m.link || '') ? m.link : 'https://outlook.live.com/mail/') : `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(attivo)}#all/${encodeURIComponent(m.threadId)}`;
  $('apriGmail').lastChild.textContent = `Apri in ${nomePosta()}`;
  $('archivia').dataset.archivia = id;
  $('archivia').hidden = !m.labels.includes('INBOX');
  const l = $('lettore');
  l.hidden = false;
  $('velo').hidden = false;
  // se intanto la mail è stata chiusa (tocco veloce, cambio scheda) non la riapro
  requestAnimationFrame(() => { if (aperta !== id) return; l.classList.add('aperto'); $('velo').classList.add('visibile'); });
  l.querySelector('[data-chiudi-lettore]').focus({ preventScroll: true });
  lettoreDa = da;
  // Aprirla qui vale come leggerla, anche su Gmail.
  if (m.labels.includes('UNREAD')) {
    m.labels = m.labels.filter((x) => x !== 'UNREAD');
    document.querySelectorAll(`[data-apri="${CSS.escape(id)}"]`).forEach((li) => li.classList.remove('non-letta'));
    conteggi();
    modifica(id, { removeLabelIds: ['UNREAD'] }).catch(() => {});
  }
  try {
    const testo = await corpoMail(m);
    if (aperta !== id) return;
    $('corpoMail').textContent = testo;
    if (AI_GUARDIANO && straniera(testo)) $('corpoMail').insertAdjacentHTML('beforebegin', `<p class="traduci"><button type="button" class="chip neutro" data-traduci="${esc(id)}">${icona('lampo')}Traduci in italiano</button></p>`);
    chiediAI(m, testo);
    disegnaInBreve(m, testo);
    if (!tonoScelto) disegnaRisposte(m); // con il testo intero il tono si capisce meglio
  } catch (e) {
    if (aperta !== id) return;
    $('corpoMail').textContent = m.snippet;
    if (e.message === 'scaduto' || !navigator.onLine || e instanceof TypeError) $('corpoMail').insertAdjacentHTML('beforeend', `<p class="nota">Questo è solo l'inizio della mail. ${e.message === 'scaduto' ? '<button class="link" data-ricollega="1">Ricollegati a Google</button> per leggerla tutta' : 'Senza connessione non posso scaricarla tutta'}</p>`);
  }
}
// ---------- Riassunto della giornata in una finestra: chi vuole cosa, e cosa devi fare ----------
function daFareOggi() {
  const r = riassunto(messaggi, leggi('persone', []), new Date(), leggi('giudizi', {}));
  return r.ordinati.filter((m) => !isNewsletter(m)).map((m) => ({ m, r: aiDi(m.id) || riassuntoMail(m, corpi.get(m.id) || m.corpo || '') }))
    .filter((x) => x.r.daFare).sort((a, b) => b.r.urgente - a.r.urgente).slice(0, 8);
}
function disegnaRiassunto() {
  const p = leggi('punto', {});
  const fatte = p.firma?.startsWith(new Date().toDateString()) && p.voci ? p.voci.map((v) => ({ v, m: trova(v.id) })).filter((x) => x.m) : null;
  const sollecita = attese.slice(0, 3).map((m) => `<li class="riass">${faccia(nome(m))}<div><b>${esc(nome(m))}</b><span class="riass-vuole">Non ti ha ancora risposto: ${esc(m.subject)}</span><span class="riass-fare">${icona('freccia')}Sollecitare</span></div><button class="chip neutro" data-sollecita="${esc(m.id)}">Sollecita</button></li>`).join('');
  if (fatte) {
    // il riassunto vero: Gemini ha letto le mail intere
    $('riassuntoFrase').textContent = p.testo;
    $('riassuntoFrase').className = 'riassunto-apertura';
    $('riassuntoLista').innerHTML = fatte.map(({ v, m }) => `<li class="riass ${v.urgente ? 'urgente' : ''}">${faccia(nome(m))}<div><b>${esc(nome(m))}</b><span class="riass-cosa">${esc(v.cosa)}</span>${v.fare ? `<span class="riass-fare">${icona('freccia')}${esc(v.fare)}</span>` : ''}</div><button class="chip neutro" data-apri-da-riassunto="${esc(m.id)}">Apri</button></li>`).join('') + sollecita;
    return;
  }
  $('riassuntoFrase').className = 'sec piccolo';
  const voci = daFareOggi();
  $('riassuntoFrase').textContent = voci.length ? (voci.length === 1 ? 'Oggi hai una cosa da fare' : `Oggi hai ${voci.length} cose da fare`) + (attese.length ? ` e ${attese.length === 1 ? 'una persona da sollecitare' : attese.length + ' persone da sollecitare'}` : '') : 'Niente da fare: nessuno ti chiede qualcosa';
  $('riassuntoLista').innerHTML = voci.map(({ m, r }) => `<li class="riass ${r.urgente ? 'urgente' : ''}">${faccia(nome(m))}<div><b>${esc(nome(m))}</b>${r.vogliono[0] && !automatica(m) ? `<span class="riass-vuole">«${esc(r.vogliono[0])}»</span>` : `<span class="riass-vuole">${esc(m.subject)}</span>`}<span class="riass-fare">${icona('freccia')}${esc(r.fare)}</span></div><button class="chip neutro" data-apri-da-riassunto="${esc(m.id)}">Apri</button></li>`).join('')
    + sollecita;
  // mentre Gemini legge, o se non ha potuto: si dice, invece di lasciare l'elenco semplice senza spiegazioni
  const stato = facendoPunto ? '<li class="riass-stato breve-ai">Sto leggendo le tue mail per fare il riassunto vero…</li>' : motivoAI ? `<li class="riass-stato breve-motivo">Riassunto semplice: ${esc(motivoAI)}</li>` : '';
  if (AI_GUARDIANO && stato) $('riassuntoLista').insertAdjacentHTML('afterbegin', stato);
}
async function apriRiassunto() {
  disegnaRiassunto();
  if (!$('finestraRiassunto').open) $('finestraRiassunto').showModal();
  salva('riassuntoVisto', new Date().toDateString());
  // una sola richiesta a Gemini per tutta la giornata, con le mail intere; se è già fatta per queste mail non si rifà
  if (AI_GUARDIANO) { const fa = faiPunto(); disegnaRiassunto(); await fa; if ($('finestraRiassunto').open) disegnaRiassunto(); }
}

// ---------- Riassunto e risposta più precisi con Gemini; se non risponde resta il riassunto semplice ----------
const riassuntiAI = new Map();
const aiInCorso = new Set();
const aiDi = (id) => riassuntiAI.get(id) || leggi('ai2', {})[id] || null;
// Gemini riassume subito le mail che contano, non solo quella che apri: così liste e riassunto di oggi sono intelligenti.
let riassumendo = false;
async function riassumiImportanti() {
  if (!AI_GUARDIANO || riassumendo) return;
  const g = leggi('giudizi', {}), per = attivo;
  const da = riassunto(messaggi, leggi('persone', []), new Date(), g).ordinati
    .filter((m) => !isNewsletter(m) && !aiDi(m.id) && g[m.id]?.voto !== 0 && Date.now() - m.date < 7 * 864e5).slice(0, 10); // le più importanti: le altre si riassumono quando le apri
  if (!da.length) return;
  riassumendo = true;
  // 2 alla volta: abbastanza veloce, senza superare il limite al minuto della quota gratuita
  const coda = [...da];
  const lavora = async () => {
    for (let m; (m = coda.shift());) {
      if (attivo !== per || Date.now() < pausaAI) return;
      const testo = await corpoMail(m).catch(() => m.snippet);
      await chiediAI(m, testo, false);
    }
  };
  try { await Promise.all([lavora(), lavora()]); } finally { riassumendo = false; }
  if (attivo === per && aperta === null) disegna();
}
async function chiediAI(m, testo, veloce = true) {
  if (!AI_GUARDIANO || aiDi(m.id) || aiInCorso.has(m.id) || isNewsletter(m)) return;
  const per = attivo;
  aiInCorso.add(m.id);
  try {
    const g = await aiPronta();
    if (!g) return;
    const r = await ai.riassumi(g.chiave, g.modello, m, testo, { io: mioNome() || per, tono: tonoDi(m), veloce });
    riassuntiAI.set(m.id, r);
    motivoAI = '';
    // salvati per account (si cancellano con Scollega): riaprendo la mail non si rifà la richiesta
    if (attivo === per) salva('ai2', Object.fromEntries(Object.entries({ ...leggi('ai2', {}), [m.id]: r }).slice(-80)));
  } catch (e) {
    // niente avvisi: si vede il riassunto semplice. Limite finito o chiave sbagliata: pausa, poi si riprova.
    localStorage.setItem('pilu:erroreAI', JSON.stringify({ quando: Date.now(), cosa: e instanceof TypeError ? 'rete' : e.message || e.name }));
    motivoAI = e.message === 'limite' ? 'l\'AI è occupata, riprovo tra poco' : e.message === 'chiave' ? 'l\'AI non riconosce il tuo accesso, riprovo tra poco' : e instanceof TypeError ? 'il servizio dei riassunti non risponde' : `errore (${e.message || e.name})`;
    if (e.message === 'limite') pausaAI = Date.now() + 2 * 6e4;
    else if (e.message === 'chiave') { pausaAI = Date.now() + 2 * 6e4; localStorage.removeItem('pilu:modelli'); }
  } finally {
    aiInCorso.delete(m.id);
    // sempre, anche se l'AI non è partita: così «Sto leggendo la mail…» non resta mai sullo schermo
    if (aperta === m.id && attivo === per) { disegnaInBreve(m, testo); disegnaRisposte(m); }
  }
}
// Gemini dà un voto alle mail nuove (una richiesta per tutte) e Pilù le riordina. Salvati per account.
let giudicando = false;
// Mail che non servono: Gemini le ha giudicate 0, oppure sono promozioni che non ha giudicato importanti. Mai stelle o persone importanti.
function inutili() {
  const g = leggi('giudizi', {}), imp = leggi('persone', []).map((x) => x.toLowerCase()).filter(Boolean);
  return messaggi.filter((m) => m.labels.includes('INBOX') && !m.labels.includes('STARRED')
    && !imp.some((p) => `${m.from} ${m.fromEmail}`.toLowerCase().includes(p))
    && (g[m.id] ? g[m.id].voto === 0 : isNewsletter(m)));
}
let facendoPunto = false;
async function faiPunto() {
  if (!AI_GUARDIANO || facendoPunto || Date.now() < pausaAI) return;
  const g0 = leggi('giudizi', {}), giorno = new Date().toDateString();
  const scelte = messaggi.filter((m) => Date.now() - m.date < 3 * 864e5 && g0[m.id]?.voto !== 0 && !(g0[m.id] ? false : isNewsletter(m))).sort((a, b) => (g0[b.id]?.voto ?? 1) - (g0[a.id]?.voto ?? 1) || b.date - a.date).slice(0, 12);
  const firma = giorno + '|g2|' + scelte.map((m) => m.id + (m.risposto ? 'r' : '')).join(',') + '|' + inutili().length;
  if (leggi('punto', {}).firma === firma) return;
  const per = attivo;
  facendoPunto = true;
  try {
    const g = await aiPronta();
    if (!g) return;
    // il testo intero, non solo le prime righe: è quello che rende il riassunto utile (4 alla volta per Gmail)
    for (let i = 0; i < scelte.length; i += 4) await Promise.all(scelte.slice(i, i + 4).map((m) => corpoMail(m).catch(() => null)));
    if (attivo !== per) return;
    const mail = scelte.map((m) => ({ ...m, voto: g0[m.id]?.voto, testo: corpi.get(m.id) || m.corpo || m.snippet,
      contesto: [m.risposto && 'hai già risposto', m.lastFromMe && "l'ultimo messaggio è tuo"].filter(Boolean).join(', ') }));
    const { testo, voci } = await ai.punto(g.chiave, g.modello, mail, { io: mioNome() || per });
    if (attivo !== per) return;
    salva('punto', { firma, testo, voci: voci.map(({ n, ...v }) => ({ id: scelte[n].id, ...v })) });
    motivoAI = '';
    if ($('oggi') && !$('oggi').hidden) disegna();
  } catch (e) {
    if (e.message === 'limite') pausaAI = Date.now() + 2 * 6e4;
    motivoAI = e.message === 'limite' ? 'l\'AI è occupata, riprovo tra poco' : e instanceof TypeError ? 'il servizio dei riassunti non risponde' : `errore (${e.message || e.name})`;
  } finally { facendoPunto = false; if ($('finestraRiassunto').open) disegnaRiassunto(); }
}
// Archivia in un colpo le mail che non servono; con Annulla tornano tutte.
function faiPulizia() {
  if (serveAccesso()) return;
  const via = inutili();
  if (!via.length) return;
  const ids = new Set(via.map((m) => m.id));
  via.forEach((m) => archiviateQui.set(m.id, { ...m, labels: m.labels.filter((x) => x !== 'INBOX'), per: attivo }));
  messaggi = messaggi.filter((m) => !ids.has(m.id));
  disegna();
  faiPunto(); // il punto non deve più parlare delle mail appena archiviate
  modificaTante(via, { removeLabelIds: ['INBOX'] }).then((fallite) => {
    if (!fallite.length) return;
    fallite.forEach((m) => archiviateQui.delete(m.id));
    // quelle non archiviate tornano visibili: l'app mostra sempre com'è davvero la posta
    messaggi.push(...fallite.filter((m) => !trova(m.id)));
    disegna();
    avviso(fallite.length === via.length ? `Archiviazione non riuscita su ${nomePosta()}: riprova tra poco` : `${fallite.length} mail non si sono archiviate su ${nomePosta()}: sono ancora qui, riprova`);
  });
  avviso((via.length === 1 ? 'Una mail archiviata' : `${via.length} mail archiviate`) + ': le ritrovi in Posta › Archiviate', { etichetta: 'Annulla', fn: () => {
    via.forEach((m) => archiviateQui.delete(m.id));
    messaggi.push(...via.filter((m) => !trova(m.id)));
    disegna();
    modificaTante(via, { addLabelIds: ['INBOX'] });
    faiPunto();
  } });
}
async function giudicaAI() {
  if (!AI_GUARDIANO || giudicando) return;
  const fatti = leggi('giudizi', {});
  const importanti = leggi('persone', []).map((x) => x.toLowerCase());
  // tutte le mail, anche le promozioni: Gemini decide anche cosa non conta. Con il contesto che Pilù già conosce.
  const da = messaggi.filter((m) => !(m.id in fatti)).slice(0, 30).map((m) => ({
    ...m, testo: [aiDi(m.id)?.riassunto, m.snippet].filter(Boolean).join(' '),
    contesto: [m.risposto && 'hai già risposto', m.lastFromMe && "l'ultimo messaggio della conversazione è tuo",
      importanti.some((p) => p && `${m.from} ${m.fromEmail}`.toLowerCase().includes(p)) && 'persona importante per te',
      m.labels.includes('STARRED') && 'con stella', isNewsletter(m) && 'newsletter o promozione'].filter(Boolean).join(', '),
  }));
  if (!da.length) return;
  const per = attivo;
  giudicando = true;
  try {
    const g = await aiPronta();
    if (!g) return;
    const voti = await ai.giudica(g.chiave, g.modello, da, { io: mioNome() || per });
    if (attivo !== per) return;
    const nuovi = { ...leggi('giudizi', {}) };
    da.forEach((m, i) => { nuovi[m.id] = voti[i] || null; }); // anche senza voto: così non la richiedo a ogni apertura
    salva('giudizi', Object.fromEntries(Object.entries(nuovi).slice(-300)));
    disegna();
  } catch (e) {
    if (e.message === 'limite') pausaAI = Date.now() + 10 * 6e4;
    else if (e.message === 'chiave') { pausaAI = Date.now() + 60 * 6e4; localStorage.removeItem('pilu:modelli'); }
  } finally { giudicando = false; }
}
// "In breve": quello che serve davvero della mail, con il bottone giusto accanto.
const dataLunga = (d, conOra) => d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }) + (conOra ? ' alle ' + d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : '');
const calStamp = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}00`;
const isoLocale = (d) => `${calStamp(d).replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/, '$1-$2-$3T$4:$5:$6')}`;
function disegnaInBreve(m, testo) {
  const box = $('inBreve');
  if (!box || aperta !== m.id) return;
  const e = estrai(`${m.subject}\n${testo}`);
  const righe = [];
  const riga = (ic, titolo, valore, azione = '') => righe.push(`<li>${icona(ic)}<span><small>${titolo}</small><b>${esc(valore)}</b></span>${azione}</li>`);
  // l'appuntamento capito da Gemini vale più di quello trovato con le regole
  const ap = aiDi(m.id)?.appuntamento, inizioAI = ap && new Date(ap.quando);
  const app = inizioAI && inizioAI > Date.now() - 36e5 ? { inizio: inizioAI, fine: new Date(inizioAI.getTime() + ap.minuti * 6e4), titolo: ap.titolo } : e.appuntamento;
  if (app) {
    const { inizio, fine } = app, titolo = app.titolo || m.subject || nome(m), dettagli = `Da ${nome(m)} (${m.fromEmail})\n\n${m.snippet}`;
    // Outlook ha il suo calendario: stesso sito delle mail (outlook.live.com o outlook.office.com)
    const sito = èMs() ? (/^https:\/\/outlook\.(live|office)\.com\//.test(m.link || '') ? new URL(m.link).origin : 'https://outlook.live.com') : '';
    const url = sito ? `${sito}/calendar/0/deeplink/compose?` + new URLSearchParams({ subject: titolo, startdt: isoLocale(inizio), enddt: isoLocale(fine), body: dettagli })
      : 'https://calendar.google.com/calendar/render?' + new URLSearchParams({ action: 'TEMPLATE', text: titolo, dates: `${calStamp(inizio)}/${calStamp(fine)}`, details: dettagli, authuser: attivo });
    riga('calendario', 'Appuntamento', dataLunga(inizio, true), `<a class="chip" href="${esc(url)}" target="_blank" rel="noopener">Metti in calendario</a>`);
  }
  if (e.scadenza && !isNewsletter(m)) riga('orologio', 'Scadenza', e.scadenza.getTime() === new Date().setHours(0, 0, 0, 0) ? 'Oggi' : dataLunga(e.scadenza), leggi('attivita', []).some((a) => a.id === m.id) ? '<span class="fatto-ok">Già in Da fare</span>' : `<button class="chip" data-attivita="${esc(m.id)}">Ricordamelo</button>`);
  e.importi.forEach((x) => riga('euro', 'Importo', x, `<button class="chip neutro" data-copia="${esc(x.replace(' €', ''))}">Copia</button>`));
  if (e.iban) riga('banca', 'IBAN', e.iban.replace(/(.{4})/g, '$1 ').trim(), `<button class="chip neutro" data-copia="${esc(e.iban)}">Copia</button>`);
  if (e.codice) riga('chiave', 'Codice', e.codice, `<button class="chip neutro" data-copia="${esc(e.codice)}">Copia</button>`);
  e.telefoni.forEach((x) => riga('telefono', 'Telefono', x, `<a class="chip" href="tel:${esc(x.replace(/[^\d+]/g, ''))}">Chiama</a>`));
  const via = typeof m.unsubscribe === 'string' && m.unsubscribe;
  if (via) riga('esci', 'Newsletter', 'Non vuoi più riceverla?', `<button class="chip neutro" data-disiscrivi="${esc(m.id)}">Disiscriviti</button>`);
  const a = aiDi(m.id), r = a || riassuntoMail(m, testo);
  box.innerHTML = `<section class="in-breve" aria-label="Riassunto al volo"><h3>${icona('lampo')}Riassunto al volo</h3>
    ${a?.riassunto ? `<p class="breve-riassunto">${esc(a.riassunto)}</p>` : ''}
    ${!a && aiInCorso.has(m.id) ? '<p class="breve-ai">Sto leggendo la mail…</p>' : ''}
    ${!a && !aiInCorso.has(m.id) && motivoAI && !isNewsletter(m) ? `<p class="breve-motivo">Riassunto semplice: ${esc(motivoAI)}</p>` : ''}
    ${r.vogliono.length ? `<p class="breve-etichetta">Cosa ti chiede</p>${r.vogliono.map((f) => `<p class="breve-frase">«${esc(f)}»</p>`).join('')}` : ''}
    <p class="breve-etichetta">Cosa devi fare</p><p class="breve-fare ${r.daFare ? '' : 'niente'}">${esc(r.fare)}</p>
    ${righe.length ? `<ul>${righe.join('')}</ul>` : ''}</section>`;
}
async function copia(testo) {
  try { await navigator.clipboard.writeText(testo); }
  catch { // browser vecchi o permesso negato: copia "all'antica"
    const t = Object.assign(document.createElement('textarea'), { value: testo, readOnly: true });
    t.style.cssText = 'position:fixed;opacity:0'; document.body.append(t); t.select();
    const ok = document.execCommand('copy'); t.remove();
    if (!ok) return avviso('Non riesco a copiare: tieni premuto sul testo per copiarlo');
  }
  avviso(`Copiato: ${testo}`);
}
function disiscrivi(id) {
  const m = trova(id), via = typeof m?.unsubscribe === 'string' && m.unsubscribe;
  if (!via) return;
  if (DEMO) return avviso('Prova: qui si aprirebbe la pagina per disiscriverti');
  window.open(via, '_blank', 'noopener');
  avviso('Ho aperto la pagina per disiscriverti. Vuoi anche archiviare questa mail?', { etichetta: 'Archivia', fn: () => archivia(id) });
}

let lettoreDa = null;
function chiudiLettore() {
  setTimeout(ricaricaSePuoi, 600);
  if (aperta === null) return;
  aperta = null;
  const l = $('lettore');
  l.classList.remove('aperto'); l.style.transform = '';
  $('velo').classList.remove('visibile');
  document.querySelectorAll('.mail.scelta').forEach((li) => li.classList.remove('scelta'));
  setTimeout(() => { if (aperta === null) { l.hidden = true; $('velo').hidden = true; } }, ridotto() ? 0 : 480);
  lettoreDa?.focus?.({ preventScroll: true });
  sincronizzaIndietro();
}
$('velo').onclick = chiudiLettore;
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('finestraBozza').open) chiudiLettore(); });

// Azioni che cambiano Gmail: con l'accesso scaduto chiedo di ricollegarsi invece di fallire.
function serveAccesso() {
  if (DEMO || tokenAttivo()) return false;
  avviso(`Per farlo ricollega ${nomeServizio()}`, { etichetta: 'Ricollega', fn: () => chiediAccesso(attivo) });
  return true;
}
function archivia(id) {
  if (serveAccesso()) return;
  const m = trova(id);
  if (!m) return;
  chiudiLettore();
  archiviateQui.set(id, { ...m, labels: m.labels.filter((x) => x !== 'INBOX'), per: attivo });
  const via = (l) => l.filter((x) => x.id !== id);
  const inPosta = messaggi.some((x) => x.id === id), cercata = ricerca?.risultati.some((x) => x.id === id) ? ricerca : null;
  const rimetti = () => {
    archiviateQui.delete(id);
    if (inPosta && !trova(id)) messaggi.push(m);
    if (cercata && cercata === ricerca && !ricerca.risultati.some((x) => x.id === id)) ricerca.risultati.push(m);
    disegna();
  };
  messaggi = via(messaggi);
  if (ricerca) ricerca.risultati = via(ricerca.risultati);
  disegna();
  modifica(id, { removeLabelIds: ['INBOX'] }).catch(() => { rimetti(); avviso(`Archiviazione non riuscita su ${nomePosta()}: la mail è tornata al suo posto`); });
  avviso('Mail archiviata: la ritrovi in Posta › Archiviate', { etichetta: 'Annulla', fn: () => {
    rimetti();
    modifica(id, { addLabelIds: ['INBOX'] }).catch(() => {});
  } });
}

// Come nelle app di posta: una mail della lista trascinata a sinistra si archivia (con Annulla).
(() => {
  let el = null, x0 = 0, y0 = 0, dx = 0, oriz = null, appenaTrascinata = false;
  addEventListener('pointerdown', (e) => {
    const m = e.target.closest('.mail[data-apri]');
    if (!m || e.button !== 0 || !trova(m.dataset.apri)?.labels.includes('INBOX')) return;
    el = m; x0 = e.clientX; y0 = e.clientY; dx = 0; oriz = null;
  });
  addEventListener('pointermove', (e) => {
    if (!el) return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (oriz === null && Math.hypot(mx, my) > 8) oriz = Math.abs(mx) > Math.abs(my) * 1.3 && mx < 0;
    if (!oriz) return;
    dx = Math.min(0, mx);
    el.classList.add('scorre');
    el.style.transform = `translateX(${dx}px)`;
    el.style.setProperty('--forza', Math.min(1, -dx / 110));
  });
  const fine = () => {
    if (!el) return;
    const m = el; el = null;
    if (!oriz) return;
    appenaTrascinata = true; setTimeout(() => (appenaTrascinata = false), 50);
    m.classList.remove('scorre');
    if (dx < -110 && !serveAccesso()) {
      m.style.transform = 'translateX(-110%)'; m.style.opacity = '0';
      setTimeout(() => archivia(m.dataset.apri), 200);
    } else { m.style.transform = ''; m.style.removeProperty('--forza'); }
  };
  addEventListener('pointerup', fine);
  addEventListener('pointercancel', fine);
  // un trascinamento non deve anche aprire la mail
  addEventListener('click', (e) => { if (appenaTrascinata && e.target.closest('.mail')) { e.stopPropagation(); e.preventDefault(); } }, true);
})();

// Sul telefono il foglio si chiude trascinandolo in giù.
(() => {
  const l = $('lettore');
  let y0 = null, dy = 0;
  l.addEventListener('pointerdown', (e) => {
    if (largo() || !e.target.closest('.maniglia, .lettore-barra') || e.target.closest('a, button')) return;
    y0 = e.clientY; dy = 0; l.classList.add('trascina'); l.setPointerCapture(e.pointerId);
  });
  l.addEventListener('pointermove', (e) => {
    if (y0 === null) return;
    dy = Math.max(0, e.clientY - y0);
    l.style.transform = matchMedia('(min-width: 640px)').matches ? `translate(-50%, ${dy}px)` : `translateY(${dy}px)`;
  });
  const fine = () => {
    if (y0 === null) return;
    y0 = null; l.classList.remove('trascina');
    if (dy > 120) chiudiLettore(); else l.style.transform = '';
  };
  l.addEventListener('pointerup', fine);
  l.addEventListener('pointercancel', fine);
})();

// ---------- Cose da fare ----------
function quandoTesto(ts) {
  const g = (d) => new Date(new Date(d).toDateString()).getTime();
  const diff = Math.round((g(ts) - g(Date.now())) / 864e5);
  if (diff < 0) return ['passata', 'Scaduta il ' + new Date(ts).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })];
  if (diff === 0) return ['oggi', 'Entro oggi'];
  if (diff === 1) return ['', 'Entro domani'];
  return ['', 'Entro ' + new Date(ts).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'short' })];
}

function disegnaAttivita() {
  const elenco = leggi('attivita', []).sort((a, b) => a.fatto - b.fatto || (a.scadenza ?? Infinity) - (b.scadenza ?? Infinity));
  const aperte = elenco.filter((a) => !a.fatto).length;
  const gia = new Set(elenco.map((a) => a.id));
  const tolte = new Set(leggi('proposteTolte', []));
  const nuove = messaggi.map((m) => attivita(m)).filter((a) => a && !gia.has(a.id) && !tolte.has(a.id));
  const frase = !elenco.length ? (nuove.length ? `Ho trovato ${nuove.length === 1 ? 'una cosa' : nuove.length + ' cose'} da fare nelle tue mail. Le aggiungo?` : 'Qui finiscono le cose da fare che trovo nelle mail')
    : aperte ? `Ti ${aperte === 1 ? 'manca una cosa' : 'mancano ' + aperte + ' cose'}. Una alla volta` : 'Hai finito tutto. Ottimo lavoro';
  $('dafare').innerHTML = `
    ${piccio(elenco.length && !aperte ? 'balla' : 'pensa', frase)}
    <header class="testata"><h1>Da fare</h1><p class="sec">Le cose che le mail ti chiedono di fare. Quando hai finito, tocca il cerchio</p></header>
    ${nuove.length ? `<h2 class="sezione">Pilù le ha trovate nelle mail <span class="quanti">${nuove.length}</span></h2>
      <div class="lista">${nuove.map((a, i) => `<div class="proposta" style="--i:${i}"><span>${esc(a.testo)}</span><div class="proposta-azioni"><button class="chip" data-attivita="${esc(a.id)}">${icona('piu')}Aggiungi alla lista</button><button class="link" data-togli-proposta="${esc(a.id)}">Già fatto</button></div></div>`).join('')}</div>` : ''}
    <h2 class="sezione">Le tue cose da fare ${aperte ? `<span class="quanti">${aperte} da finire</span>` : ''}</h2>
    ${elenco.length ? `<div class="lista">${elenco.map((a, i) => {
      const [cl, q] = a.scadenza ? quandoTesto(a.scadenza) : ['', ''];
      return `<div class="compito ${a.fatto ? 'fatto' : ''}" style="--i:${i}" data-compito="${esc(a.id)}">
        <label><input type="checkbox" data-fatto="${esc(a.id)}" ${a.fatto ? 'checked' : ''} aria-label="Segna come fatta"><span class="testo-compito">${esc(a.scadenza ? a.testo.replace(/ entro [^)]+$/, '') : a.testo)}${q && !a.fatto ? `<br><span class="quando ${cl}">${q}</span>` : ''}</span></label>
        <button class="icona-btn" data-elimina="${esc(a.id)}" aria-label="Elimina">${icona('cestino')}</button></div>`;
    }).join('')}</div>` : vuoto('Ancora niente da fare', 'Apri una mail e premi "Aggiungi alle cose da fare"')}`;
}

function aggiungiAttivita(id, bottone) {
  const m = trova(id);
  const elenco = leggi('attivita', []);
  if (!m) return;
  if (elenco.some((a) => a.id === id)) return avviso('È già tra le cose da fare');
  const a = attivita(m) || { id, testo: m.risposto ? `${m.subject || 'Mail'} (${nome(m)})` : `Rispondere a ${nome(m)}: ${m.subject}`, scadenza: null };
  elenco.push({ ...a, fatto: false, creata: Date.now() });
  salva('attivita', elenco);
  if (bottone) { const b = bottone.getBoundingClientRect(); cuori(b.left + b.width / 2, b.top); }
  disegnaAttivita(); conteggi();
  avviso('Aggiunta alle cose da fare');
}

function spuntaAttivita(input) {
  const elenco = leggi('attivita', []);
  const a = elenco.find((x) => x.id === input.dataset.fatto);
  if (!a) return;
  a.fatto = input.checked; salva('attivita', elenco);
  input.closest('.compito').classList.toggle('fatto', a.fatto);
  if (a.fatto) {
    const b = input.getBoundingClientRect(); coriandoli(b.left + b.width / 2, b.top);
    avviso(elenco.every((x) => x.fatto) ? 'Hai finito tutto. Ottimo lavoro' : 'Fatto, una in meno');
  }
  conteggi();
  setTimeout(() => transizione(disegnaAttivita), 700);
}

function eliminaAttivita(id, bottone) {
  const riga = bottone.closest('.compito');
  const elenco = leggi('attivita', []), tolta = elenco.find((a) => a.id === id);
  const togli = () => {
    salva('attivita', leggi('attivita', []).filter((a) => a.id !== id)); disegnaAttivita(); conteggi();
    if (tolta) avviso('Cosa da fare eliminata', { etichetta: 'Annulla', fn: () => { salva('attivita', [...leggi('attivita', []), tolta]); disegnaAttivita(); conteggi(); } });
  };
  if (ridotto()) return togli();
  riga.animate([{ opacity: 1, transform: 'none', height: riga.offsetHeight + 'px' }, { opacity: 0, transform: 'translateX(40px)', height: '0px', paddingTop: 0, paddingBottom: 0 }], { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }).onfinish = togli;
}

// ---------- Aspetti tu una risposta: mail tue con una domanda, senza risposta da 2-14 giorni ----------
async function cercaAttese() {
  const per = attivo;
  if (!per || (!DEMO && !tokenAttivo())) return;
  try {
    const io = per.toLowerCase(), ignorate = new Set(leggi('atteseIgnorate', []));
    let trovate;
    if (DEMO) trovate = demoAttese();
    else {
      const inviate = await leggiMail('in:sent newer_than:14d older_than:2d -in:chats', 25);
      const ultime = {};
      inviate.forEach((m) => { if (!ultime[m.threadId] || m.date > ultime[m.threadId].date) ultime[m.threadId] = m; });
      const candidate = Object.values(ultime).filter((m) => {
        const a = (m.to.match(/<([^>]+)>/)?.[1] || m.to.split(',')[0]).trim().toLowerCase();
        return a && a !== io && !/no-?reply|notific/.test(a) && !ignorate.has(m.threadId) && aspettaRisposta({ ...m, lastFromMe: false, fromEmail: a });
      }).slice(0, 8);
      trovate = [];
      for (const m of candidate) {
        const [filo] = await Promise.all([
          èMs(per) ? gmail(`/messages?$filter=${encodeURIComponent(`conversationId eq '${m.threadId}'`)}&$select=from,receivedDateTime&$top=50`, { chi: per })
            .then((r) => ({ messages: (r.value || []).map((x) => ({ internalDate: Date.parse(x.receivedDateTime), labelIds: x.from?.emailAddress?.address?.toLowerCase() === io ? ['SENT'] : [] })) }))
            : gmail(`/threads/${m.threadId}?format=minimal`, { chi: per }),
          new Promise((ok) => setTimeout(ok, 120)),
        ]);
        if (!filo.messages?.length) continue;
        const ultimo = filo.messages.reduce((x, y) => (Number(y.internalDate) > Number(x.internalDate) ? y : x));
        if (ultimo.labelIds?.includes('SENT')) trovate.push(m);
      }
    }
    if (attivo !== per) return;
    attese = trovate.filter((m) => !ignorate.has(m.threadId)).map((m) => {
      const dest = m.to.split(',')[0].trim();
      return { ...m, from: dest, fromEmail: (dest.match(/<([^>]+)>/)?.[1] || dest).toLowerCase(), replyTo: dest, to: per, lastFromMe: true };
    }).sort((a, b) => a.date - b.date);
    disegna();
  } catch { /* se non riesce, la sezione semplicemente non compare */ }
}
// ---------- Come rispondi: quante risposte dai e quanto ci metti, con il confronto con la settimana scorsa ----------
const durata = (ms) => (ms < 36e5 ? `${Math.max(1, Math.round(ms / 6e4))} min` : ms < 864e5 ? `${Math.round(ms / 36e5)} ${Math.round(ms / 36e5) === 1 ? 'ora' : 'ore'}` : `${Math.round(ms / 864e5)} ${Math.round(ms / 864e5) === 1 ? 'giorno' : 'giorni'}`);
function sezioneEfficienza() {
  const e = efficienza(messaggi);
  if (!e.chiedevano) return '';
  const storico = leggi('storicoEff', {}), oggiK = new Date().toISOString().slice(0, 10);
  if (storico[oggiK]?.voto !== e.voto) {
    storico[oggiK] = { voto: e.voto, perc: e.perc, tempo: e.tempoMedio };
    salva('storicoEff', Object.fromEntries(Object.entries(storico).sort().slice(-40)));
  }
  const prima = storico[new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)];
  const giudizio = e.inAttesa ? `${e.inAttesa === 1 ? 'Ti manca una risposta' : `Ti mancano ${e.inAttesa} risposte`}: rispondi e il voto sale${e.tempoMedio !== null && e.tempoMedio < 6 * 36e5 ? '. Quando rispondi sei veloce' : ''}` : e.tempoMedio === null ? 'Rispondi e ti dico quanto sei veloce' : e.tempoMedio < 36e5 ? 'Velocissimo: rispondi in meno di un\'ora' : e.tempoMedio < 6 * 36e5 ? 'Molto rapido: rispondi in poche ore' : e.tempoMedio < 864e5 ? 'Bene: rispondi in giornata' : 'Si può migliorare: prova a rispondere in giornata';
  const confronto = prima?.voto !== undefined && prima.voto !== e.voto ? `<span class="eff-trend ${e.voto > prima.voto ? 'su' : 'giu'}">${e.voto > prima.voto ? '+' : ''}${e.voto - prima.voto} punti rispetto a una settimana fa</span>` : '';
  const C = 2 * Math.PI * 34;
  return `<section class="efficienza" id="sez-efficienza"><h2 class="sezione">Quanto sei bravo a rispondere <span class="quanti">ultimi 7 giorni</span></h2>
    <div class="eff-card">
      <div class="eff-anello livello-${e.voto >= 75 ? 'alto' : e.voto >= 50 ? 'medio' : 'basso'}" style="--fine:${C * (1 - e.voto / 100)};--tot:${C}" role="img" aria-label="Voto ${e.voto} su 100">
        <svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="34" class="eff-fondo"/><circle cx="40" cy="40" r="34" class="eff-valore"/></svg>
        <b><span data-eff="${e.voto}">0</span><small>su 100</small></b>
      </div>
      <div class="eff-testo">
        <p class="eff-voto">Il tuo voto</p>
        <p class="eff-titolo">${esc(e.livello)}</p>
        <p class="sec piccolo">${esc(giudizio)}</p>${confronto}
      </div>
    </div>
    <div class="eff-righe">
      <div class="eff-riga"><span>Mail a cui hai risposto</span><b>${e.risposte} su ${e.chiedevano}</b><i class="eff-barra"><i style="--w:${e.perc}%"></i></i></div>
      <div class="eff-riga"><span>Tempo medio di risposta</span><b>${e.tempoMedio === null ? '—' : durata(e.tempoMedio)}</b></div>
      <div class="eff-riga"><span>Risposte entro un giorno</span><b>${e.entroGiorno} su ${e.risposte}</b><i class="eff-barra"><i style="--w:${e.risposte ? Math.round((e.entroGiorno / e.risposte) * 100) : 0}%"></i></i></div>
      <div class="eff-riga"><span>Ancora da rispondere</span><b>${e.inAttesa}</b></div>
    </div></section>`;
}
// L'anello e la barra si riempiono quando la sezione entra nello schermo.
const osservaEff = new IntersectionObserver((voci) => voci.forEach((v) => {
  if (!v.isIntersecting) return;
  const el = v.target; osservaEff.unobserve(el);
  el.classList.add('vista');
  const voto = Number(el.querySelector('[data-eff]')?.dataset.eff || 0);
  if (voto >= 90 && !ridotto() && leggi('festaVoto', '') !== new Date().toDateString()) {
    salva('festaVoto', new Date().toDateString());
    setTimeout(() => { const b = el.querySelector('.eff-anello').getBoundingClientRect(); coriandoli(b.left + b.width / 2, b.top + b.height / 2); }, 1100);
  }
  const n = el.querySelector('[data-eff]'), fine = Number(n?.dataset.eff || 0), t0 = performance.now();
  if (!n || ridotto()) { if (n) n.textContent = fine; return; }
  const passo = (t) => { const k = Math.min(1, (t - t0) / 1100); n.textContent = Math.round(fine * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(passo); };
  requestAnimationFrame(passo);
}), { threshold: 0.4 });

function sezioneAttese() {
  if (!attese.length) return '';
  return `<section id="sez-attese"><h2 class="sezione">Aspetti tu una risposta <span class="quanti">${attese.length}</span></h2>
    <div class="lista">${attese.slice(0, 5).map((m, i) => `<div class="attesa" style="--i:${i}">${faccia(nome(m))}<div class="attesa-testo"><b>${esc(nome(m))}</b><span class="mail-oggetto">${esc(m.subject || '(senza oggetto)')}</span><span class="sec piccolo">Gli hai scritto ${giorniDa(m) === 1 ? 'ieri' : giorniDa(m) + ' giorni fa'} e non ha ancora risposto</span></div>
      <div class="attesa-azioni"><button class="chip" data-sollecita="${esc(m.id)}">${icona('invia')}Sollecita</button><button class="link" data-non-aspetto="${esc(m.threadId)}">Non serve</button></div></div>`).join('')}</div></section>`;
}
function demoAttese() {
  const g = (n) => Date.now() - n * 864e5;
  return [{ id: attivo + 'att1', threadId: 'att1', from: attivo, fromEmail: attivo, replyTo: attivo, to: 'Studio Rinaldi <info@studiorinaldi-esempio.it>', cc: '', subject: 'Preventivo ristrutturazione bagno', snippet: 'Buongiorno, mi potete mandare il preventivo per il bagno? Grazie', labels: ['SENT'], date: g(4), messageId: '', lastFromMe: true }];
}

// ---------- Mail finite nello spam o fuori da Posta in arrivo, ma che servono ----------
const nelloSpam = () => (èMs() ? 'nella Posta indesiderata' : 'nello spam'); // Outlook la chiama così
async function cercaFuoriPosto() {
  const per = attivo;
  if (!per || (!DEMO && !tokenAttivo())) return;
  try {
    let candidate, inviate = [];
    if (DEMO) candidate = demoFuori();
    else {
      const spam = (await leggiMail('in:spam newer_than:14d', 15)).map((m) => ({ ...m, dove: 'spam' }));
      const altrove = (await leggiMail('-in:inbox -in:spam -in:trash -in:sent -in:drafts -in:chats is:unread newer_than:14d', 15)).map((m) => ({ ...m, dove: 'altrove' }));
      candidate = [...spam, ...altrove];
      // a chi scrivi tu: serve a riconoscere le persone vere, si chiede solo se c'è qualcosa da controllare
      if (candidate.length) inviate = await leggiMail('in:sent newer_than:90d', 25);
    }
    if (attivo !== per) return;
    const indirizzi = (t) => (t.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []).map((x) => x.toLowerCase());
    const noti = [...new Set([
      ...messaggi.filter((m) => !isNewsletter(m)).map((m) => m.fromEmail),
      ...inviate.flatMap((m) => indirizzi(`${m.to} ${m.cc}`)),
    ])].filter((x) => x !== attivo.toLowerCase());
    const ignorate = new Set(leggi('fuoriIgnorate', []));
    fuoriPosto = candidate
      .filter((m) => !ignorate.has(m.id))
      .map((m) => ({ ...m, conto: per, perche: serveFuoriPosto(m, { noti, importanti: leggi('persone', []) }) }))
      .filter((m) => m.perche)
      .sort((a, b) => b.date - a.date);
    disegna();
    const avvisate = new Set(leggi('fuoriAvvisate', []));
    const nuove = fuoriPosto.filter((m) => !avvisate.has(m.id));
    if (!nuove.length) return;
    salva('fuoriAvvisate', [...avvisate, ...nuove.map((m) => m.id)].slice(-200));
    const m = nuove[0];
    const testo = nuove.length > 1 ? `${nuove.length} mail che ti servono sono finite fuori posto: guarda in Oggi`
      : m.dove === 'spam' ? `La mail di ${nome(m)} è finita ${nelloSpam()}: ti serve` : `La mail di ${nome(m)} non è arrivata in Posta in arrivo: ti serve`;
    notifica(testo, `"${m.subject}" ${m.perche}.`, 'fuori-' + m.id);
  } catch { /* si riprova al prossimo aggiornamento */ }
}

function sezioneFuoriPosto() {
  if (!fuoriPosto.length) return '';
  return `<section class="fuori" aria-label="Mail finite fuori posto">${fuoriPosto.map((m) => `
    <div class="fuori-mail">
      <p class="fuori-titolo">${icona('avviso')}${m.dove === 'spam' ? `Questa mail è finita ${nelloSpam()}: ti serve` : 'Questa mail non è arrivata in Posta in arrivo: ti serve'}</p>
      ${lista([m], '')}
      <p class="fuori-perche">Perché ti serve: ${esc(m.perche)}</p>
      <div class="fuori-azioni"><button class="primario" data-rimetti="${esc(m.id)}">Rimettila in Posta</button><button class="link" data-ignora-fuori="${esc(m.id)}">Non mi serve</button></div>
    </div>`).join('')}</section>`;
}

function rimettiInPosta(id) {
  if (serveAccesso()) return;
  const m = fuoriPosto.find((x) => x.id === id);
  if (!m) return;
  chiudiLettore();
  fuoriPosto = fuoriPosto.filter((x) => x.id !== id);
  const { dove, perche, conto, ...mail } = m;
  mail.labels = [...new Set([...mail.labels.filter((x) => x !== 'SPAM'), 'INBOX'])];
  messaggi.push(mail);
  disegna();
  avviso(dove === 'spam' ? `Rimessa in Posta in arrivo: ${nomePosta()} imparerà che non è ${èMs() ? 'indesiderata' : 'spam'}` : 'Rimessa in Posta in arrivo');
  modifica(id, { addLabelIds: ['INBOX'], removeLabelIds: dove === 'spam' ? ['SPAM'] : [] }).catch(() => {
    messaggi = messaggi.filter((x) => x.id !== id);
    fuoriPosto.push(m);
    disegna();
    avviso(`Non sono riuscito a spostarla su ${nomePosta()}: riprova`);
  });
}
// Archiviate: le mail tolte da Posta in arrivo negli ultimi 30 giorni (Gmail: senza l'etichetta Posta in arrivo; Outlook: cartella Archivio).
async function apriArchiviate(b) {
  const per = attivo;
  b.disabled = true; b.lastChild.textContent = 'Cerco…';
  let dalServer = [];
  if (!DEMO && tokenAttivo() && navigator.onLine) {
    try { dalServer = await leggiMail(èMs() ? 'in:archive newer_than:30d' : '-in:inbox -in:spam -in:trash -in:sent -in:drafts -in:chats newer_than:30d', 30); }
    catch { avviso(`Non riesco a leggere le archiviate da ${nomePosta()}: ti mostro quelle archiviate da qui`); }
  }
  if (attivo !== per) return;
  const tutte = new Map([...archiviateQui.values()].filter((m) => m.per === per).map((m) => [m.id, m]));
  dalServer.filter((m) => !m.labels.includes('INBOX')).forEach((m) => tutte.set(m.id, m));
  ricerca = { q: '', archivio: true, risultati: [...tutte.values()].sort((a, c) => c.date - a.date) };
  transizione(() => disegnaPosta());
}
function rimettiDaArchivio(id) {
  if (serveAccesso()) return;
  const m = trova(id);
  if (!m) return;
  chiudiLettore();
  archiviateQui.delete(id);
  const mail = { ...m, labels: [...new Set([...m.labels, 'INBOX'])] };
  delete mail.per;
  if (ricerca?.archivio) ricerca.risultati = ricerca.risultati.filter((x) => x.id !== id);
  if (!messaggi.some((x) => x.id === id)) messaggi.push(mail);
  disegna();
  avviso('Rimessa in Posta in arrivo');
  modifica(id, { addLabelIds: ['INBOX'] }).catch(() => {
    messaggi = messaggi.filter((x) => x.id !== id);
    archiviateQui.set(id, { ...m, per: attivo });
    if (ricerca?.archivio) ricerca.risultati.unshift(m);
    disegna();
    avviso(`Non sono riuscito a rimetterla su ${nomePosta()}: riprova`);
  });
}
function ignoraFuoriPosto(id) {
  fuoriPosto = fuoriPosto.filter((x) => x.id !== id);
  salva('fuoriIgnorate', [...leggi('fuoriIgnorate', []), id].slice(-200));
  disegna();
  avviso('Va bene, la lascio dov\'è');
}

// ---------- Firma ricca: quella di Gmail e un'immagine (logo) ----------
// La firma di Gmail vale solo finché il testo della firma è lo stesso: se lo cambi, torna semplice.
const firmaGmailValida = () => { const g = leggi('firmaGmail', null); return g && g.testo === leggi('firma', '').trim() ? pulisciHtml(g.html) : ''; };
function pulisciHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, iframe, object, embed, form, input, button, link, meta, base').forEach((n) => n.remove());
  doc.querySelectorAll('*').forEach((n) => [...n.attributes].forEach((a) => {
    if (/^on/i.test(a.name) || (/^(href|src|xlink:href)$/i.test(a.name) && !/^\s*(https?:|mailto:|tel:|cid:)/i.test(a.value))) n.removeAttribute(a.name);
  }));
  return doc.body.innerHTML.trim();
}
function testoDaHtml(html) {
  const doc = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p|li|tr|h\d)>/gi, '$&\n'), 'text/html');
  return doc.body.textContent.replace(/\u00a0/g, ' ').split('\n').map((r) => r.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
function anteprimaFirma() {
  const html = firmaGmailValida(), img = leggi('firmaImg', null), testo = leggi('firma', '').trim();
  if (!html && !img) return '';
  return `<div class="firma-anteprima"><span class="nota">Così la vede chi riceve la risposta</span>
    <div class="firma-vista">${html || esc(testo || mioNome()).replace(/\n/g, '<br>')}${img ? `<img src="data:${esc(img.tipo)};base64,${img.dati}" alt="Immagine della firma">` : ''}</div>
    <div class="firma-togli">${html ? '<button type="button" class="link" data-togli-firma-gmail="1">Togli la firma di Gmail</button>' : ''}${img ? '<button type="button" class="link" data-togli-firma-img="1">Togli immagine</button>' : ''}</div></div>`;
}
async function prendiFirmaGmail() {
  let html = '';
  if (DEMO) html = '<div><b>Marco Rossi</b><br>Ufficio acquisti · Rossi Impianti Srl<br><span style="color:#777">Tel. 02 1234 5678</span></div>';
  else {
    try {
      const { sendAs = [] } = await gmail('/settings/sendAs');
      const mio = sendAs.find((s) => s.sendAsEmail?.toLowerCase() === attivo.toLowerCase()) || sendAs.find((s) => s.isDefault) || sendAs[0];
      html = mio?.signature || '';
    } catch { return avviso('Non riesco a leggere la firma da Gmail: riprova'); }
  }
  html = pulisciHtml(html);
  const testo = testoDaHtml(html);
  if (!testo && !/<img/i.test(html)) return avviso('In Gmail non hai ancora una firma');
  salva('firma', testo); salva('firmaGmail', { html, testo });
  disegnaImpostazioni();
  avviso('Firma presa da Gmail');
}
// L'immagine si rimpicciolisce (max 480x192) così la mail resta leggera.
async function caricaImmagineFirma(file) {
  if (!file || !file.type.startsWith('image/')) return avviso('Scegli un\'immagine (PNG o JPG)');
  if (file.size > 8e6) return avviso('Immagine troppo grande: scegline una sotto gli 8 MB');
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 480 / bmp.width, 192 / bmp.height);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const tipo = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png'; // PNG tiene la trasparenza dei loghi
    const dati = c.toDataURL(tipo, 0.9).split(',')[1];
    salva('firmaImg', { tipo, dati });
    disegnaImpostazioni();
    avviso('Immagine aggiunta alla firma');
  } catch { avviso('Non riesco a leggere questa immagine'); }
}
document.addEventListener('change', (e) => { if (e.target.id === 'firmaFile') caricaImmagineFirma(e.target.files[0]); });

// ---------- Impostazioni: account, firma, persone importanti, privacy ----------
function disegnaImpostazioni() {
  const p = leggi('persone', []);
  $('impostazioni').innerHTML = `
    ${piccio('cuore', 'Qui decidi tu: i tuoi account, la tua firma e chi va sempre in cima')}
    <header class="testata"><h1>Impostazioni</h1><p class="sec">Valgono solo per te, su questo dispositivo</p></header>

    <h2 class="sezione">I tuoi account</h2>
    <div class="lista">${elencoConti().map((e, i) => `<div class="persona" style="--i:${i}">${faccia(e)}<span>${esc(e)}${e === attivo ? ' <em class="in-uso">in uso</em>' : ''}</span><button class="link" data-scollega="${esc(e)}">Scollega</button></div>`).join('')}
      <div class="persona"><button class="secondario" data-aggiungi="1">${icona('piu')}Aggiungi un altro account</button></div></div>

    <h2 class="sezione">Aiuto</h2>
    <div class="lista"><div class="persona"><span>Come si usa Pilù, in poche righe</span><button class="secondario" data-guida="1">Apri la guida</button></div></div>

    <h2 class="sezione">Permessi</h2>
    <div class="lista"><div class="persona"><span>${riassuntoPermessi()}</span><button class="secondario" data-permessi="1">Controlla</button></div></div>
    <h2 class="sezione">Notifiche delle mail nuove</h2>
    <div class="toni" role="radiogroup" aria-label="Notifiche delle mail nuove">${[['importanti', 'Solo importanti'], ['tutte', 'Tutte'], ['nessuna', 'Nessuna']].map(([k, t]) => `<button role="radio" aria-checked="${leggi('notificheMail', 'importanti') === k}" data-notif="${k}">${t}</button>`).join('')}</div>
    <p class="nota tono-nota">Le importanti restano sullo schermo e vibrano. Arrivano mentre Pilù è aperta o in secondo piano.</p>

    <h2 class="sezione">Risposta automatica</h2>
    <label class="interruttore">
      <input type="checkbox" id="autoRisposta" ${leggi('auto', false) ? 'checked' : ''}><span class="levetta" aria-hidden="true"></span>
      <span><b>Prepara le risposte in bozza</b><span class="sec piccolo">Quando arriva una mail che aspetta una risposta, scrivo la bozza in ${nomePosta()} con il tono giusto e ti avviso con una notifica. Non invio mai niente da solo: controlli e invii tu.</span></span>
    </label>
    <p class="nota" style="margin-top:8px">Funziona mentre Pilù è aperta, anche in secondo piano. L'accesso a ${nomeServizio()} si rinnova da solo${èMs() || localStorage.getItem(chiave('rinnovo')) ? '' : ' al primo tocco nell\'app'}.</p>

    <h2 class="sezione">La tua firma <span class="quanti">per ${esc(attivo)}</span></h2>
    <form id="formFirma" class="riga-form colonna">
      <textarea id="firma" rows="3" aria-label="Firma" placeholder="${esc(mioNome())}">${esc(leggi('firma', ''))}</textarea>
      <div class="firma-scelte">
        ${èMs() ? '' : `<button type="button" class="secondario" data-firma-gmail="1">${icona('posta')}Usa la firma di Gmail</button>`}
        <label class="secondario">${icona('immagine')}${leggi('firmaImg', null) ? 'Cambia immagine' : 'Aggiungi immagine o logo'}<input id="firmaFile" type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden></label>
      </div>
      ${anteprimaFirma()}
      <div class="riga-form-fine"><span class="nota">La metto in fondo alle risposte. Esempio: Andrea Rossi, Ufficio acquisti</span><button class="primario">Salva</button></div>
    </form>

    <h2 class="sezione">Persone importanti</h2>
    <p class="sec piccolo" style="margin:-4px 0 12px">Le loro mail vanno sempre in cima. Scrivi un indirizzo, un cognome o un dominio (azienda.it)</p>
    <form id="formPersona" class="riga-form">
      <input id="nuovaPersona" aria-label="Persona importante" placeholder="Es. capo@azienda.it" autocomplete="off" enterkeyhint="done">
      <button class="primario">Aggiungi</button>
    </form>
    ${p.length ? `<div class="lista">${p.map((x, i) => `<div class="persona" style="--i:${i}">${faccia(x)}<span>${esc(x)}</span><button class="icona-btn" data-togli="${i}" aria-label="Togli ${esc(x)}">${icona('cestino')}</button></div>`).join('')}</div>`
      : vuoto('Nessuna persona ancora', 'Per esempio il tuo capo, un cliente importante, la scuola', 'persone')}

    <h2 class="sezione">Privacy</h2>
    ${vuoto('La tua posta è solo tua', 'Le mail passano tra questo dispositivo e Google o Microsoft. Per i riassunti una parte del testo va a un servizio di intelligenza artificiale, attraverso un piccolo servizio di Pilù che non salva niente. Chi usa Pilù sul suo telefono vede solo i suoi account, mai i tuoi. Se scolleghi un account, cancello da qui anche i suoi dati.', 'lucchetto')}
    <p style="margin-top:12px"><a class="link" href="privacy.html" style="padding-left:0">Leggi l'informativa privacy completa</a></p>`;
}

document.addEventListener('submit', (e) => {
  const id = e.target.id;
  if (!['formPersona', 'formFirma', 'formCerca'].includes(id)) return;
  e.preventDefault();
  if (id === 'formCerca') return cerca($('testoCerca').value);
  if (id === 'formFirma') { salva('firma', $('firma').value.trim()); return avviso('Firma salvata'); }
  const v = $('nuovaPersona').value.trim();
  if (!v) return $('nuovaPersona').focus();
  salva('persone', [...new Set([...leggi('persone', []), v])]);
  transizione(disegna);
  avviso(`${v} aggiunto alle persone importanti`);
  requestAnimationFrame(() => $('nuovaPersona')?.focus());
});

// ---------- Risposta automatica: bozza pronta + notifica. Non invia mai da sola. ----------
// shortcut: senza server funziona solo con l'app aperta (anche in secondo piano); per farlo ad app chiusa servirebbe un server con notifiche push.
let timerAuto = null;
function avviaAuto() {
  clearInterval(timerAuto);
  if (leggi('auto', false)) timerAuto = setInterval(controllaNuove, DEMO ? 15000 : 180000);
}

async function controllaNuove() {
  if (!leggi('auto', false)) return clearInterval(timerAuto);
  if (!DEMO && !tokenAttivo()) {
    clearInterval(timerAuto);
    return notifica('Risposta automatica in pausa', `L'accesso a ${nomeServizio()} è scaduto. Apri Pilù e tocca Ricollega per riattivarla.`, 'pausa');
  }
  try {
    if (DEMO) demoArrivata = true;
    const per = attivo, nuovi = await caricaMail();
    if (attivo !== per) return;
    messaggi = nuovi;
    disegna();
    await preparaBozze(messaggi);
  } catch { /* riprova al prossimo giro */ }
}

// Per ogni mail mai vista che aspetta una risposta: bozza in Gmail e notifica.
async function preparaBozze(lista) {
  const per = attivo, viste = new Set(leggi('viste', []));
  const nuove = lista.filter((m) => !viste.has(m.id));
  const giudizi = leggi('giudizi', {}), serve = (m) => serveRisposta(m, giudizi[m.id]);
  const fatte = nuove.filter((m) => !serve(m)).map((m) => m.id);
  for (const m of nuove.filter(serve)) {
    if (attivo !== per) return; // cambio account: le bozze di questo si fanno al suo prossimo giro
    try { await preparaBozza(m); fatte.push(m.id); } catch { avviso(`Non sono riuscito a preparare la bozza per ${nome(m)}: riprovo tra poco`); }
  }
  if (attivo === per) salva('viste', [...new Set([...leggi('viste', []), ...fatte])].slice(-500));
}

async function preparaBozza(m) {
  if (leggi('bozze', {})[m.id]) return;
  let corpo = '';
  try { corpo = await corpoMail(m); } catch { /* basta l'anteprima */ }
  const tono = registro(m, corpo);
  await chiediAI(m, corpo || m.snippet); // con Gemini la bozza risponde davvero a quello che chiedono
  const suMisura = aiDi(m.id)?.risposta;
  const testo = suMisura ? componi(m, suMisura, { tono, mioNome: mioNome() }) : suggerimenti(m, { tono, mioNome: mioNome() })[0]?.testo;
  if (!testo) return;
  const cc = altriDestinatari(m, attivo);
  const id = DEMO ? 'prova' : èMs() ? (await gmail('/messages', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: ms.mimePerGraph(mailGrezza(m, testo, cc)) })).id
    : (await gmail('/drafts', { method: 'POST', body: JSON.stringify({ message: { raw: mailGrezza(m, testo, cc), threadId: m.threadId } }) })).id;
  salva('bozze', { ...leggi('bozze', {}), [m.id]: { id, testo } });
  disegna();
  notifica(`Risposta pronta per ${nome(m)}`, `"${m.subject}": l'ho messa in bozza. Controllala e inviala tu.`, m.id);
}

function togliBozza(id) {
  const b = leggi('bozze', {});
  if (!b[id]) return;
  delete b[id];
  salva('bozze', b);
  disegna();
}

// livello: 'alta' resta sullo schermo e vibra (mail importanti), 'bassa' arriva in silenzio.
async function notifica(titolo, testo, tag, { livello = 'normale', id = tag, toast = true } = {}) {
  if (!document.hidden && toast) avviso(titolo);
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker?.getRegistration();
  const opz = { body: testo, icon: 'icon-192.png', badge: 'icon-192.png', tag, data: { id }, renotify: livello === 'alta',
    requireInteraction: livello === 'alta', silent: livello === 'bassa', vibrate: livello === 'alta' ? [200, 100, 200] : livello === 'bassa' ? [] : [120] };
  if (reg) reg.showNotification(titolo, opz);
  else new Notification(titolo, opz);
}

document.addEventListener('change', async (e) => {
  if (e.target.id !== 'autoRisposta') return;
  const on = e.target.checked;
  salva('auto', on);
  if (!on) { clearInterval(timerAuto); disegna(); return avviso('Risposta automatica spenta'); }
  // Le mail già arrivate non contano: da qui in poi preparo le bozze per quelle nuove.
  salva('viste', [...new Set([...leggi('viste', []), ...messaggi.map((m) => m.id)])]);
  let permesso = 'Notification' in window ? Notification.permission : 'denied';
  if (permesso === 'default') permesso = await Notification.requestPermission();
  avviaAuto();
  disegna();
  avviso(permesso === 'granted' ? 'Risposta automatica attiva: ti avviso con una notifica' : 'Attiva. Le notifiche sono bloccate: ti avviso solo dentro l\'app');
  if (permesso !== 'granted') apriPermessi();
  if (DEMO) setTimeout(controllaNuove, 5000);
});

// ---------- Permessi: Gmail, notifiche, installazione ----------
// Una pagina web non può aprire le impostazioni del telefono: dove si può (Windows, Mac) c'è il collegamento diretto, altrove i passi esatti.
const ua = navigator.userAgent;
const sistema = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'ios' : /Android/.test(ua) ? 'android' : /Windows/.test(ua) ? 'windows' : /Macintosh/.test(ua) ? 'mac' : 'altro';
const mobile = sistema === 'ios' || sistema === 'android';
const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'il browser';
const installata = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const statoNotifiche = () => ('Notification' in window ? Notification.permission : 'assente');
let richiestaInstalla = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); richiestaInstalla = e; });
addEventListener('appinstalled', () => { richiestaInstalla = null; avviso('Pilù è installata'); if ($('finestraPermessi').open) disegnaPermessi(); });

function passiNotifiche() {
  if (sistema === 'ios') return installata()
    ? { passi: ["Apri Impostazioni dell'iPhone", 'Tocca Notifiche, poi Pilù', 'Attiva Consenti notifiche'] }
    : { passi: ['Su iPhone le notifiche arrivano solo con Pilù installata: fai prima il passo "Installa l\'app" qui sotto', 'Poi apri Pilù dall\'icona e premi di nuovo Attiva'] };
  if (sistema === 'android') return installata()
    ? { passi: ["Tieni premuta l'icona di Pilù sulla schermata Home", 'Tocca Info app (la i)', 'Tocca Notifiche e attiva Consenti notifiche', 'Torna su Pilù'] }
    : { passi: [`In ${browser}, tocca l'icona a sinistra dell'indirizzo`, 'Tocca Autorizzazioni (o Impostazioni sito), poi Notifiche', 'Scegli Consenti e ricarica la pagina'] };
  const inizio = installata()
    ? [`Nella finestra di Pilù clicca i tre puntini in alto a destra, poi Impostazioni sito (o Informazioni sull'app)`]
    : browser === 'Safari' ? ['Nel menu Safari scegli Impostazioni, poi Siti web > Notifiche'] : [`Clicca l'icona a sinistra dell'indirizzo in ${browser}`];
  const passi = [...inizio, browser === 'Safari' ? 'Accanto a Pilù scegli Consenti' : 'Accanto a Notifiche scegli Consenti', 'Ricarica la pagina'];
  if (sistema === 'windows') return { passi: [...passi, `Se ancora non arrivano, controlla che ${browser} abbia le notifiche attive in Windows`], link: { href: 'ms-settings:notifications', testo: 'Apri le notifiche di Windows' } };
  if (sistema === 'mac') return { passi: [...passi, `Se ancora non arrivano, controlla che ${browser} abbia le notifiche attive sul Mac`], link: { href: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension', testo: 'Apri le notifiche del Mac' } };
  return { passi };
}

function passiInstalla() {
  if (sistema === 'ios') return browser === 'Safari' || !/CriOS|FxiOS|EdgiOS/.test(ua)
    ? ['Tocca il tasto Condividi (il quadrato con la freccia in su)', 'Scegli Aggiungi alla schermata Home, poi Aggiungi', "Apri Pilù dall'icona sulla schermata Home"]
    : ['Apri questa pagina con Safari', 'Tocca Condividi > Aggiungi alla schermata Home'];
  if (sistema === 'android') return [`Apri il menu di ${browser} (tre puntini in alto)`, 'Tocca Installa app (o Aggiungi a schermata Home)', 'Conferma con Installa'];
  if (browser === 'Firefox') return ['Firefox non installa le app: apri Pilù con Chrome o Edge e premi di nuovo Installa'];
  if (browser === 'Safari') return ['Nel menu File scegli Aggiungi al Dock', 'Conferma con Aggiungi'];
  return ["Nella barra dell'indirizzo, a destra, clicca l'icona Installa (un monitor con la freccia)", 'Conferma con Installa'];
}

function riassuntoPermessi() {
  const n = statoNotifiche() === 'granted', i = installata();
  return n && i ? 'Tutto attivo' : `Notifiche ${n ? 'attive' : 'non attive'} · App ${i ? 'installata' : 'non installata'}`;
}

function voce(id, ic, titolo, testo, ok, bottone, passi, link) {
  return `<li class="permesso ${ok ? 'ok' : ''}">
    <span class="permesso-ico">${icona(ok ? 'spunta' : ic)}</span>
    <div class="permesso-testo"><b>${titolo}</b><span class="sec piccolo">${testo}</span>
      ${passi ? `<ol id="passi-${id}" class="passi" ${ok ? 'hidden' : ''}>${passi.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>${link ? `<a class="secondario" href="${link.href}">${esc(link.testo)}</a>` : ''}` : ''}
    </div>
    ${ok ? '<span class="pill-ok">Attivo</span>' : bottone || ''}
  </li>`;
}

function disegnaPermessi() {
  const n = statoNotifiche();
  const pn = passiNotifiche();
  const gmailOk = DEMO || !!tokenAttivo();
  $('permessiLista').innerHTML = [
    voce('gmail', 'lucchetto', `Accesso a ${nomePosta()}`, 'Per leggere le mail, preparare le bozze e inviare solo le risposte che confermi tu', gmailOk,
      `<button type="button" class="primario" data-aggiungi="1">Accedi</button>`),
    voce('notifiche', 'campanella', 'Notifiche', 'Ti avviso quando arriva una mail importante, quando preparo una risposta in bozza o quando l\'accesso scade',
      n === 'granted',
      n === 'default' ? '<button type="button" class="primario" data-perm="notifiche">Attiva</button>' : `<span class="pill-no">${n === 'assente' ? 'Non ancora' : 'Bloccate'}</span>`,
      n === 'default' ? null : pn.passi, n === 'default' ? null : pn.link),
    voce('installa', 'scarica', "Installa l'app", sistema === 'ios' ? 'Su iPhone serve anche per ricevere le notifiche' : 'Pilù si apre come un\'app, dalla schermata Home o dal menu Start',
      installata(),
      richiestaInstalla ? '<button type="button" class="primario" data-perm="installa">Installa</button>' : `<button type="button" class="secondario" data-passi="passi-installa">Come fare</button>`,
      richiestaInstalla ? null : passiInstalla()),
  ].join('');
  const fuori = $('permessiLista').querySelector('#passi-installa');
  if (fuori && !installata()) fuori.hidden = true;
}

// Guida in poche righe: si apre la prima volta e si riapre dalle Impostazioni.
const GUIDA = [
  ['oggi', 'Oggi', 'Il punto di oggi: in tre frasi cosa conta. Con un tocco archivi le mail che non ti servono'],
  ['posta', 'Posta', 'Tutte le mail, le importanti in alto. Scorri una mail a sinistra per archiviarla'],
  ['lampo', 'Riassunto', 'Ogni mail ti dice in due righe cosa chiede e cosa devi fare'],
  ['matita', 'Rispondere', 'Apri una mail e scegli cosa dire: scrivo io il testo, tu lo controlli e lo invii. Con Più corto o Più gentile lo sistemo io'],
  ['lampo', 'Traduci', 'Una mail in inglese o in un\'altra lingua? Tocca Traduci in italiano'],
  ['cerca', 'Domande', 'Nella ricerca puoi chiedere, per esempio «cosa mi ha chiesto Giulia?»: ti rispondo leggendo le mail'],
  ['attivita', 'Da fare', 'Le cose che le mail ti chiedono. Tocca il cerchio quando le hai fatte'],
  ['aggiorna', 'Mail nuove', 'Tira giù la pagina per controllare se è arrivato qualcosa'],
  ['piu', 'Più account', 'Gmail, Outlook e Hotmail insieme: tocca Aggiungi account in alto'],
];
function apriGuida() {
  $('guidaLista').innerHTML = GUIDA.map(([ico, t, d]) => `<li class="permesso"><span class="permesso-ico">${icona(ico)}</span><span class="permesso-testo"><b>${t}</b><span class="sec">${d}</span></span></li>`).join('');
  if (!$('finestraGuida').open) { $('finestraGuida').showModal(); $('finestraGuida').scrollTop = 0; $('finestraGuida').querySelector('form').scrollTop = 0; }
}
$('finestraGuida').addEventListener('close', () => {
  if (!localStorage.getItem('posta:permessiVisti')) { localStorage.setItem('posta:permessiVisti', '1'); setTimeout(apriPermessi, 300); }
});

function apriPermessi() {
  disegnaPermessi();
  if (!$('finestraPermessi').open) $('finestraPermessi').showModal();
}

async function chiediPermesso(tipo) {
  if (tipo === 'notifiche') {
    const esito = await Notification.requestPermission();
    if (esito === 'granted') notifica('Notifiche attive', 'Ti avviso qui quando arriva una mail importante o preparo una risposta per te.', 'prova');
  }
  if (tipo === 'installa' && richiestaInstalla) {
    richiestaInstalla.prompt();
    await richiestaInstalla.userChoice;
    richiestaInstalla = null;
  }
  disegnaPermessi();
  disegnaImpostazioni();
}

// ---------- Risposte ----------
let inRisposta = null, copiaPossibile = [];
// returnValue resta quello della volta prima: senza azzerarlo, chiudere con Indietro dopo un invio inviava di nuovo.
function mostraBozza() { $('finestraBozza').returnValue = ''; $('finestraBozza').showModal(); }
// Risposta rimasta in sospeso perché l'accesso era scaduto: si riapre appena si rientra.
let inSospeso = null;
function riapriSospeso() {
  const s = inSospeso; inSospeso = null;
  if (!s || s.conto !== attivo || !trova(s.id)) return;
  apriBozza(s.id, -1);
  $('bozzaTesto').value = s.testo;
  if (!$('bozzaCopia').hidden) $('bozzaTutti').checked = s.tutti;
  avviso('Sei di nuovo dentro: controlla e premi Invia');
}
function apriBozza(id, k, testoPronto) {
  inRisposta = trova(id);
  if (!inRisposta) return;
  const m = inRisposta, tono = tonoDi(m);
  $('bozzaTitolo').textContent = 'Re: ' + m.subject.replace(/^re:\s*/i, '');
  $('bozzaA').textContent = 'A: ' + m.replyTo;
  copiaPossibile = altriDestinatari(m, attivo);
  $('bozzaCopia').hidden = !copiaPossibile.length;
  $('bozzaTutti').checked = copiaPossibile.length > 0;
  $('bozzaCopiaChi').textContent = copiaPossibile.join(', ');
  const consiglio = consiglioOrario(tono);
  $('bozzaConsiglio').hidden = !consiglio;
  $('bozzaConsiglio').lastChild.textContent = consiglio;
  const opz = { tono, mioNome: mioNome() };
  $('bozzaNota').textContent = leggi('firma', '') ? 'Controlla il testo: puoi cambiarlo come vuoi prima di inviare.' : 'Controlla il testo prima di inviare. La firma la puoi cambiare in Impostazioni.';
  $('bozzaTesto').value = testoPronto != null ? testoPronto : k === -5 ? componi(m, aiDi(m.id)?.risposta || '', opz) : k === -4 ? sollecito(m, opz) : k === -2 ? leggi('bozze', {})[m.id]?.testo || '' : k >= 0 ? suggerimenti(m, opz)[k]?.testo || '' : componi(m, '', opz);
  $('detta').hidden = !riconoscitore();
  $('bozzaAiuti').querySelectorAll('[data-sistema]').forEach((b) => { b.hidden = !AI_GUARDIANO; });
  $('bozzaAiuti').hidden = !AI_GUARDIANO && !riconoscitore();
  mostraBozza();
  const t = $('bozzaTesto');
  if (testoPronto == null && k < 0 && k !== -4 && k !== -5) { const pos = t.value.indexOf('\n\n') + 2; t.setSelectionRange(pos, pos); }
  t.focus();
}

// Gemini sistema il testo della risposta; con Annulla torna com'era.
$('bozzaAiuti').onclick = async (e) => {
  const b = e.target.closest('[data-sistema]');
  if (!b) return;
  const t = $('bozzaTesto'), prima = t.value, bottoni = [...$('bozzaAiuti').querySelectorAll('button')], etichetta = b.textContent;
  if (!prima.trim()) return;
  bottoni.forEach((x) => (x.disabled = true)); b.textContent = 'Sistemo…';
  try {
    const g = await aiPronta();
    if (!g) throw new Error('spento');
    const nuovo = await ai.sistema(g.chiave, g.modello, prima, b.dataset.sistema);
    if (t.value === prima) { t.value = nuovo; avviso('Testo sistemato: controllalo prima di inviare', { etichetta: 'Annulla', fn: () => { t.value = prima; } }); }
  } catch { avviso('Non riesco a sistemarlo adesso: riprova tra poco'); }
  finally { bottoni.forEach((x) => (x.disabled = false)); b.textContent = etichetta; }
};

// Dettatura: il riconoscimento vocale del browser scrive dove c'è il cursore. Gratis, niente da installare.
const riconoscitore = () => window.SpeechRecognition || window.webkitSpeechRecognition;
let ascolto = null;
function inserisciDettato(t, detto) {
  const p = t.selectionStart ?? t.value.length, prima = t.value.slice(0, p);
  const maiuscola = !prima.trim() || /[.!?]\s*$|\n\s*$/.test(prima);
  const pezzo = (prima && !/\s$/.test(prima) ? ' ' : '') + (maiuscola ? detto.charAt(0).toUpperCase() + detto.slice(1) : detto);
  t.value = prima + pezzo + t.value.slice(p);
  t.selectionStart = t.selectionEnd = p + pezzo.length;
}
$('detta').onclick = () => {
  if (ascolto) return ascolto.stop();
  const R = riconoscitore(), b = $('detta'), t = $('bozzaTesto');
  if (!R) return;
  const r = new R();
  r.lang = 'it-IT'; r.continuous = true; r.interimResults = false;
  r.onresult = (e) => {
    const detto = [...e.results].slice(e.resultIndex).filter((x) => x.isFinal).map((x) => x[0].transcript).join(' ').trim();
    if (detto) inserisciDettato(t, detto);
  };
  r.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') avviso('Per dettare serve il permesso del microfono'); else if (e.error !== 'no-speech' && e.error !== 'aborted') avviso('Non riesco a sentire: riprova'); };
  r.onend = () => { ascolto = null; b.classList.remove('ascolta'); b.textContent = 'Detta a voce'; };
  ascolto = r;
  b.classList.add('ascolta'); b.textContent = 'Ti ascolto… tocca per fermare';
  t.focus();
  try { r.start(); } catch { r.onend(); }
};

$('finestraBozza').addEventListener('close', () => ascolto?.stop());
$('finestraBozza').onclose = async () => {
  if ($('finestraBozza').returnValue !== 'invia' || !inRisposta) return;
  const m = inRisposta, testo = $('bozzaTesto').value;
  const cc = $('bozzaTutti').checked ? copiaPossibile : [];
  const sospendi = () => { inSospeso = { id: m.id, testo, tutti: $('bozzaTutti').checked, conto: attivo }; chiediAccesso(attivo); };
  // Accesso già scaduto: prima si rientra (nello stesso tocco di Invia), poi la risposta si riapre con il testo.
  if (!DEMO && !tokenAttivo()) { avviso(`L'accesso a ${nomeServizio()} è scaduto: rientra, poi premi di nuovo Invia`); return sospendi(); }
  const b = $('bozzaInvia').getBoundingClientRect();
  if (DEMO) { togliBozza(m.id); cuori(b.left + b.width / 2, b.top); return avviso(`Prova: la risposta non è partita davvero${cc.length ? ` (in copia: ${cc.length})` : ''}`); }
  try {
    const raw = mailGrezza(m, testo, cc), pronta = leggi('bozze', {})[m.id];
    // Se c'è la bozza automatica, si invia quella (con il testo aggiornato), così non resta un doppione in Gmail.
    if (èMs()) { // Outlook: la vecchia bozza si toglie e parte la mail con il testo aggiornato
      if (pronta) await gmail(`/messages/${pronta.id}`, { method: 'DELETE' }).catch(() => {});
      await gmail('/sendMail', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: ms.mimePerGraph(raw) });
    } else if (pronta) await gmail('/drafts/send', { method: 'POST', body: JSON.stringify({ id: pronta.id, message: { raw, threadId: m.threadId } }) });
    else await gmail('/messages/send', { method: 'POST', body: JSON.stringify({ raw, threadId: m.threadId }) });
    togliBozza(m.id);
    cuori(innerWidth / 2, innerHeight / 2);
    avviso(`Risposta inviata a ${nome(m)}${cc.length ? ` e a ${cc.length} in copia` : ''}`);
  } catch (e) {
    if (e.message === 'scaduto') { avviso(`L'accesso a ${nomeServizio()} è scaduto: la risposta non è partita. Rientra e premi di nuovo Invia`); return sospendi(); }
    avviso('Invio non riuscito, riprova');
    $('bozzaTesto').value = testo;
    mostraBozza();
  }
};

export function mailGrezza(m, testo, cc = []) {
  const oggetto = 'Re: ' + m.subject.replace(/^re:\s*/i, '');
  const pulisci = (s) => s.replace(/[\r\n]/g, '');
  const righe = [`To: ${pulisci(m.replyTo)}`];
  if (cc.length) righe.push(`Cc: ${pulisci(cc.join(', '))}`);
  righe.push(`Subject: =?UTF-8?B?${b64(oggetto)}?=`);
  if (m.messageId) righe.push(`In-Reply-To: ${pulisci(m.messageId)}`, `References: ${pulisci(m.messageId)}`);
  righe.push('MIME-Version: 1.0', ...corpoMime(testo, { firma: mioNome(), firmaHtml: firmaGmailValida(), immagine: leggi('firmaImg', null) }));
  return b64(righe.join('\r\n')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---------- Clic e tastiera ----------
document.addEventListener('click', (e) => {
  const p = e.target.closest('.piccio');
  if (p) return festaPilu(p);
  const t = e.target.closest('button, input, [data-apri]');
  if (!t) return;
  const d = t.dataset;
  if (d.scheda) mostraScheda(d.scheda);
  else if (d.apri) apriMail(d.apri, t);
  else if (d.chiudiLettore !== undefined) chiudiLettore();
  else if (d.tono) { tonoScelto = d.tono; anteprimaToccata = false; const m = trova(aperta); if (m) disegnaRisposte(m); }
  else if (d.notif) { salva('notificheMail', d.notif); disegnaImpostazioni(); if (d.notif !== 'nessuna' && 'Notification' in window && Notification.permission === 'default') chiediPermesso('notifiche'); }
  else if (d.rispondi) apriBozza(d.rispondi, Number(d.sugg));
  else if (d.scegli) { suggScelto = Number(d.scegli); anteprimaToccata = false; const m = trova(aperta); if (m) disegnaRisposte(m); }
  else if (d.usaTesto) apriBozza(d.usaTesto, suggScelto ?? -1, $('anteprima')?.value ?? '');
  else if (d.bozzaAuto) apriBozza(d.bozzaAuto, -2);
  else if (d.permessi) apriPermessi();
  else if (d.guida) apriGuida();
  else if (d.ricollega) chiediAccesso(attivo);
  else if (d.copia) copia(d.copia);
  else if (d.riassunto) apriRiassunto();
  else if (d.apriDaRiassunto) { $('finestraRiassunto').close(); apriMail(d.apriDaRiassunto); }
  else if (d.disiscrivi) disiscrivi(d.disiscrivi);
  else if (d.sollecita) { if ($('finestraRiassunto').open) $('finestraRiassunto').close(); apriBozza(d.sollecita, -4); }
  else if (d.nonAspetto) { salva('atteseIgnorate', [...leggi('atteseIgnorate', []), d.nonAspetto].slice(-300)); attese = attese.filter((a) => a.threadId !== d.nonAspetto); disegna(); avviso('Va bene, non te la ricordo più'); }
  else if (d.perm) chiediPermesso(d.perm);
  else if (d.passi) { const el = $(d.passi); el.hidden = !el.hidden; }
  else if (d.archivia) archivia(d.archivia);
  else if (d.attivita) { aggiungiAttivita(d.attivita, t); const m = trova(aperta); if (m) disegnaInBreve(m, corpi.get(m.id) || m.corpo || m.snippet); }
  else if (d.fatto) spuntaAttivita(t);
  else if (d.elimina) eliminaAttivita(d.elimina, t);
  else if (d.conto) vaiA(d.conto);
  else if (d.aggiungi) accediNuovo();
  else if (d.firmaGmail) prendiFirmaGmail();
  else if (d.rimetti) rimettiInPosta(d.rimetti);
  else if (d.togliProposta) { salva('proposteTolte', [...leggi('proposteTolte', []), d.togliProposta].slice(-300)); disegnaAttivita(); conteggi(); avviso('Va bene, non te la ripropongo'); }
  else if (d.ignoraFuori) ignoraFuoriPosto(d.ignoraFuori);
  else if (d.togliFirmaGmail) { localStorage.removeItem(chiave('firmaGmail')); disegnaImpostazioni(); avviso('Firma di Gmail tolta: resta quella semplice'); }
  else if (d.togliFirmaImg) { localStorage.removeItem(chiave('firmaImg')); disegnaImpostazioni(); avviso('Immagine tolta dalla firma'); }
  else if (d.scollega) scollega(d.scollega);
  else if (d.vai) mostraScheda(d.vai);
  else if (d.traduci) traduciMail(t);
  else if (d.pulizia) faiPulizia();
  else if (d.fineRicerca) { ricerca = null; transizione(() => disegnaPosta()); }
  else if (d.archiviate) apriArchiviate(t);
  else if (d.rimettiArch) rimettiDaArchivio(d.rimettiArch);
  else if (d.vista) { salva('vista', d.vista); transizione(() => disegnaPosta()); }
  else if (d.scorri) $(d.scorri)?.scrollIntoView({ behavior: ridotto() ? 'auto' : 'smooth', block: 'start' });
  else if (d.togli) { const l = leggi('persone', []); const via = l.splice(Number(d.togli), 1)[0]; salva('persone', l); transizione(disegna); avviso(`${via} tolto dalle persone importanti`); }
});
document.addEventListener('keydown', (e) => {
  const t = e.target.closest?.('[data-apri]');
  if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); apriMail(t.dataset.apri, t); }
});

// ---------- Effetti ----------
function avviso(testo, azione) {
  document.querySelectorAll('.avviso').forEach((x) => x.remove());
  const d = document.createElement('div');
  d.className = 'avviso'; d.setAttribute('role', 'status');
  d.innerHTML = `<span class="piccio mini">${pilu()}</span>`;
  d.append(testo);
  if (azione) {
    const b = document.createElement('button');
    b.className = 'avviso-azione'; b.textContent = azione.etichetta;
    b.onclick = (e) => { e.stopPropagation(); d.remove(); azione.fn(); };
    d.append(b);
  }
  document.body.append(d);
  setTimeout(() => { d.classList.add('via'); setTimeout(() => d.remove(), 260); }, azione ? 5000 : 2600);
}
function cuori(x, y) {
  if (ridotto()) return;
  for (let i = 0; i < 7; i++) {
    const c = document.createElement('span');
    c.className = 'cuoricino';
    c.style.cssText = `left:${x}px;top:${y}px;--dx:${(Math.random() - 0.5) * 140}px;--dy:${-80 - Math.random() * 80}px;animation-delay:${i * 60}ms`;
    c.innerHTML = `<svg viewBox="0 0 20 18"><path d="M10 17C4 12 0 9 0 5a5 5 0 0 1 10-2 5 5 0 0 1 10 2c0 4-4 7-10 12z" fill="${['#ff4d6d', '#ff8fb1', '#a78bfa'][i % 3]}"/></svg>`;
    document.body.append(c);
    setTimeout(() => c.remove(), 1500);
  }
}
function coriandoli(x, y) {
  if (ridotto()) return;
  const colori = ['#ff8a3d', '#5b6ee8', '#ff4d6d', '#2dd4bf', '#ffc93c', '#e879f9'];
  for (let i = 0; i < 28; i++) {
    const c = document.createElement('span');
    c.className = 'coriandolo';
    c.style.cssText = `left:${x}px;top:${y}px;background:${colori[i % colori.length]};--dx:${(Math.random() - 0.5) * 260}px;--dy:${-60 - Math.random() * 160}px;--r:${Math.random() * 720}deg`;
    document.body.append(c);
    setTimeout(() => c.remove(), 1100);
  }
}

// ---------- Prova (?demo nell'indirizzo): una persona con account di lavoro e personale, mail finte ----------
function entraDemo(email) {
  const finti = ['m.rossi@lavoro-esempio.it', 'marco@esempio.it'];
  const e = email || finti.find((x) => !conti.has(x)) || finti[0];
  localStorage.setItem('posta:marco@esempio.it:tipo', 'outlook');
  conti.set(e, { token: 'prova', scade: Infinity });
  salvaConti([...elencoConti(), e]);
  attivo = e;
  avvia();
}

let demoArrivata = false;
function demoFuori() {
  const h = (ore) => Date.now() - ore * 36e5;
  const m = (id, from, subject, corpo, labels, ore, dove) => ({
    id: attivo + id, threadId: id, from, fromEmail: from.match(/<(.+)>/)[1], replyTo: from, to: attivo, cc: '', subject,
    snippet: corpo.replace(/\s+/g, ' ').slice(0, 140), corpo, labels, date: h(ore), unsubscribe: false, messageId: '', lastFromMe: false, dove,
  });
  return attivo.includes('lavoro') ? [
    m('s1', 'Giulia Ferri <g.ferri@clienteferri.it>', 'Planimetria ufficio via Roma', 'Buongiorno,\n\nin allegato la planimetria dell\'ufficio per il preventivo.\n\nCordiali saluti\nGiulia Ferri', ['SPAM', 'UNREAD'], 6, 'spam'),
    m('s2', 'Premi Facili <vinci@premi-esempio.biz>', 'Fattura in scadenza: paga subito', 'Hai una fattura in scadenza oggi, clicca qui per pagare.', ['SPAM', 'UNREAD'], 3, 'spam'),
    m('s3', 'Studio Galli <segreteria@studiogalli-esempio.it>', 'Contratto firmato', 'Buongiorno,\n\nle inviamo il contratto di manutenzione firmato.\n\nSegreteria Studio Galli', ['UNREAD', 'Label_1'], 30, 'altrove'),
  ] : [
    m('s4', 'Laura Bianchi <laura.bianchi@gmail.example>', 'Foto della cena', 'Ciao! Ecco le foto di sabato, mi fai sapere quali ti piacciono?', ['SPAM', 'UNREAD'], 9, 'spam'),
  ];
}

function demo() {
  const h = (ore) => Date.now() - ore * 36e5;
  const m = (id, from, subject, corpo, labels, ore, extra = {}) => ({
    id: attivo + id, threadId: id, from, fromEmail: from.match(/<(.+)>/)[1], replyTo: from, to: attivo, cc: '', subject,
    snippet: corpo.replace(/\s+/g, ' ').slice(0, 140), corpo, labels: ['INBOX', ...labels], date: h(ore), unsubscribe: false, messageId: '', lastFromMe: false, ...extra,
  });
  if (attivo.includes('lavoro')) return [
    m('1', 'Giulia Ferri <g.ferri@clienteferri.it>', 'Richiesta preventivo impianto', 'Buongiorno,\n\nle scrivo per chiederle un preventivo per l\'impianto dell\'ufficio di via Roma. Potrebbe inviarmelo entro venerdì?\n\nResto a disposizione per un sopralluogo.\n\nCordiali saluti\nGiulia Ferri', ['UNREAD', 'IMPORTANT'], 2),
    m('2', 'Luca Neri <luca.neri@lavoro-esempio.it>', 'Riunione di lunedì', 'Ciao Marco,\n\nconfermi la riunione di lunedì alle 10? Porto io i numeri del trimestre. Ho messo in copia anche Sara.\n\nLuca', ['UNREAD'], 5, { cc: 'Sara Conti <sara.conti@lavoro-esempio.it>' }),
    m('3', 'Amministrazione Fornitore Srl <amministrazione@fornitore-esempio.it>', 'Fattura n. 245 in scadenza', 'Gentile cliente,\n\nle ricordiamo che la fattura n. 245 di 1.240,00 euro scade il 28/12. Può effettuare il bonifico alle coordinate indicate in fattura.\n\nDistinti saluti\nUfficio amministrazione', [], 20),
    m('4', 'Sara Conti <sara.conti@lavoro-esempio.it>', 'Documenti per il cliente Ferri', 'Ciao, puoi mandarmi entro oggi le schede tecniche per il cliente Ferri? Così preparo l\'offerta. Grazie!', ['UNREAD'], 7),
    m('5', 'Webinar Pro <news@webinar-esempio.it>', 'Ultimi posti per il corso di gennaio', 'Iscriviti ora: sconto del 30% solo oggi. Non perdere l\'occasione.', ['CATEGORY_PROMOTIONS'], 3, { unsubscribe: 'https://esempio.it/disiscriviti' }),
    ...(demoArrivata ? [m('7', 'Paolo Verdi <p.verdi@verdi-esempio.it>', 'Appuntamento di giovedì', 'Buongiorno,\n\npuò confermarmi l\'appuntamento di giovedì alle 15 presso il vostro ufficio?\n\nCordiali saluti\nPaolo Verdi', ['UNREAD'], 0)] : []),
    m('6', 'Andrea Galli <a.galli@studiogalli-esempio.it>', 'Contratto di manutenzione', 'Buongiorno Marco, ti giro la bozza del contratto di manutenzione. Mi fai sapere se va bene così? Grazie, Andrea', [], 80, { lastFromMe: true, risposto: true, tempo: 2.5 * 36e5 }),
    m('8', 'Marta Bassi <m.bassi@clienteferri.it>', 'Orari sopralluogo', 'Buongiorno, ci dice quando può passare per il sopralluogo? Grazie', [], 30, { lastFromMe: true, risposto: true, tempo: 40 * 6e4 }),
  ];
  return [
    m('a', 'Officina Ferri <info@officinaferri-esempio.it>', 'La sua auto è pronta', 'Buongiorno,\n\nla sua auto è pronta. Può passare a ritirarla entro domani, dalle 8 alle 18.\n\nCordiali saluti\nOfficina Ferri', ['UNREAD'], 1),
    m('b', 'Palestra Sole <info@palestrasole-esempio.it>', 'Rinnovo abbonamento', 'Il tuo abbonamento scade oggi: puoi rinnovarlo online in due minuti.', ['UNREAD', 'IMPORTANT'], 4),
    m('c', 'Laura Bianchi <laura.bianchi@gmail.example>', 'Cena di sabato', 'Ciao! Ci siete sabato sera? Fammi sapere così prenoto il tavolo per tutti. Un abbraccio', [], 12),
    m('e', 'Mamma <mamma@gmail.example>', 'Pranzo di Natale', 'Ciao! Allora venite a pranzo il 25? Fammi sapere quanti siete', [], 50, { lastFromMe: true, risposto: true, tempo: 5 * 36e5 }),
    m('f', 'Hannah Weber <hannah@weber-esempio.at>', 'Your stay in Vienna', 'Hi Marco,\n\nthank you for booking my apartment for New Year. Could you let me know what time you will arrive on the 30th? I will meet you at the door to give you the keys.\n\nBest regards,\nHannah', [], 26),
    m('g', 'Libreria Pagine <news@pagine-esempio.it>', 'Tre libri da regalare a Natale', 'Le nostre scelte per Natale e il 20% di sconto su tutti i libri fino al 23 dicembre. Spedizione gratis sopra i 25 euro.', ['CATEGORY_PROMOTIONS'], 9, { unsubscribe: 'https://esempio.it/disiscriviti' }),
    m('h', 'Il Quotidiano <newsletter@quotidiano-esempio.it>', 'Le notizie del mattino', 'Treni: sciopero nazionale lunedì 22 dicembre dalle 9 alle 17. Meteo: neve sulle Alpi nel weekend.', ['CATEGORY_UPDATES'], 6, { unsubscribe: 'https://esempio.it/disiscriviti' }),
    m('d', 'Enel Energia <noreply@enel-esempio.it>', 'La tua bolletta è disponibile', 'Importo 84,20 euro, scadenza il 28/12. Puoi pagare online o in posta.', ['CATEGORY_UPDATES'], 20),
  ];
}

// Come ogni app: se su questo dispositivo c'è un account, si entra subito nell'app con le mail salvate.
// La schermata di accesso compare solo quando non c'è nessun account (primo uso o tutti scollegati).
if (elencoConti().length) {
  const ultimo = localStorage.getItem(CHIAVE_ULTIMO);
  attivo = elencoConti().includes(ultimo) ? ultimo : elencoConti()[0];
  if (DEMO) conti.set(attivo, { token: 'prova', scade: Infinity });
  piluPronto.then(async () => {
    if (!DEMO && !tokenAttivo()) await rinnovaMs(attivo);
    const online = DEMO || tokenAttivo();
    if (leggi('elenco', null) || !online) mostraSalvate(); // con l'elenco salvato si vede subito; senza, Pilù mostra che sta ritirando la posta
    if (online) avvia({ conIntro: false });
  });
}

// Connessione: lo dico una volta, e quando torna aggiorno da solo.
addEventListener('offline', () => { if (!$('guscio').hidden) avviso('Sei senza connessione: ti mostro le mail salvate'); });
addEventListener('online', () => { if (!$('guscio').hidden && (DEMO || tokenAttivo())) aggiornaPosta(); });

document.addEventListener('input', (e) => { if (e.target.id === 'anteprima') anteprimaToccata = true; });
