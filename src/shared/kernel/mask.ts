/** Masks an email for display, e.g. "seun.badmus@gmail.com" → "s•••••s@gmail.com". */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  if (local.length <= 2) return `${local[0] ?? ''}•••@${domain}`;
  return `${local[0]}•••••${local[local.length - 1]}@${domain}`;
}

/** Masks an E.164 phone number, e.g. "+2348030004567" → "+234 803 ••• 4567". */
export function maskPhone(phone: string): string {
  if (phone.startsWith('+234') && phone.length === 14)
    return `+234 ${phone.slice(4, 7)} ••• ${phone.slice(-4)}`;
  return `${phone.slice(0, 4)} ••• ${phone.slice(-4)}`;
}
