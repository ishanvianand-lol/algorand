// server/x402.js
// -----------------------------------------------------------------------------
// Express middleware implementing the x402 payment challenge/response cycle.
//
// Flow this file implements (steps 2, 4, 5, 6, 7 of the TollBooth diagram):
//   02  402 Challenge   -> if no proof-of-payment header, respond 402 + price
//   04  Auto Retry      -> client resends with X-PAYMENT-TXID header
//   05  Facilitator     -> verifyPayment() checks the txn on-chain
//   06  USDC Settle     -> already true by the time we see the txid
//   07  Tx Receipt      -> we attach the verified txn info to req.payment
// -----------------------------------------------------------------------------

const { verifyPayment } = require('./algorand');

const TREASURY_ADDRESS = process.env.TREASURY_ADDRESS;

// PAYMENT_ASSET=ALGO lets the whole demo run on plain testnet ALGO instead of
// USDC — useful when a USDC faucet is rate-limited but you already have ALGO.
// Switch back to USDC any time by removing this env var (USDC is the default).
const PAYMENT_ASSET = (process.env.PAYMENT_ASSET || 'USDC').toUpperCase();

if (!TREASURY_ADDRESS) {
  console.warn(
    '[x402] WARNING: TREASURY_ADDRESS is not set in .env — 402 challenges will be issued ' +
    'but no payment can ever be verified as received. Set TREASURY_ADDRESS to your Algorand ' +
    'TestNet address.'
  );
}

/**
 * requirePayment(priceUsdc, meta)
 *
 * priceUsdc: price in whole USDC, e.g. 0.01
 * meta: { endpoint: 'roast-commit' } — used in the 402 payload so the
 *       client knows exactly what it's paying for.
 *
 * Usage:
 *   app.post('/roast-commit', requirePayment(0.01, { endpoint: 'roast-commit' }), handler)
 */
function requirePayment(priceUsdc, meta = {}) {
  // Both USDC and ALGO use 6 decimal places on Algorand, so the same
  // conversion works for either asset — only the label changes.
  const amountMicroUnits = Math.round(priceUsdc * 1_000_000);

  return async function x402Middleware(req, res, next) {
    const txId = req.header('X-PAYMENT-TXID');

    // ---- Step 02: no payment proof yet -> issue the 402 challenge -------
    if (!txId) {
      return res.status(402).json({
        error: 'Payment Required',
        x402: {
          version: '1',
          network: 'algorand-testnet',
          asset: PAYMENT_ASSET,
          amount: priceUsdc,
          amountMicroUnits,
          payTo: TREASURY_ADDRESS,
          endpoint: meta.endpoint || req.path,
          instructions:
            `Submit a ${PAYMENT_ASSET} transfer of at least \`amount\` to \`payTo\` on ` +
            'Algorand TestNet, then retry this exact request with header ' +
            'X-PAYMENT-TXID: <your confirmed transaction id>.',
        },
      });
    }

    // ---- Steps 04-06: client retried with a txid -> verify on-chain -----
    const result = await verifyPayment({
      txId,
      expectedReceiver: TREASURY_ADDRESS,
      expectedAmountMicroUnits: amountMicroUnits,
    });

    if (!result.ok) {
      return res.status(402).json({
        error: 'Payment Verification Failed',
        reason: result.reason,
        x402: {
          version: '1',
          network: 'algorand-testnet',
          asset: PAYMENT_ASSET,
          amount: priceUsdc,
          amountMicroUnits,
          payTo: TREASURY_ADDRESS,
          endpoint: meta.endpoint || req.path,
        },
      });
    }

    // ---- Step 07: attach receipt info, let the real handler run --------
    req.payment = {
      txId,
      amountUsdc: priceUsdc,
      endpoint: meta.endpoint || req.path,
      confirmedRound: result.txn['confirmed-round'],
    };

    next();
  };
}

module.exports = { requirePayment }; 