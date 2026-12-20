// Outlook, Hotmail, Live e Microsoft 365 tramite Microsoft Graph.
// Trasforma le mail di Microsoft nella stessa forma che Pilù usa per Gmail, così il resto dell'app non cambia.
export const MS_SCOPE = 'openid profile offline_access User.Read Mail.ReadWrite Mail.Send';
export const MS_LOGIN = 'https://login.microsoftonline.com/common/oauth2/v2.0';
export const GRAPH = 'https://graph.microsoft.com/v1.0/me';

// Errori dell'accesso Microsoft (codici AADSTS): con gli account di lavoro spesso decide l'azienda.
// Il doppio controllo (codice, app Authenticator) si fa nella finestra di Microsoft: Pilù non lo vede e non lo salta.
export function erroreAccessoMs(errore = '', descrizione = '') {
  const codice = String(descrizione).match(/AADSTS(\d+)/)?.[1] || '';
  if (errore === 'access_denied' && !codice) return 'Hai annullato l\'accesso a Microsoft.';
  if (['90094', '90095', '65001'].includes(codice) || errore === 'consent_required') return 'La tua azienda chiede che un amministratore approvi Pilù. Nella finestra di Microsoft tocca «Richiedi approvazione», oppure chiedi al reparto informatico di approvare l\'app Pilù per il tuo account.';
  if (/^5300[0-4]$/.test(codice)) return 'La tua azienda permette di leggere la posta solo da dispositivi o app approvati. Prova dal computer di lavoro, oppure chiedi al reparto informatico se Pilù può essere aggiunta alle app permesse.';
  if (codice === '50105') return 'La tua azienda non ha dato a questo account il permesso di usare Pilù. Chiedi al reparto informatico di abilitarti.';
  if (codice === '50020') return 'Questo account non appartiene all\'azienda scelta. Riprova e scegli l\'account giusto.';
  if (['50076', '50079', '50158'].includes(codice) || errore === 'interaction_required') return 'Microsoft chiede il doppio controllo. Riprova e conferma con il codice o con l\'app Authenticator nella finestra di Microsoft.';
  if (['50053', '50057'].includes(codice)) return 'Microsoft ha bloccato o disattivato questo account. Sbloccalo dal sito di Microsoft o chiedi al reparto informatico.';
  if (['50126', '50034'].includes(codice)) return 'Indirizzo o password non giusti. Riprova nella finestra di Microsoft.';
  return 'Accesso non riuscito. Riprova.' + (codice ? ` (codice Microsoft ${codice})` : '');
}
const CAMPI = 'id,conversationId,from,sender,toRecipients,ccRecipients,replyTo,subject,bodyPreview,isRead,receivedDateTime,sentDateTime,internetMessageId,parentFolderId,flag,importance,webLink,internetMessageHeaders';

const indirizzo = (r) => {
  const a = r?.emailAddress;
  if (!a?.address) return '';
  return a.name && a.name.toLowerCase() !== a.address.toLowerCase() ? `${a.name} <${a.address}>` : a.address;
};

// cartelle: { inbox, sentitems, junkemail } -> id della cartella. Le etichette imitano quelle di Gmail.
export function daGraph(x, io, cartelle = {}) {
  const fromEmail = ((x.from || x.sender)?.emailAddress?.address || '').toLowerCase();
  const from = indirizzo(x.from || x.sender);
  const h = Object.fromEntries((x.internetMessageHeaders || []).map((y) => [y.name.toLowerCase(), y.value]));
  const dove = Object.keys(cartelle).find((k) => cartelle[k] === x.parentFolderId);
  const labels = [
    ...({ inbox: ['INBOX'], sentitems: ['SENT'], junkemail: ['SPAM'] }[dove] || []),
    ...(x.isRead === false ? ['UNREAD'] : []),
    ...(x.flag?.flagStatus === 'flagged' ? ['STARRED'] : []),
    ...(x.importance === 'high' ? ['IMPORTANT'] : []),
  ];
  return {
    id: x.id, threadId: x.conversationId, from, fromEmail, replyTo: x.replyTo?.length ? indirizzo(x.replyTo[0]) : from,
    to: (x.toRecipients || []).map(indirizzo).join(', '), cc: (x.ccRecipients || []).map(indirizzo).join(', '),
    subject: x.subject || '', snippet: x.bodyPreview || '', labels,
    date: Date.parse(x.receivedDateTime || x.sentDateTime) || 0, unsubscribe: h['list-unsubscribe'] || '',
    messageId: x.internetMessageId || '', lastFromMe: fromEmail === io, link: x.webLink || '',
  };
}

// Traduce le ricerche "alla Gmail" che usa Pilù (in:inbox newer_than:7d ...). null = in Outlook non esiste.
export function richiestaGraph(q, quante, ora = Date.now()) {
  if (/^-in:inbox/.test(q.trim())) return null; // mail fuori da tutte le cartelle: concetto solo di Gmail
  const cartella = /(^|\s)in:archive\b/.test(q) ? 'archive' : /(^|\s)in:sent\b/.test(q) ? 'sentitems' : /(^|\s)in:spam\b/.test(q) ? 'junkemail' : /(^|\s)in:inbox\b/.test(q) ? 'inbox' : '';
  const giorni = (k) => Number(q.match(new RegExp(`${k}:(\\d+)d`))?.[1] || 0);
  const testo = q.replace(/(^|\s)-?(in|is|newer_than|older_than):\S+/g, ' ').replace(/\s+/g, ' ').trim();
  const p = { $top: String(quante), $select: CAMPI };
  if (testo) p.$search = `"${testo.replace(/["\\]/g, '')}"`;
  else {
    const campo = cartella === 'sentitems' ? 'sentDateTime' : 'receivedDateTime';
    const quando = (g) => new Date(ora - g * 864e5).toISOString();
    // Graph vuole il campo dell'ordine anche nel filtro, per primo
    const f = [`${campo} ge ${quando(giorni('newer_than') || 3650)}`];
    if (giorni('older_than')) f.push(`${campo} lt ${quando(giorni('older_than'))}`);
    if (/(^|\s)is:unread\b/.test(q)) f.push('isRead eq false');
    p.$filter = f.join(' and ');
    p.$orderby = `${campo} desc`;
  }
  // encodeURIComponent e non URLSearchParams: Graph non legge il "+" come spazio
  return `${cartella ? `/mailFolders/${cartella}` : ''}/messages?${Object.entries(p).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}

// Le azioni che Pilù fa con le etichette di Gmail, tradotte in chiamate Graph: [percorso, opzioni].
export function azioniGraph(id, { addLabelIds = [], removeLabelIds = [] }) {
  const a = [];
  const sposta = (dove) => a.push([`/messages/${id}/move`, { method: 'POST', body: JSON.stringify({ destinationId: dove }) }]);
  if (removeLabelIds.includes('UNREAD')) a.push([`/messages/${id}`, { method: 'PATCH', body: JSON.stringify({ isRead: true }) }]);
  if (addLabelIds.includes('INBOX')) sposta('inbox');
  else if (removeLabelIds.includes('INBOX')) sposta('archive');
  return a;
}

// Graph accetta la mail in formato MIME, ma in base64 normale (Gmail la vuole "url-safe" e senza "=").
export const mimePerGraph = (raw) => { const s = raw.replace(/-/g, '+').replace(/_/g, '/'); return s + '='.repeat((4 - (s.length % 4)) % 4); };

// PKCE: il codice che arriva dalla finestra di Microsoft vale solo con questa chiave, che resta qui.
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const casuale = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
export const sfida = async (v) => b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
