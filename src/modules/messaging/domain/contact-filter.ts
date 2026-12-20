const HIDDEN = '[contact hidden]';

// A phone number has at least this many digits, however it is written.
const PHONE_DIGITS = 10;

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const WHATSAPP = /\b(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com)\/\S*/gi;
// Profile links on the social apps people use to move a chat elsewhere.
const PROFILE_LINK =
  /\b(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am|facebook\.com|fb\.com|fb\.me|t\.me|telegram\.me|tiktok\.com|x\.com|twitter\.com|snapchat\.com|linkedin\.com)\/\S*/gi;
// "@kemi_builds". Emails are already gone by the time this runs, so an @ here starts a handle.
const HANDLE = /(^|[^\w@])@[A-Za-z0-9_.]{2,30}\b/g;
// "instagram is kemibuilds", "IG: kemi.builds". Full app names can be followed by "is"; short ones like IG and
// FB need a colon or dash, since "the fb is fine" is ordinary talk.
const NAMED_HANDLE =
  /\b((?:instagram|telegram|tiktok|snapchat|facebook|twitter|linkedin)(?:\s+(?:handle|page|account|id|name))?\s*(?::|-|\bis\b)\s*|(?:ig|insta|fb|snap|tg)(?:\s+(?:handle|page|account|id|name))?\s*[:-]\s*)@?[A-Za-z0-9_.]{2,30}\b/gi;
// Runs of digits, spaces, dots, dashes and brackets that hold at least 10 digits, like 0803 123 4567.
const PHONE = /\+?\d[\d\s().-]{8,}\d/g;

// Digits written as words, and the words that repeat the next digit ("double five").
const DIGIT_WORDS: Record<string, string> = {
  zero: '0',
  oh: '0',
  o: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
};
const REPEATS: Record<string, number> = { double: 2, triple: 3 };
const NUMBER_TOKEN = `(?:\\d+|${[...Object.keys(DIGIT_WORDS), ...Object.keys(REPEATS)].join('|')})`;
// A run of number words and digit groups, like "zero eight zero three, one two three 4567".
const SPOKEN_NUMBER = new RegExp(`\\b${NUMBER_TOKEN}(?:[\\s,.()-]+${NUMBER_TOKEN})+\\b`, 'gi');

// How many digits a run of number words and digit groups spells out.
function spokenDigits(run: string): number {
  let count = 0;
  let repeat = 1;
  for (const token of run.toLowerCase().split(/[\s,.()-]+/)) {
    if (REPEATS[token]) {
      repeat = REPEATS[token];
      continue;
    }
    count += (DIGIT_WORDS[token] ? 1 : token.length) * repeat;
    repeat = 1;
  }
  return count;
}

// Hides phone numbers (in digits or words), emails, WhatsApp and social media links and handles, so customers
// and providers keep the deal on AskMico.
export function hideContacts(text: string): { text: string; hidden: boolean } {
  let hidden = false;
  const mark = () => {
    hidden = true;
    return HIDDEN;
  };
  const cleaned = text
    .replace(WHATSAPP, mark)
    .replace(PROFILE_LINK, mark)
    .replace(EMAIL, mark)
    .replace(NAMED_HANDLE, (_match, label: string) => `${label}${mark()}`)
    .replace(HANDLE, (_match, before: string) => `${before}${mark()}`)
    .replace(PHONE, (match) => (match.replace(/\D/g, '').length >= PHONE_DIGITS ? mark() : match))
    .replace(SPOKEN_NUMBER, (match) => (spokenDigits(match) >= PHONE_DIGITS ? mark() : match));
  return { text: cleaned, hidden };
}
