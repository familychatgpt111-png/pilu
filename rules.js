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
const automatica = (m) => /no-?reply|do-?not-?reply|notific|mailer-daemon/.test(m.fromEmail || '');
// Giorni interi passati dalla mail (0 = oggi). Mail senza data valida: 0.
export const giorniDa = (m, oggi = new Date()) => (m.date > 0 ? Math.max(0, Math.round((giorno(oggi) - giorno(new Date(m.date))) / 864e5)) : 0);
export const aspettaRisposta = (m) => !m.lastFromMe && !isNewsletter(m) && !automatica(m) && DOMANDE.some((k) => testo(m).includes(k));

// Punteggio e motivi. importanti = elenco di indirizzi o nomi scelti dall'utente.
export function priorita(m, importanti = [], oggi = new Date()) {
  let punti = 0;
  const motivi = [];
  const t = testo(m);
  const chi = `${m.from} ${m.fromEmail}`.toLowerCase();
  if (importanti.some((p) => p && chi.includes(p.toLowerCase()))) { punti += 4; motivi.push('persona importante'); }
  const news = isNewsletter(m);
  const scad = news ? null : trovaScadenza(m, oggi); // "solo oggi" di una promozione non è una scadenza
  const parola = news ? null : URGENTI.find((k) => t.includes(k));
  if (scad && scad.getTime() === giorno(oggi).getTime()) { punti += 3; motivi.push('scade oggi'); }
  else if (scad) { punti += 1; motivi.push('ha una scadenza'); }
  // la parola urgente si mostra solo se non dice la stessa cosa della scadenza
  if (parola) { punti += 3; if (!(scad && /scad|entro/.test(parola))) motivi.unshift(`c'è scritto "${parola}"`); }
  if (m.labels.includes('STARRED')) { punti += 2; motivi.push('con stella'); }
  if (m.labels.includes('IMPORTANT')) { punti += 1; motivi.push('Gmail la segna importante'); }
  if (aspettaRisposta(m)) {
    const giorni = giorniDa(m, oggi);
    punti += 2 + Math.min(giorni, 3); // più aspetta, più sale
    motivi.push(giorni >= 1 ? `ti aspetta da ${giorni === 1 ? 'ieri' : giorni + ' giorni'}` : 'aspetta una risposta');
  }
  if (m.labels.includes('UNREAD')) punti += 1;
  if (news) { punti -= 4; motivi.push('newsletter o promozione'); }
  if (m.risposto) { punti -= 2; motivi.push('hai già risposto'); }
  return { punti, motivi };
}

export function riassunto(messaggi, importanti = [], oggi = new Date()) {
  const ordinati = messaggi
    .map((m) => ({ ...m, ...priorita(m, importanti, oggi) }))
    .sort((a, b) => b.punti - a.punti || b.date - a.date);
  return {
    arrivate: messaggi.length,
    nonLette: messaggi.filter((m) => m.labels.includes('UNREAD')).length,
    newsletter: messaggi.filter(isNewsletter).length,
    daRispondere: ordinati.filter(aspettaRisposta),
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
