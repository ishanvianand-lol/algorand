// server/algorand.js
// -----------------------------------------------------------------------------
// Thin wrapper around algosdk for TollBooth.
// Talks to Algorand TestNet via a public algod + indexer node (AlgoNode).
// This file is the "Facilitator" in the x402 flow: it verifies that a
// payment actually settled on-chain before letting a request through.
// -----------------------------------------------------------------------------

const algosdk = require('algosdk');

const ALGOD_SERVER = process.env.ALGOD_SERVER || 'https://testnet-api.algonode.cloud';
const INDEXER_SERVER = process.env.INDEXER_SERVER || 'https://testnet-idx.algonode.cloud';
const ALGOD_PORT = '';
const ALGOD_TOKEN = '';

// TestNet USDC ASA id (Circle's official TestNet USDC on Algorand).
// Override in .env if it ever changes.
const USDC_ASSET_ID = Number(process.env.USDC_ASSET_ID || 10458941);

const algodClient = new algosdk.Algodv2(ALGOD_TOKEN, ALGOD_SERVER, ALGOD_PORT);
const indexerClient = new algosdk.Indexer(ALGOD_TOKEN, INDEXER_SERVER, ALGOD_PORT);

/**
 * In-memory replay-protection store.
 * Every settled transaction id is recorded here so the same on-chain payment
 * can never be reused to unlock a second request. In production this would
 * live in Redis/Postgres, not process memory.
 */
const usedTxIds = new Set();

/**
 * The indexer typically lags a few seconds behind algod, so a txn that
 * algod already confirmed can briefly 404/appear unconfirmed on the
 * indexer. Retry a few times with a short delay before giving up.
 */
const INDEXER_LOOKUP_RETRIES = 5;
const INDEXER_LOOKUP_DELAY_MS = 1000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Verify that a given Algorand transaction id:
 *   1. Exists and is confirmed on TestNet
 *   2. Is an asset-transfer (or payment) of the expected asset
 *   3. Sends at least `expectedAmount` micro-units to `expectedReceiver`
 *   4. Has not already been used to pay for a previous request
 *
 * Returns { ok: true, txn } on success, or { ok: false, reason } on failure.
 */
async function verifyPayment({ txId, expectedReceiver, expectedAmountMicroUnits, expectedAssetId = USDC_ASSET_ID }) {
  if (!txId || typeof txId !== 'string') {
    return { ok: false, reason: 'missing_txid' };
  }

  if (usedTxIds.has(txId)) {
    return { ok: false, reason: 'txid_already_used' };
  }

  let txn;
  let notFound = false;

  for (let attempt = 0; attempt < INDEXER_LOOKUP_RETRIES; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const lookup = await indexerClient.lookupTransactionByID(txId).do();
      txn = lookup && lookup.transaction;
      notFound = false;
    } catch (err) {
      notFound = true;
    }

    // algosdk v3 decodes indexer/algod responses into camelCase fields
    // (confirmedRound, txType, ...) — NOT the old kebab-case REST keys.
    if (txn && txn.confirmedRound) {
      break; // found and confirmed, stop retrying
    }

    // eslint-disable-next-line no-await-in-loop
    await sleep(INDEXER_LOOKUP_DELAY_MS);
  }

  if (notFound && !txn) {
    return { ok: false, reason: 'txid_not_found_on_chain' };
  }
  if (!txn) {
    return { ok: false, reason: 'txid_not_found_on_chain' };
  }
  if (!txn.confirmedRound) {
    return { ok: false, reason: 'txn_not_yet_confirmed' };
  }

  const expectedAssetIdBig = BigInt(expectedAssetId);
  const expectedAmountBig = BigInt(expectedAmountMicroUnits);

  // Asset transfer (USDC ASA) path
  if (txn.txType === 'axfer' && txn.assetTransferTransaction) {
    const axfer = txn.assetTransferTransaction;
    const correctAsset = axfer.assetId === expectedAssetIdBig;
    const correctReceiver = axfer.receiver === expectedReceiver;
    const correctAmount = axfer.amount >= expectedAmountBig;

    if (!correctAsset) return { ok: false, reason: 'wrong_asset' };
    if (!correctReceiver) return { ok: false, reason: 'wrong_receiver' };
    if (!correctAmount) return { ok: false, reason: 'insufficient_amount' };

    usedTxIds.add(txId);
    return { ok: true, txn };
  }

  // Native ALGO payment path (useful for local demo without USDC opt-in)
  if (txn.txType === 'pay' && txn.paymentTransaction) {
    const pay = txn.paymentTransaction;
    const correctReceiver = pay.receiver === expectedReceiver;
    const correctAmount = pay.amount >= expectedAmountBig;

    if (!correctReceiver) return { ok: false, reason: 'wrong_receiver' };
    if (!correctAmount) return { ok: false, reason: 'insufficient_amount' };

    usedTxIds.add(txId);
    return { ok: true, txn };
  }

  return { ok: false, reason: 'unsupported_txn_type' };
}

/** Fetch suggested network params, used by the demo client to build txns. */
async function getSuggestedParams() {
  return algodClient.getTransactionParams().do();
}

module.exports = {
  algodClient,
  indexerClient,
  USDC_ASSET_ID,
  verifyPayment,
  getSuggestedParams,
};