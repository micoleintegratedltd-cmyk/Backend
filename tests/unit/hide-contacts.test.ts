import { describe, expect, it } from 'vitest';
import { hideContacts } from '../../src/modules/messaging/index.js';

describe('hideContacts', () => {
  it.each([
    ['Call me on 0803 123 4567', 'Call me on [contact hidden]'],
    ['My number is +2348031234567.', 'My number is [contact hidden].'],
    ['08031234567', '[contact hidden]'],
    ['Email seun.badmus@gmail.com', 'Email [contact hidden]'],
    ['Chat me here https://wa.me/2348031234567', 'Chat me here [contact hidden]'],
    // Numbers written out in words, alone or mixed with digits.
    ['zero eight zero three one two three four five six seven', '[contact hidden]'],
    ['Call 0803 one two three four five six seven', 'Call [contact hidden]'],
    ['oh eight one, double two, three four, triple five, six', '[contact hidden]'],
    ['Zero-Seven-Zero 1234 5678 thanks', '[contact hidden] thanks'],
    // Social media handles and profile links.
    ['Follow me @kemi_builds for pictures', 'Follow me [contact hidden] for pictures'],
    ['My IG: kemi.builds', 'My IG: [contact hidden]'],
    ['my instagram is kemibuilds', 'my instagram is [contact hidden]'],
    ['telegram - @kemi', 'telegram - [contact hidden]'],
    ['See instagram.com/kemibuilds', 'See [contact hidden]'],
    ['https://www.facebook.com/kemi.adebayo.9 has my work', '[contact hidden] has my work'],
    ['DM t.me/kemibuilds', 'DM [contact hidden]'],
    ['tiktok.com/@kemibuilds', '[contact hidden]'],
  ])('hides %j', (input, expected) => {
    expect(hideContacts(input)).toEqual({ text: expected, hidden: true });
  });

  it.each([
    'The quote is ₦25,000 for 2 days',
    'Come at 10:30 on 19/12/2026',
    'Order 3 x 1/2 inch pipes',
    'I need two or three cleaners on one floor',
    'Come o, I dey wait. One or two hours is fine',
    'The fb is fine, no wahala',
    'Pay @ the gate, the price is one hundred and fifty thousand',
    'Five rooms, two toilets, one kitchen and one store',
  ])('leaves %j alone', (input) => {
    expect(hideContacts(input)).toEqual({ text: input, hidden: false });
  });
});
