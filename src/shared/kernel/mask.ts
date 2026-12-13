// Hides most of an email for display, like "seun.badmus@gmail.com" → "s•••••s@gmail.com".
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  if (local.length <= 2) return `${local[0] ?? ''}•••@${domain}`;
  return `${local[0]}•••••${local[local.length - 1]}@${domain}`;
}

// Shortens a name for someone who hasn't been hired yet, like "Folake Adeyemi" → "Folake A****".
export function maskName(fullName: string): string {
  const [first = '', ...rest] = fullName.trim().split(/\s+/);
  const last = rest.at(-1);
  return last ? `${first} ${last[0]!.toUpperCase()}****` : first;
}

// Just the first name, for people already working together, like "Folake Adeyemi" → "Folake".
export const firstName = (fullName: string): string => fullName.trim().split(/\s+/)[0] ?? '';

// Hides the middle of an E.164 phone number, like "+2348030004567" → "+234 803 ••• 4567".
export function maskPhone(phone: string): string {
  if (phone.startsWith('+234') && phone.length === 14)
    return `+234 ${phone.slice(4, 7)} ••• ${phone.slice(-4)}`;
  return `${phone.slice(0, 4)} ••• ${phone.slice(-4)}`;
}
