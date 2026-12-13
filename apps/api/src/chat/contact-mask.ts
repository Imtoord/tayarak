/**
 * Contact details do not travel through a chat.
 *
 * A phone number typed into a conversation is how a deal leaves the platform: the order, the record and the
 * protection all stop at that message. Rather than dropping the message, the number is replaced with a marker
 * and the sender is told it was hidden, so nobody sits waiting for an answer to something that never arrived.
 *
 * Deliberately blunt: an Egyptian mobile in any of the shapes people write it, any run of nine or more digits,
 * and anything that looks like an email or a messaging handle.
 */
const MARK = '•••';

const patterns: { re: RegExp; label: 'phone' | 'email' | 'handle' }[] = [
  // +20 10 1234 5678, 0020 10 ..., 010 1234 5678, 0101-234-5678, and the same with spaces or dots.
  { re: /(?:\+?20|0020)?[\s.-]?0?1[0125][\s.-]?\d{3,4}[\s.-]?\d{4}\b/g, label: 'phone' },
  // Any other run of nine or more digits, however it is spaced.
  { re: /\d(?:[\s.-]?\d){8,}/g, label: 'phone' },
  { re: /[\w.+-]+@[\w-]+\.[\w.-]+/g, label: 'email' },
  { re: /(?:t\.me|wa\.me|telegram|whatsapp)\s*[:/]?\s*\S+/gi, label: 'handle' },
];

export type Masked = { text: string; hidden: ('phone' | 'email' | 'handle')[] };

/** Arabic-Indic and Persian digits, folded to the digits the phone patterns understand. */
const foldDigits = (message: string) => message
  .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
  .replace(/[\u06f0-\u06f9]/g, d => String(d.charCodeAt(0) - 0x06f0));

/** A number spelled out in words: eight or more of them in a row is a phone number, a dose is one or two. */
const numberWords = ['صفر', 'واحد', 'اتنين', 'اثنين', 'تلاتة', 'ثلاثة', 'أربعة', 'اربعة', 'خمسة', 'ستة', 'سبعة', 'تمانية', 'ثمانية', 'تسعة'];
const spelledSep = '[\\s،,.\\-]+';
const spelled = new RegExp(`(?:${numberWords.join('|')})(?:${spelledSep}(?:${numberWords.join('|')})){7,}`, 'g');

/** The message with every contact detail replaced, and which kinds were found. */
export function maskContacts(message: string): Masked {
  const hidden = new Set<'phone' | 'email' | 'handle'>();
  // Fold the digits first so ٠١٠١٢٣٤٥٦٧٨ is caught by the same patterns as 01012345678.
  let text = foldDigits(message);
  // A number written out in words is still a phone number.
  text = text.replace(spelled, () => {
    hidden.add('phone');
    return MARK;
  });
  for (const { re, label } of patterns) {
    text = text.replace(re, match => {
      hidden.add(label);
      return MARK;
    });
  }
  return { text: text.replace(new RegExp(`(?:${MARK}\\s*){2,}`, 'g'), MARK), hidden: [...hidden] };
}

/** What the sender is told, in the language the app speaks. */
export function maskNotice(hidden: ('phone' | 'email' | 'handle')[]): string | null {
  if (!hidden.length) return null;
  if (hidden.includes('phone')) return 'رقم الموبايل اتشال من الرسالة. كل التواصل والدفع بيمشوا من هنا.';
  if (hidden.includes('email')) return 'الإيميل اتشال من الرسالة. كل التواصل بيمشي من هنا.';
  return 'وسيلة التواصل اتشالت من الرسالة. كل التواصل بيمشي من هنا.';
}
