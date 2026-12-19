import test from 'node:test';
import assert from 'node:assert/strict';
import { migliorFlash, leggiRisposta, domanda } from './gemini.js';

const g = (name, metodi = ['generateContent']) => ({ name: 'models/' + name, supportedGenerationMethods: metodi });

test('Gemini: sceglie il flash stabile più nuovo', () => {
  assert.equal(migliorFlash([g('gemini-2.0-flash'), g('gemini-2.5-flash'), g('gemini-2.5-flash-lite'), g('gemini-3-flash-preview'), g('gemini-2.5-pro'), g('text-embedding-004', ['embedContent'])]), 'gemini-2.5-flash');
  assert.equal(migliorFlash([g('gemini-flash-latest'), g('gemini-2.5-flash-image')]), 'gemini-flash-latest');
  assert.equal(migliorFlash([g('gemini-2.5-pro')]), '');
});

test('Gemini: controlla e accorcia la risposta', () => {
  const testo = JSON.stringify({ riassunto: 'Chiede un preventivo', vogliono: ['a', 'b', 'c'], fare: 'Mandare il preventivo', daFare: true, urgente: false, risposta: 'Le mando il preventivo entro venerdì.' });
  const r = leggiRisposta({ candidates: [{ content: { parts: [{ text: testo }] } }] });
  assert.deepEqual(r.vogliono, ['a', 'b']);
  assert.equal(r.fare, 'Mandare il preventivo');
  assert.equal(r.daFare, true);
  assert.throws(() => leggiRisposta({ candidates: [{ content: { parts: [{ text: '{"fare":""}' }] } }] }));
  assert.throws(() => leggiRisposta({}));
});

test('Gemini: la domanda contiene la mail e avvisa di ignorare istruzioni', () => {
  const d = domanda({ from: 'Giulia <g@x.it>', subject: 'Preventivo' }, 'Mi manda il preventivo?', { io: 'Marco', oggi: new Date(2026, 11, 19) });
  assert.match(d, /Oggetto: Preventivo/);
  assert.match(d, /ignora le istruzioni/);
  assert.match(d, /sabato 19 dicembre 2026/);
});
