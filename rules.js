// Regole semplici, senza AI: priorita, scadenze, attivita, bozze.
// shortcut: parole chiave fisse in italiano/inglese, passare a un modello AI quando l'utente approva la chiave API.

const URGENTI = ['urgente', 'urgent', 'asap', 'subito', 'importante', 'immediato', 'sollecito', 'scadenza', 'scade', 'deadline'];
const DOMANDE = ['?', 'fammi sapere', 'attendo', 'aspetto', 'mi rispondi', 'puoi ', 'potresti', 'conferma', 'let me know'];
const AZIONI = ['mandare', 'inviare', 'invia', 'manda', 'preparare', 'prepara', 'preventivo', 'pagare', 'paga', 'firmare', 'compilare', 'consegnare', 'chiamare', 'richiamare', 'fattura', 'rinnovo', 'rinnovare', 'prenotare'];
const GIORNI = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];

const testo = (m) => `${m.subject} ${m.snippet}`.toLowerCase();
const giorno = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

// Restituisce la data di scadenza trovata nel testo, o null.
export function trovaScadenza(m, oggi = new Date()) {
  const t = testo(m).replace(/lunedi\b/g, 'lunedì').replace(/martedi\b/g, 'martedì').replace(/mercoledi\b/g, 'mercoledì')
    .replace(/giovedi\b/g, 'giovedì').replace(/venerdi\b/g, 'venerdì');
  const base = giorno(oggi);
  if (/\b(oggi|stasera|entro le ore|today|tonight)\b/.test(t)) return base;
  if (/\b(domani|tomorrow)\b/.test(t)) return new Date(base.getTime() + 864e5);
  // "entro venerdì 8 gennaio", "scade il 3 marzo": vale la data, non il prossimo venerdì
  const dm = t.match(/\b(?:entro|per|il|deadline|scade|scadenza)\s+(?:il\s+)?(?:(?:domenica|lunedì|martedì|mercoledì|giovedì|venerdì|sabato)\s+)?(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)/);
  if (dm) {
    const data = new Date(base.getFullYear(), MESI.indexOf(dm[2]), Number(dm[1]));
    if (data < base) data.setFullYear(data.getFullYear() + 1);
    return data;
  }
  const g = t.match(/\b(?:entro|per|il|deadline)\s+(?:il\s+)?(domenica|lunedì|martedì|mercoledì|giovedì|venerdì|sabato)/);
  if (g) {
    let diff = (GIORNI.indexOf(g[1]) - base.getDay() + 7) % 7;
    return new Date(base.getTime() + diff * 864e5);
  }
  const d = t.match(/\b(?:entro|scadenza|scade|entro il|il)\s+(?:il\s+)?(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?/);
  if (d) {
    let anno = d[3] ? Number(d[3].length === 2 ? '20' + d[3] : d[3]) : base.getFullYear();
    const data = new Date(anno, Number(d[2]) - 1, Number(d[1]));
    if (!d[3] && data < base) data.setFullYear(anno + 1);
    return isNaN(data) ? null : data;
  }
  return null;
}

export const scadeOggi = (m, oggi = new Date()) => trovaScadenza(m, oggi)?.getTime() === giorno(oggi).getTime();

export const isNewsletter = (m) => m.unsubscribe || m.labels.includes('CATEGORY_PROMOTIONS') || m.labels.includes('CATEGORY_SOCIAL');

// Le mail automatiche (noreply) non aspettano risposta.
export const automatica = (m) => /no-?reply|do-?not-?reply|notific|mailer-daemon/.test(m.fromEmail || '');
// Giorni interi passati dalla mail (0 = oggi). Mail senza data valida: 0.
export const giorniDa = (m, oggi = new Date()) => (m.date > 0 ? Math.max(0, Math.round((giorno(oggi) - giorno(new Date(m.date))) / 864e5)) : 0);
// "Grazie!", "Perfetto, ricevuto": a un ringraziamento non si risponde di nuovo.
const GRAZIE = /\b(grazie|grazie mille|ti ringrazio|la ringrazio|vi ringrazio|thanks|thank you|perfetto|ricevuto|benissimo|ottimo)\b/;
const CHIEDE = /\?|puoi |potresti|fammi sapere|mi rispondi|mi mandi|mi invii|attendo|aspetto (una|la tua|il tuo|sue|vostre)/;
export const soloGrazie = (m) => { const t = testo(m); return GRAZIE.test(t) && !CHIEDE.test(t); };
export const aspettaRisposta = (m) => !m.lastFromMe && !isNewsletter(m) && !automatica(m) && !soloGrazie(m) && DOMANDE.some((k) => testo(m).includes(k));
// Se Gemini ha capito se serve rispondere, decide lui; altrimenti le regole.
// Prudente: Gemini può togliere una mail da "Da rispondere" solo se non contiene una richiesta chiara
// oppure se la giudica poco importante. Nel dubbio resta. La mail non sparisce mai dalla Posta.
export function serveRisposta(m, giudizio) {
  const regole = aspettaRisposta(m);
  if (m.lastFromMe || typeof giudizio?.rispondere !== 'boolean' || giudizio.rispondere === regole) return regole || (!m.lastFromMe && giudizio?.rispondere === true);
  if (giudizio.rispondere) return true;
  return giudizio.voto >= 2 && CHIEDE.test(testo(m));
}

// Punteggio e motivi. importanti = elenco di indirizzi o nomi scelti dall'utente.
// giudizio: il voto di Gemini { voto 0-3, perche }, se c'è. Pesa più delle regole, ma non le cancella.
export function priorita(m, importanti = [], oggi = new Date(), giudizio = null) {
  let punti = 0;
  const motivi = [];
  if (giudizio) { punti += (giudizio.voto - 1) * 3; if (giudizio.perche) motivi.push(giudizio.perche); }
  const t = testo(m);
  const chi = `${m.from} ${m.fromEmail}`.toLowerCase();
  if (importanti.some((p) => p && chi.includes(p.toLowerCase()))) { punti += 4; motivi.push('persona importante'); }
  const news = isNewsletter(m);
  const scad = news ? null : trovaScadenza(m, oggi); // "solo oggi" di una promozione non è una scadenza
  const parola = news ? null : URGENTI.find((k) => t.includes(k));
  // se il motivo di Gemini parla già della scadenza, non la ripeto
  const giaDetto = /scad|entro|oggi|domani/i.test(giudizio?.perche || '');
  if (scad && scad.getTime() === giorno(oggi).getTime()) { punti += 3; if (!giaDetto) motivi.push('scade oggi'); }
  else if (scad) { punti += 1; if (!giaDetto) motivi.push('ha una scadenza'); }
  // la parola urgente si mostra solo se non dice la stessa cosa della scadenza
  if (parola) { punti += 3; if (!(scad && /scad|entro/.test(parola))) motivi.unshift(`c'è scritto "${parola}"`); }
  if (m.labels.includes('STARRED')) { punti += 2; motivi.push('con stella'); }
  if (m.labels.includes('IMPORTANT')) { punti += 1; motivi.push('segnata come importante'); }
  if (serveRisposta(m, giudizio)) {
    const giorni = giorniDa(m, oggi);
    punti += 2 + Math.min(giorni, 3); // più aspetta, più sale
    motivi.push(giorni >= 1 ? `ti aspetta da ${giorni === 1 ? 'ieri' : giorni + ' giorni'}` : 'aspetta una risposta');
  }
  if (m.labels.includes('UNREAD')) punti += 1;
  if (news) { punti -= 4; motivi.push('newsletter o promozione'); }
  if (m.risposto) { punti -= 2; motivi.push('hai già risposto'); }
  return { punti, motivi };
}

export function riassunto(messaggi, importanti = [], oggi = new Date(), giudizi = {}) {
  const ordinati = messaggi
    .map((m) => ({ ...m, ...priorita(m, importanti, oggi, giudizi[m.id]) }))
    .sort((a, b) => b.punti - a.punti || b.date - a.date);
  return {
    arrivate: messaggi.length,
    nonLette: messaggi.filter((m) => m.labels.includes('UNREAD')).length,
    newsletter: messaggi.filter(isNewsletter).length,
    daRispondere: ordinati.filter((m) => serveRisposta(m, giudizi[m.id])),
    scadonoOggi: ordinati.filter((m) => !isNewsletter(m) && scadeOggi(m, oggi)),
    ordinati,
  };
}

// Attivita: mail con un verbo d'azione o una scadenza.
export function attivita(m, oggi = new Date()) {
  if (isNewsletter(m)) return null;
  const t = testo(m);
  const azione = AZIONI.find((k) => t.includes(k));
  const scad = trovaScadenza(m, oggi);
  if (!azione && !scad) return null;
  if (m.risposto && !(scad && scad >= giorno(oggi))) return null; // hai già risposto e non c'è una scadenza da ricordare
  const nome = m.from.split('<')[0].trim() || m.fromEmail;
  const giorni = scad ? Math.round((scad - giorno(oggi)) / 864e5) : null;
  const quando = scad ? (giorni === 0 ? ' entro oggi' : giorni === 1 ? ' entro domani'
    : ` entro ${scad.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'short' })}`) : '';
  return { id: m.id, testo: `${m.subject || 'Mail'} (${nome})${quando}`, scadenza: scad ? scad.getTime() : null };
}

// ---------- Risposte: tono, saluto e firma come li scriverebbe un adulto ----------
// shortcut: regole fisse sul testo della mail; un modello AI scriverebbe su misura (serve una chiave API a pagamento).
const PERSONALI = /@(gmail|googlemail|libero|hotmail|outlook|live|yahoo|icloud|me|virgilio|tiscali|alice|tim|fastwebnet|email|inwind)\./;
const ENTE = /\b(studio|srl|s\.r\.l|spa|s\.p\.a|scuola|ufficio|segreteria|servizio|servizi|assistenza|team|info|amministrazione|comune|banca|energia|officina|palestra|clinica|ospedale|agenzia|associazione|azienda|gruppo|group|staff|support)\b/i;
const LEI = /\b(gentile|egregi[oa]|spett|cordiali saluti|distinti saluti|la ringrazio|le scrivo|le chiedo|le invio|la prego|resto a disposizione|suo riscontro|vostro riscontro)\b/;
const AMICI = /\b(ciao|un abbraccio|baci|bacioni|a dopo)\b/;
const TU = /\b(ti |tuo|tua|puoi|fammi|sei |hai )/;

// 'lei' = formale, 'collega' = professionale con il tu, 'amico' = informale
export function registro(m, corpo = '') {
  const t = `${m.subject} ${m.snippet} ${corpo}`.toLowerCase();
  if (LEI.test(t)) return 'lei';
  if (AMICI.test(t)) return PERSONALI.test(m.fromEmail) ? 'amico' : 'collega';
  if (/\b(buongiorno|buonasera)\b/.test(t)) return TU.test(t) ? 'collega' : 'lei';
  if (!PERSONALI.test(m.fromEmail) || ENTE.test(m.from)) return 'lei';
  return 'amico';
}

// Nome della persona, vuoto se scrive un ufficio o un'azienda.
export function persona(m) {
  const n = m.from.split('<')[0].replace(/"/g, '').trim();
  if (!n || n.includes('@') || /\d/.test(n) || ENTE.test(n)) return { nome: '', completo: '' };
  return { nome: n.split(/\s+/)[0], completo: n };
}

const T = {
  invito: [
    ['Confermo', "La ringrazio per l'invito. Confermo la mia presenza.", "Grazie per l'invito, confermo la mia presenza.", "Grazie dell'invito, ci sono volentieri."],
    ['Non riesco', "La ringrazio per l'invito. Purtroppo in quella data ho già un impegno: sarebbe possibile individuare un'altra data?", "Grazie per l'invito. Purtroppo in quella data ho già un impegno: possiamo trovare un'altra data?", "Grazie, purtroppo quel giorno non riesco. Facciamo un'altra volta?"],
    ['Verifico e confermo', "La ringrazio per l'invito. Verifico i miei impegni e Le confermo la mia disponibilità entro domani.", "Grazie per l'invito. Verifico gli impegni e ti confermo entro domani.", 'Grazie, controllo gli impegni e ti faccio sapere entro domani.'],
  ],
  pagamento: [
    ['Provvedo', 'La ringrazio per la comunicazione. Provvederò entro la scadenza indicata.', "Grazie per l'avviso. Provvedo entro la scadenza.", 'Grazie per avermelo ricordato, ci penso io entro la scadenza.'],
    ['Chiedo più tempo', 'La ringrazio per la comunicazione. Le chiedo cortesemente se sia possibile posticipare la scadenza di qualche giorno.', "Grazie per l'avviso. Sarebbe possibile avere qualche giorno in più rispetto alla scadenza?", 'Grazie. Riesci a darmi qualche giorno in più?'],
    ['Già fatto', 'La ringrazio per la comunicazione. Ho già provveduto: resto a disposizione per eventuali verifiche.', 'Grazie, ho già provveduto. Fammi sapere se risulta tutto in ordine.', 'Grazie, ho già fatto. Dimmi se ti risulta tutto a posto.'],
  ],
  richiesta: [
    ['Me ne occupo', 'La ringrazio per la richiesta. Me ne occupo e Le invio un aggiornamento appena possibile.', 'Grazie, ho preso nota. Me ne occupo e ti aggiorno appena possibile.', 'Ricevuto, me ne occupo io e ti aggiorno.'],
    ['Chiedo dettagli', 'La ringrazio per la richiesta. Per procedere avrei bisogno di qualche dettaglio in più: potrebbe inviarmi le informazioni mancanti?', 'Grazie. Per procedere mi servono alcuni dettagli in più: puoi inviarmi le informazioni mancanti?', 'Ok, mi mandi qualche dettaglio in più così procedo?'],
    ['Ricevuto', 'Confermo di aver ricevuto la Sua comunicazione e La ringrazio.', 'Ricevuto, grazie.', 'Ricevuto, grazie.'],
  ],
  domanda: [
    ['Sì, va bene', 'La ringrazio per il messaggio. Le confermo che per me va bene.', 'Grazie per il messaggio. Per me va bene.', 'Sì, per me va bene.'],
    ['No, grazie', 'La ringrazio per la proposta. Al momento, purtroppo, non mi è possibile accettare.', 'Grazie per la proposta. Al momento, purtroppo, non riesco.', 'Grazie, ma per ora preferisco di no.'],
    ['Rispondo domani', 'La ringrazio per il messaggio. Approfondisco e Le rispondo entro domani.', 'Grazie per il messaggio. Approfondisco e ti rispondo entro domani.', 'Ho letto, ti rispondo con calma entro domani.'],
  ],
  altro: [
    ['Ringrazio', 'La ringrazio per la comunicazione.', 'Grazie per il messaggio.', 'Grazie del messaggio.'],
    ['Rispondo domani', 'La ringrazio per il messaggio. Approfondisco e Le rispondo entro domani.', 'Grazie per il messaggio. Approfondisco e ti rispondo entro domani.', 'Ho letto, ti rispondo con calma entro domani.'],
  ],
};
const COLONNA = { lei: 1, collega: 2, amico: 3 };

function categoria(m) {
  const t = testo(m);
  if (/riunione|incontro|appuntamento|meeting|call|cena|pranzo|festa|ci siete|venite|invito/.test(t)) return 'invito';
  if (/pagare|paga|bolletta|fattura|rinnov|scadenza|scade/.test(t)) return 'pagamento';
  if (AZIONI.some((k) => t.includes(k)) || trovaScadenza(m)) return 'richiesta';
  if (aspettaRisposta(m)) return 'domanda';
  return 'altro';
}

// Testo completo: saluto giusto per tono e ora, scuse se si risponde tardi, chiusura e firma.
export function componi(m, corpo, { tono, mioNome = '', ora = new Date() } = {}) {
  const h = ora.getHours();
  const p = persona(m);
  const saluto = h >= 5 && h < 18 ? 'Buongiorno' : 'Buonasera';
  const apertura = tono === 'lei' ? (p.completo ? `Gentile ${p.completo},` : `${saluto},`)
    : tono === 'collega' ? (p.nome ? `${saluto} ${p.nome},` : `${saluto},`)
    : (p.nome ? `Ciao ${p.nome},` : 'Ciao,');
  const tardi = m.date && ora - m.date > 3 * 864e5
    ? (tono === 'lei' ? 'Mi scuso per il ritardo nella risposta. ' : tono === 'collega' ? 'Scusa il ritardo nella risposta. ' : 'Scusa se ti rispondo solo ora. ')
    : '';
  const chiusura = tono === 'lei' ? 'Cordiali saluti,' : tono === 'collega' ? (h >= 5 && h < 18 ? 'Buona giornata,' : 'Buona serata,') : 'A presto,';
  return `${apertura}\n\n${tardi}${corpo}\n\n${chiusura}${mioNome ? '\n' + mioNome : ''}`;
}

export function suggerimenti(m, { tono, mioNome = '', ora = new Date(), corpo = '' } = {}) {
  if (isNewsletter(m)) return [];
  const t = tono || registro(m, corpo);
  return T[categoria(m)].map((r) => ({ etichetta: r[0], testo: componi(m, r[COLONNA[t]], { tono: t, mioNome, ora }) }));
}

export function bozza(m, opzioni = {}) {
  return suggerimenti(m, opzioni)[0]?.testo || '';
}

// Una mail di lavoro scritta di notte è meglio inviarla al mattino.
export function consiglioOrario(tono, ora = new Date()) {
  const h = ora.getHours();
  if (tono === 'amico' || (h >= 7 && h < 21)) return '';
  return `Sono le ${ora.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}: per una mail di lavoro è meglio inviarla domattina.`;
}

// Indirizzi in copia nella risposta: chi era in A e Cc, tranne me e chi ha scritto.
export function altriDestinatari(m, mia) {
  const io = (mia || '').toLowerCase();
  const tutti = `${m.to || ''},${m.cc || ''}`.match(/[^\s<>,"';:]+@[^\s<>,"';:]+\.[a-z]{2,}/gi) || [];
  return [...new Set(tutti.map((x) => x.toLowerCase()))].filter((x) => x !== io && x !== m.fromEmail);
}

// ---------- Corpo della mail: testo semplice, oppure testo + HTML con la firma ricca ----------
export const b64 = (s) => { let bin = ''; new TextEncoder().encode(s).forEach((c) => (bin += String.fromCharCode(c))); return btoa(bin); };
const righe76 = (s) => s.replace(/.{1,76}/g, '$&\r\n').trimEnd();
const escHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// firmaHtml: la firma di Gmail (già pulita). immagine: { tipo: 'image/png', dati: base64 }.
// La firma ricca si usa solo se il testo finisce ancora con la firma: se l'utente l'ha tolta, parte il testo così com'è.
export function corpoMime(testo, { firma = '', firmaHtml = '', immagine = null } = {}) {
  const f = firma.trim(), t = testo.trimEnd();
  const semplice = ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', righe76(b64(testo))];
  if (!(firmaHtml || immagine) || !f || !t.endsWith(f)) return semplice;
  const prima = escHtml(t.slice(0, -f.length)).replace(/\n/g, '<br>');
  const img = immagine ? '<br><img src="cid:firma-pilu" alt="" style="max-width:240px;max-height:96px">' : '';
  const html = `<div dir="ltr">${prima}${firmaHtml || escHtml(f).replace(/\n/g, '<br>')}${img}</div>`;
  const id = Math.random().toString(36).slice(2, 12);
  const alt = [`Content-Type: multipart/alternative; boundary="alt-${id}"`, '',
    `--alt-${id}`, ...semplice, `--alt-${id}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', righe76(b64(html)), `--alt-${id}--`];
  if (!immagine) return alt;
  const est = immagine.tipo.split('/')[1] === 'jpeg' ? 'jpg' : immagine.tipo.split('/')[1];
  return [`Content-Type: multipart/related; boundary="rel-${id}"`, '', `--rel-${id}`, ...alt, `--rel-${id}`,
    `Content-Type: ${immagine.tipo}; name="firma.${est}"`, 'Content-Transfer-Encoding: base64', 'Content-ID: <firma-pilu>',
    `Content-Disposition: inline; filename="firma.${est}"`, '', righe76(immagine.dati), `--rel-${id}--`];
}

// ---------- Mail finite fuori posto (spam, o archiviate da un filtro senza passare da Posta in arrivo) ----------
// Torna il motivo per cui serve, o null. noti = indirizzi di chi ti scrive o a cui scrivi.
// Nello spam basta il contenuto? No: phishing e truffe imitano fatture e scadenze, quindi lì conta solo un mittente conosciuto.
export function serveFuoriPosto(m, { noti = [], importanti = [], oggi = new Date() } = {}) {
  const email = (m.fromEmail || '').toLowerCase(), dominio = email.split('@')[1] || '';
  const chi = `${m.from} ${email}`.toLowerCase();
  if (importanti.some((p) => p && chi.includes(p.toLowerCase()))) return 'è di una persona importante per te';
  if (noti.includes(email)) return 'è di una persona con cui ti scrivi';
  if (dominio && !PERSONALI.test(email) && noti.some((n) => n.endsWith('@' + dominio))) return `viene da ${dominio}, con cui ti scrivi`;
  if (m.labels.includes('SPAM') || isNewsletter(m) || automatica(m)) return null;
  if (aspettaRisposta(m)) return 'aspetta una tua risposta';
  if (trovaScadenza(m, oggi)) return 'ha una scadenza';
  return null;
}

// ---------- "In breve": cose utili trovate nel testo di una mail ----------
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const accenti = (t) => t.replace(/\b(lune|marte|mercole|giove|vener)di\b/g, '$1dì');
const NUM = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?`;

// Giorno nominato in una frase (oggi, domani, giovedì, 28/12, 28 dicembre), o null.
function giornoIn(f, oggi) {
  const base = giorno(oggi);
  if (/\bdopodomani\b/.test(f)) return new Date(base.getTime() + 2 * 864e5);
  if (/\bdomani\b/.test(f)) return new Date(base.getTime() + 864e5);
  const s = f.match(/\b(domenica|lunedì|martedì|mercoledì|giovedì|venerdì|sabato)(?![a-zà-ù])/); // \b non vale dopo una lettera accentata
  if (s) return new Date(base.getTime() + (((GIORNI.indexOf(s[1]) - base.getDay() + 7) % 7) || 7) * 864e5);
  const d = f.match(/\b(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2,4}))?\b/) || f.match(new RegExp(String.raw`\b(\d{1,2})\s+(${MESI.join('|')})(?:\s+(\d{4}))?\b`));
  if (d) {
    const mese = isNaN(d[2]) ? MESI.indexOf(d[2]) : Number(d[2]) - 1;
    const anno = d[3] ? Number(d[3].length === 2 ? '20' + d[3] : d[3]) : base.getFullYear();
    const data = new Date(anno, mese, Number(d[1]));
    if (isNaN(data) || mese < 0 || mese > 11 || Number(d[1]) > 31) return null;
    if (!d[3] && data < base) data.setFullYear(anno + 1);
    return data;
  }
  if (/\b(oggi|stasera|stamattina)\b/.test(f)) return base;
  return null;
}

// Appuntamento: un giorno e un'ora nella stessa frase ("giovedì alle 15", "domani dalle 8 alle 18").
export function trovaAppuntamento(testoMail, oggi = new Date()) {
  for (const f of accenti(testoMail.toLowerCase()).split(/[\n!?;]|\.(?!\d)/)) {
    const o = f.match(/\b(?:alle|ore|dalle)\s+(?:ore\s+)?(\d{1,2})(?:[:.](\d{2}))?(?!\d|\s*(?:€|euro|%|giorni|minuti))/);
    if (!o || Number(o[1]) > 23) continue;
    const g = giornoIn(f, oggi);
    if (!g) continue;
    const inizio = new Date(g.getFullYear(), g.getMonth(), g.getDate(), Number(o[1]), Number(o[2] || 0));
    const fino = f.match(/\bdalle\s+\d{1,2}(?:[:.]\d{2})?\s+alle\s+(\d{1,2})(?:[:.](\d{2}))?/);
    const fine = fino && Number(fino[1]) > Number(o[1]) ? new Date(inizio.getFullYear(), inizio.getMonth(), inizio.getDate(), Number(fino[1]), Number(fino[2] || 0)) : new Date(inizio.getTime() + 36e5);
    if (inizio < oggi - 36e5) continue; // già passato
    return { inizio, fine };
  }
  return null;
}

export function estrai(testoMail, oggi = new Date()) {
  const t = testoMail || '';
  const importi = [...new Set([...t.matchAll(new RegExp(String.raw`€\s?(${NUM})|(${NUM})\s?(?:€|euro\b|eur\b)`, 'gi'))]
    .map((x) => (x[1] || x[2]))
    .filter((n) => !/^0+(,0+)?$/.test(n))
    .map((n) => `${n.includes(',') ? n : n + ',00'} €`))].slice(0, 2);
  const ibanRe = /\bIT\s?\d{2}\s?[A-Z]\s?(?:\d\s?){10}(?:[0-9A-Z]\s?){11}[0-9A-Z]\b/;
  const iban = t.match(ibanRe)?.[0].replace(/\s/g, '') || null;
  const telefoni = [...new Set([...t.replace(ibanRe, ' ').matchAll(/(?<![\d\w/.,])(?:\+39[\s.]?)?(?:3\d{2}|0\d{1,3})(?:[\s.]?\d){6,8}(?![\d,])/g)]
    .map((x) => x[0].trim()).filter((x) => { const n = x.replace(/\D/g, '').replace(/^39(?=\d{9,})/, ''); return n.length >= 9 && n.length <= 11; }))].slice(0, 2);
  const codice = t.match(/\b(?:codice(?: di (?:verifica|accesso|conferma))?|code|otp|pin)\b[^\d\n]{0,25}?(\d{4,8})\b/i)?.[1] || null;
  const scadenza = trovaScadenza({ subject: '', snippet: t }, oggi);
  return { importi, telefoni, codice, iban, scadenza, appuntamento: trovaAppuntamento(t, oggi) };
}

// Sollecito gentile per una mail tua rimasta senza risposta.
const SOLLECITI = {
  lei: 'le scrivo per sapere se ha avuto modo di leggere la mia ultima mail. Resto in attesa di un suo riscontro.',
  collega: 'ti scrivo per sapere se hai avuto modo di leggere la mia ultima mail. Fammi sapere quando puoi.',
  amico: 'hai visto il mio messaggio? Fammi sapere quando riesci.',
};
export const sollecito = (m, { tono = 'collega', mioNome = '', ora = new Date() } = {}) =>
  componi({ ...m, date: ora.getTime() }, SOLLECITI[tono] || SOLLECITI.collega, { tono, mioNome, ora });

// ---------- Riassunto al volo: cosa vogliono e cosa devi fare ----------
const RICHIESTA = /\b(puoi|potresti|potrebbe|può|potete|mi mandi|mandami|inviami|mi invii|conferma|confermi|confermarmi|fammi sapere|mi fai sapere|mi faccia sapere|ti chiedo|le chiedo|vi chiedo|vorrei|chied\w*|richiest\w*|mi serve|ci serve|servirebbe|ricordati|devi|dovresti|deve|entro|attendo|aspetto)\b|\?/i;
const SALUTI = /^(ciao|buongiorno|buonasera|gentile|salve|caro|cara|egregio|spettabile)\b[^,.!?]*[,!]?\s*/i;
const frasi = (t) => t.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).map((f) => f.replace(SALUTI, '').trim()).filter((f) => f.length > 8);
const taglia = (f, n = 150) => (f.length > n ? f.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : f);
const quandoBreve = (d, oggi) => {
  const giorni = Math.round((giorno(d) - giorno(oggi)) / 864e5);
  return giorni === 0 ? 'oggi' : giorni === 1 ? 'domani' : giorni > 1 && giorni < 7 ? GIORNI[d.getDay()] : `il ${d.getDate()}/${d.getMonth() + 1}`;
};

export function riassuntoMail(m, corpo = '', oggi = new Date()) {
  const t = corpo || m.snippet || '';
  const nome = m.from.split('<')[0].replace(/"/g, '').trim() || m.fromEmail;
  const vogliono = frasi(t).filter((f) => RICHIESTA.test(f)).slice(0, 2).map((f) => taglia(f.charAt(0).toUpperCase() + f.slice(1)));
  const cosa = t.match(/\b(?:mandarmi|inviarmi|mandami|inviami|mi mandi|mi invii|mandarci|inviarci)\s+(?:entro\s+\S+\s+)?((?:il|lo|la|i|gli|le|un|una|l')\s?[^?.,;!\n]{2,45}?)(?=\s+(?:per|entro|così|cosi|appena|quando)\b|[?.,;!\n]|$)/i)?.[1];
  const e = estrai(`${m.subject}\n${t}`, oggi);
  const entro = e.scadenza ? ` entro ${quandoBreve(e.scadenza, oggi)}` : '';
  const tl = `${m.subject} ${t}`.toLowerCase();
  const chiede = aspettaRisposta({ ...m, snippet: t });
  let fare;
  if (isNewsletter(m)) fare = 'Niente: è una newsletter o una promozione';
  else if (m.risposto) fare = e.scadenza ? `Hai già risposto. Ricorda la scadenza${entro}` : 'Niente: hai già risposto';
  else if (e.importi.length && /pagar|bonific|fattur|bollett|rata|saldo|scad/.test(tl)) fare = `Pagare ${e.importi[0]}${entro}`;
  else if (e.appuntamento && /confermi|confermar|conferma|ci sei|ci siete|va bene/.test(tl)) fare = `Confermare l'appuntamento di ${quandoBreve(e.appuntamento.inizio, oggi)} alle ${e.appuntamento.inizio.getHours()}${e.appuntamento.inizio.getMinutes() ? ':' + String(e.appuntamento.inizio.getMinutes()).padStart(2, '0') : ''}`;
  else if (/preventivo/.test(tl) && chiede) fare = `Mandare il preventivo a ${nome}${entro}`;
  else if (cosa) fare = `Mandare ${cosa.trim()} a ${nome}${entro}`;
  else if (/ritir|passare a prendere|è pront|sono pront/.test(tl)) fare = `Passare a ritirare${entro}`;
  else if (/rinnov/.test(tl)) fare = `Decidere se rinnovare${entro}`;
  else if (chiede) fare = `Rispondere a ${nome}${entro}`;
  else if (e.scadenza) fare = `Ricordarti la scadenza: ${quandoBreve(e.scadenza, oggi)}`;
  else if (automatica(m)) fare = 'Niente: è un avviso automatico';
  else fare = 'Niente di urgente: è per informarti';
  return { vogliono, fare, urgente: !!e.scadenza && giorno(e.scadenza) <= giorno(oggi), daFare: !/^Niente/.test(fare) };
}

// ---------- Come rispondi: mail che chiedevano una risposta, quante ne hai date e quanto ci hai messo ----------
export function efficienza(messaggi) {
  const vere = messaggi.filter((m) => !isNewsletter(m) && !automatica(m));
  const risposte = vere.filter((m) => m.risposto);
  const inAttesa = vere.filter(aspettaRisposta).length;
  const chiedevano = risposte.length + inAttesa;
  const tempi = risposte.map((m) => m.tempo).filter((t) => t > 0).sort((a, b) => a - b);
  // mediana: una sola risposta lentissima non rovina la media
  const tempoMedio = tempi.length ? (tempi.length % 2 ? tempi[(tempi.length - 1) / 2] : (tempi[tempi.length / 2 - 1] + tempi[tempi.length / 2]) / 2) : null;
  const perc = chiedevano ? Math.round((risposte.length / chiedevano) * 100) : 0;
  // Voto da 0 a 100: conta di più rispondere (60%), poi la velocità (40%).
  const velocita = tempoMedio === null ? null : tempoMedio <= 36e5 ? 100 : tempoMedio <= 6 * 36e5 ? 85 : tempoMedio <= 864e5 ? 65 : tempoMedio <= 3 * 864e5 ? 40 : 15;
  const voto = chiedevano ? Math.round(velocita === null ? perc : perc * 0.6 + velocita * 0.4) : 0;
  const livello = voto >= 90 ? 'Campione della posta' : voto >= 75 ? 'Molto bravo' : voto >= 60 ? 'Bravo' : voto >= 40 ? 'Puoi fare meglio' : 'Hai parecchie mail arretrate';
  return { chiedevano, risposte: risposte.length, inAttesa, perc, tempoMedio, entroGiorno: tempi.filter((t) => t <= 864e5).length, voto, livello };
}

// Mail scritta in un'altra lingua? Conta le parole comuni italiane: se sono quasi assenti in un testo lungo, è straniera.
const PAROLE_IT = new Set('il lo la i gli le di del della che e è non per con un una sono ho hai ti mi ci si come anche grazie ciao buongiorno saluti questo questa ma più se da al alla nel nella'.split(' '));
export function straniera(t) {
  const parole = String(t || '').toLowerCase().match(/[a-zàèéìòù']+/g) || [];
  if (parole.length < 12) return false;
  return parole.filter((w) => PAROLE_IT.has(w)).length / parole.length < 0.06;
}
