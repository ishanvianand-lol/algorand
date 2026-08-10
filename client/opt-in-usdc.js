// client/opt-in-usdc.js
// -----------------------------------------------------------------------------
// One-time setup script. Makes the Agent account "opt in" to holding TestNet
// USDC — required before it can receive any USDC at all.
//
// Usage:
//   node client/opt-in-usdc.js
//
// Requires AGENT_MNEMONIC set in .env, and the Agent account already funded
// with a little ALGO (for the opt-in transaction fee).
// -----------------------------------------------------------------------------

require('dotenv').config();
const algosdk = require('algosdk');
const { algodClient, USDC_ASSET_ID } = require('../server/algorand');

async function main() {
  const mnemonic = process.env.AGENT_MNEMONIC;
  if (!mnemonic) {
    console.error('Set AGENT_MNEMONIC in .env first.');
    process.exit(1);
  }

  const account = algosdk.mnemonicToSecretKey(mnemonic);
  console.log(`Opting in address ${account.addr.toString()} to USDC asset ${USDC_ASSET_ID}...`);

  const params = await algodClient.getTransactionParams().do();

  // An opt-in is just a 0-amount asset transfer to yourself.
  const optInTxn = algosdk.makeAssetTransferTxnWithSuggestedParamsFromObject({
    sender: account.addr,
    receiver: account.addr,
    amount: 0,
    assetIndex: USDC_ASSET_ID,
    suggestedParams: params,
  });

  const signed = optInTxn.signTxn(account.sk);
  const { txid } = await algodClient.sendRawTransaction(signed).do();

  console.log(`Submitted ${txid}, waiting for confirmation...`);
  await algosdk.waitForConfirmation(algodClient, txid, 6);

  console.log('✓ Opt-in confirmed. This account can now receive TestNet USDC.');
  console.log(`  You can now request funds at https://faucet.circle.com for address:`);
  console.log(`  ${account.addr.toString()}`);
}

main().catch((err) => {
  console.error('Opt-in failed:', err.message);
  process.exit(1);
});