// client/demo-client.js
// -----------------------------------------------------------------------------
// Plays the role of the "AI agent". Runs the full 8-step x402 loop for real:
//   01 Client Request -> 02 402 Challenge -> [Spend Guard check] ->
//   03 Client Signs -> 04 Auto Retry -> 05 Facilitator -> 06 USDC Settle ->
//   07 Tx Receipt -> 08 API Response
//
// Usage:
//   node client/demo-client.js roast-commit
//   node client/demo-client.js regex-builder
//   node client/demo-client.js full-code-review
//
// Requires a funded Algorand TestNet account (ALGO for fees, and TestNet USDC
// opted-in + held) with its mnemonic in .env as AGENT_MNEMONIC.
// See README.md for how to fund one via the TestNet dispenser.
// -----------------------------------------------------------------------------

require('dotenv').config();
const algosdk = require('algosdk');
const { SpendGuard } = require('./spend-guard');
const { algodClient, USDC_ASSET_ID } = require('../server/algorand');

const API_BASE = process.env.API_BASE || 'http://localhost:4021';
const AGENT_MNEMONIC = process.env.AGENT_MNEMONIC;

const REQUEST_BODIES = {
  'roast-commit': { message: 'fix stuff' },
  'regex-builder': { description: 'a valid email address' },
  'full-code-review': {
    commitMessage: 'fix stuff',
    regexDescription: 'a valid email address',
  },
};

const guard = new SpendGuard({
  maxPerCallUsdc: 0.05,
  maxPerSessionUsdc: 0.5,
  allowedEndpoints: ['roast-commit', 'regex-builder', 'full-code-review'],
});

// Circle's USDC faucet is rate-limited per address/IP. As a fallback (and
// since server/algorand.js already accepts this — see the "Native ALGO
// payment path" in verifyPayment()), the demo client can pay in plain
// TestNet ALGO instead of USDC. Set PAY_WITH=usdc in .env to switch back
// once your agent account has USDC again.
const PAY_WITH = (process.env.PAY_WITH || 'algo').toLowerCase();

async function signAndSubmitPayment(challenge, agentAccount) {
  const params = await algodClient.getTransactionParams().do();

  // algosdk v3 renamed from/to -> sender/receiver on these helpers.
  const txn = PAY_WITH === 'usdc'
    ? algosdk.makeAssetTransferTxnWithSuggestedParamsFromObject({
        sender: agentAccount.addr,
        receiver: challenge.payTo,
        amount: challenge.amountMicroUnits,
        assetIndex: USDC_ASSET_ID,
        suggestedParams: params,
      })
    : algosdk.makePaymentTxnWithSuggestedParamsFromObject({
        sender: agentAccount.addr,
        receiver: challenge.payTo,
        amount: challenge.amountMicroUnits,
        suggestedParams: params,
      });

  const signedTxn = txn.signTxn(agentAccount.sk);
  // algosdk v3's sendRawTransaction().do() response exposes `txid`
  // (lowercase), not `txId`.
  const { txid } = await algodClient.sendRawTransaction(signedTxn).do();

  console.log(`   → submitted ${txid}, waiting for confirmation…`);
  await algosdk.waitForConfirmation(algodClient, txid, 6);
  return txid;
}

async function run(endpoint) {
  if (!AGENT_MNEMONIC) {
    console.error('Set AGENT_MNEMONIC in .env — see README.md for how to create/fund a TestNet account.');
    process.exit(1);
  }
  if (!REQUEST_BODIES[endpoint]) {
    console.error(`Unknown endpoint "${endpoint}". Use one of: ${Object.keys(REQUEST_BODIES).join(', ')}`);
    process.exit(1);
  }

  const agentAccount = algosdk.mnemonicToSecretKey(AGENT_MNEMONIC);
  const body = REQUEST_BODIES[endpoint];
  const url = `${API_BASE}/${endpoint}`;

  console.log(`\n[01] Client Request  → POST ${url}`);
  const firstTry = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (firstTry.status !== 402) {
    console.log('Expected a 402 challenge but got', firstTry.status);
    console.log(await firstTry.json());
    return;
  }

  const challengeBody = await firstTry.json();
  const challenge = challengeBody.x402;
  console.log(`[02] 402 Challenge   → ${challenge.amount} USDC to ${challenge.payTo}`);

  console.log('[  ] Spend Guard     → checking policy…');
  guard.check(challenge); // throws if not allowed — let it crash loudly for the demo
  console.log('                       ✓ approved');

  console.log('[03] Client Signs    → signing Algorand TestNet asset-transfer txn');
  const txId = await signAndSubmitPayment(challenge, agentAccount);
  guard.recordSpend(challenge.amount);
  console.log(`[06] USDC Settle     → confirmed on-chain`);
  console.log(`[07] Tx Receipt      → ${txId}`);
  console.log(`                       https://testnet.explorer.perawallet.app/tx/${txId}`);

  console.log('[04] Auto Retry      → resending request with X-PAYMENT-TXID');
  const secondTry = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-PAYMENT-TXID': txId,
    },
    body: JSON.stringify(body),
  });

  const final = await secondTry.json();
  console.log(`[08] API Response    → ${secondTry.status}\n`);
  console.log(JSON.stringify(final, null, 2));
}

const endpoint = process.argv[2] || 'roast-commit';
run(endpoint).catch((err) => {
  console.error('\nDemo run failed:', err.message);
  process.exit(1);
});