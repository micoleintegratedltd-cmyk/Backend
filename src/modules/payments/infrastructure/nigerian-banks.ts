import type { Bank } from '../application/ports.js';

// NIBSS Instant Payment codes for the banks most customers use. We fall back to this list when Payaza's
// bank list is unavailable, which happens in its test mode.
export const NIGERIAN_BANKS: Bank[] = [
  { code: '000014', name: 'Access Bank' },
  { code: '000010', name: 'Ecobank' },
  { code: '000007', name: 'Fidelity Bank' },
  { code: '000016', name: 'First Bank' },
  { code: '000003', name: 'FCMB' },
  { code: '000013', name: 'GTBank' },
  { code: '000002', name: 'Keystone Bank' },
  { code: '090267', name: 'Kuda' },
  { code: '090405', name: 'Moniepoint' },
  { code: '100004', name: 'OPay' },
  { code: '100033', name: 'PalmPay' },
  { code: '000008', name: 'Polaris Bank' },
  { code: '000023', name: 'Providus Bank' },
  { code: '000012', name: 'Stanbic IBTC' },
  { code: '000001', name: 'Sterling Bank' },
  { code: '000018', name: 'Union Bank' },
  { code: '000004', name: 'UBA' },
  { code: '000011', name: 'Unity Bank' },
  { code: '000017', name: 'Wema Bank' },
  { code: '000015', name: 'Zenith Bank' },
];
