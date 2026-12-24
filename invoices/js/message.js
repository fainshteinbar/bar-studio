// The words of a message to a client, in the language of the document. Bar reads it, changes it and sends it himself.
// Bank details are never put in the message: they are in the document.
import { money, date } from './format.js';

const sum = (v, c) => money(v, c).replace(/\.00$/, '');
const NAMES = {
  he: { quote: 'הצעת המחיר', invoice: 'החשבון', receipt: 'הקבלה', credit_note: 'הודעת הזיכוי' },
  en: { quote: 'the quote', invoice: 'the invoice', receipt: 'the receipt', credit_note: 'the credit note' },
};
// "דנה לוי" -> "דנה"; "ד״ר כהן" stays whole.
const first = (contact) => { const c = String(contact || '').trim(); return /["'״׳.]/.test(c) ? c : c.split(/\s+/)[0]; };

function he(doc, { purpose, tone, balance }) {
  const hi = first(doc.snapshot?.client?.contact);
  const open = hi ? `היי ${hi},` : 'היי,';
  const bank = doc.snapshot?.payment_details_he || (doc.lang === 'both' && doc.snapshot?.payment_details_en) ? '\nפרטי התשלום מופיעים בחשבון.' : '';
  if (purpose === 'reminder') {
    const due = doc.due_date ? date(doc.due_date) : '';
    return tone === 'firm'
      ? `${open}\nחשבון ${doc.number} עדיין פתוח${due ? `, ומועד התשלום היה ${due}` : ''}.\nנשאר לתשלום: ${sum(balance, doc.currency)}.${bank}\nמתי אפשר לצפות לתשלום?\nתודה, בר`
      : `${open}\nתזכורת קטנה לגבי חשבון ${doc.number}${due ? `, לתשלום עד ${due}` : ''}.\nנשאר לתשלום: ${sum(balance, doc.currency)}.${bank}\nאם התשלום כבר בדרך, אפשר להתעלם מההודעה.\nתודה, בר`;
  }
  const what = `${NAMES.he[doc.kind]} ${doc.number}${doc.revision > 1 ? `, גרסה ${doc.revision}` : ''}`;
  const more = {
    quote: `סכום: ${sum(doc.amount, doc.currency)}.${doc.valid_until ? `\nההצעה בתוקף עד ${date(doc.valid_until)}.` : ''}\nאם הכול מתאים, אפשר לאשר כאן בתשובה.`,
    invoice: `לתשלום: ${sum(doc.amount, doc.currency)}${doc.due_date ? `, עד ${date(doc.due_date)}` : ''}.${bank}`,
    receipt: `התקבל: ${sum(doc.amount, doc.currency)}.`,
    credit_note: `סכום הזיכוי: ${sum(doc.amount, doc.currency)}.`,
  }[doc.kind];
  return `${open}\nמצורפת ${what}.\n${more}\nתודה, בר`.replace('מצורפת החשבון', 'מצורף החשבון');
}

function en(doc, { purpose, tone, balance }) {
  const hi = first(doc.snapshot?.client?.contact);
  const open = hi ? `Hi ${hi},` : 'Hi,';
  const bank = doc.snapshot?.payment_details_en ? '\nThe payment details are in the invoice.' : '';
  if (purpose === 'reminder') {
    const due = doc.due_date ? date(doc.due_date) : '';
    return tone === 'firm'
      ? `${open}\nInvoice ${doc.number} is still open${due ? `. It was due on ${due}` : ''}.\nLeft to pay: ${sum(balance, doc.currency)}.${bank}\nWhen can I expect the payment?\nThank you, Bar`
      : `${open}\nA small reminder about invoice ${doc.number}${due ? `, due on ${due}` : ''}.\nLeft to pay: ${sum(balance, doc.currency)}.${bank}\nIf the payment is already on its way, please ignore this message.\nThank you, Bar`;
  }
  const what = `${NAMES.en[doc.kind]} ${doc.number}${doc.revision > 1 ? `, version ${doc.revision}` : ''}`;
  const more = {
    quote: `Total: ${sum(doc.amount, doc.currency)}.${doc.valid_until ? `\nThe quote is valid until ${date(doc.valid_until)}.` : ''}\nIf everything looks right, you can approve it by replying here.`,
    invoice: `To pay: ${sum(doc.amount, doc.currency)}${doc.due_date ? `, by ${date(doc.due_date)}` : ''}.${bank}`,
    receipt: `Received: ${sum(doc.amount, doc.currency)}.`,
    credit_note: `Credited: ${sum(doc.amount, doc.currency)}.`,
  }[doc.kind];
  return `${open}\nAttached is ${what}.\n${more}\nThank you, Bar`;
}

export function messageText(doc, opts) {
  const o = { tone: 'gentle', ...opts };
  return doc.lang === 'en' ? en(doc, o) : doc.lang === 'both' ? `${he(doc, o)}\n\n${en(doc, o)}` : he(doc, o);
}
export function messageSubject(doc, { purpose }) {
  const k = { he: { quote: 'הצעת מחיר', invoice: 'חשבון', receipt: 'קבלה', credit_note: 'הודעת זיכוי' }, en: { quote: 'Quote', invoice: 'Invoice', receipt: 'Receipt', credit_note: 'Credit note' } };
  return doc.lang === 'en' ? `${purpose === 'reminder' ? 'Reminder: ' : ''}${k.en[doc.kind]} ${doc.number} · bfain.studio`
    : `${purpose === 'reminder' ? 'תזכורת: ' : ''}${k.he[doc.kind]} ${doc.number} · bfain.studio`;
}
// "050-123-4567" -> 972501234567; "+66 81 234 5678" -> 66812345678; anything too short -> ''.
export function waNumber(phone) {
  const raw = String(phone || '').trim();
  let s = raw.replace(/\D/g, '');
  if (!raw.startsWith('+')) { if (s.startsWith('00')) s = s.slice(2); else if (s.startsWith('0')) s = `972${s.slice(1)}`; }
  return s.length >= 9 && s.length <= 15 ? s : '';
}
export const waLink = (phone, text) => `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;
export const mailLink = (email, subject, text) => `mailto:${encodeURIComponent(String(email || '').trim()).replace('%40', '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text.replace(/\n/g, '\r\n'))}`;
