import { describe, expect, it } from 'vitest';
import { hideContacts } from '../../src/modules/messaging/index.js';

describe('hideContacts', () => {
  it.each([
    ['Call me on 0803 123 4567', 'Call me on [contact hidden]'],
    ['My number is +2348031234567.', 'My number is [contact hidden].'],
    ['08031234567', '[contact hidden]'],
    ['Email seun.badmus@gmail.com', 'Email [contact hidden]'],
    ['Chat me here https://wa.me/2348031234567', 'Chat me here [contact hidden]'],
  ])('hides %j', (input, expected) => {
    expect(hideContacts(input)).toEqual({ text: expected, hidden: true });
  });

  it.each(['The quote is ₦25,000 for 2 days', 'Come at 10:30 on 19/12/2026', 'Order 3 x 1/2 inch pipes'])(
    'leaves %j alone',
    (input) => {
      expect(hideContacts(input)).toEqual({ text: input, hidden: false });
    },
  );
});
