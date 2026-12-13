import { loadEnv, toAppConfig } from '../src/config/index.js';
import { PayazaGateway } from '../src/modules/payments/index.js';

// Checks the Payaza keys against the real API without moving money: lists banks, looks up an account and
// asks about a payment that doesn't exist. Usage: npm run payaza:smoke -- [bankCode accountNumber]
async function main(): Promise<void> {
  const config = toAppConfig(loadEnv());
  if (!config.payaza) throw new Error('PAYMENTS_PROVIDER is off, so there is nothing to check.');
  const gateway = new PayazaGateway({ ...config.payaza, senderName: 'AskMico' });
  const [bankCode, accountNumber] = process.argv.slice(2);

  const step = async (name: string, run: () => Promise<unknown>) => {
    try {
      console.log(`✓ ${name}:`, JSON.stringify(await run()).slice(0, 300));
    } catch (error) {
      console.log(`✗ ${name}:`, error instanceof Error ? error.message : error);
    }
  };

  console.log(`Payaza ${config.payaza.mode} mode at ${config.payaza.baseUrl}`);
  await step('bank list', async () => (await gateway.listBanks()).slice(0, 5));
  if (bankCode && accountNumber) {
    await step('account lookup', () => gateway.lookupAccount(bankCode, accountNumber));
  }
  await step('payment status', () => gateway.findCollection(`ASK-SMOKE-${Date.now()}`));
  console.log(
    `Payouts set up: ${config.payaza.accountReference && config.payaza.transactionPin ? 'yes' : 'no'}`,
  );
}

void main();
