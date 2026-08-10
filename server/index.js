// server/index.js
// -----------------------------------------------------------------------------
// TollBooth API — pay-per-call micro-APIs gated by x402, settled on Algorand
// TestNet. Run: npm start (see README.md for setup).
// -----------------------------------------------------------------------------

require('dotenv').config();
const express = require('express');
const cors = require('cors');

const { requirePayment } = require('./x402');
const { roastCommit, buildRegex } = require('./logic');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 4021; // 4021 ~ "402" nod

// --------------------------------------------------------------------------
// Health check — free, no payment required.
// --------------------------------------------------------------------------
app.get('/', (req, res) => {
  res.json({
    service: 'TollBooth',
    status: 'ok',
    network: 'algorand-testnet',
    endpoints: [
      { path: '/roast-commit', method: 'POST', price: '0.01 USDC' },
      { path: '/regex-builder', method: 'POST', price: '0.02 USDC' },
      { path: '/full-code-review', method: 'POST', price: '0.05 USDC' },
    ],
  });
});

// --------------------------------------------------------------------------
// 1) Roast My Commit Message — $0.01 / call
// --------------------------------------------------------------------------
app.post(
  '/roast-commit',
  requirePayment(0.01, { endpoint: 'roast-commit' }),
  async (req, res) => {
    const { message } = req.body;
    if (!message) return res.status(400).json({ error: 'Missing "message" in body' });

    const result = await roastCommit(message);
    res.json({
      ...result,
      receipt: {
        endpoint: 'roast-commit',
        amountUsdc: req.payment.amountUsdc,
        txId: req.payment.txId,
        confirmedRound: req.payment.confirmedRound,
      },
    });
  }
);

// --------------------------------------------------------------------------
// 2) Smart Regex Builder — $0.02 / call
// --------------------------------------------------------------------------
app.post(
  '/regex-builder',
  requirePayment(0.02, { endpoint: 'regex-builder' }),
  async (req, res) => {
    const { description } = req.body;
    if (!description) return res.status(400).json({ error: 'Missing "description" in body' });

    const result = await buildRegex(description);
    res.json({
      ...result,
      receipt: {
        endpoint: 'regex-builder',
        amountUsdc: req.payment.amountUsdc,
        txId: req.payment.txId,
        confirmedRound: req.payment.confirmedRound,
      },
    });
  }
);

// --------------------------------------------------------------------------
// 3) Full Code Review Aggregator — $0.05 / call
//
// This is the "Entry Management Framework" piece: ONE x402 payment from the
// caller unlocks a pipeline that internally runs both sub-services and
// bundles every result into a single receipted response.
//
// NOTE ON ARCHITECTURE: because the sub-services live in-process, the
// aggregator calls their logic functions directly rather than making a
// second HTTP round trip (and a second on-chain payment) to itself. In a
// production deployment where the aggregator fans out to *external*
// providers, it would hold its own treasury wallet and pay each provider's
// x402 challenge on the caller's behalf, then relay all the resulting
// receipts — the shape of that call is sketched in payExternalProvider()
// below for reference.
// --------------------------------------------------------------------------
app.post(
  '/full-code-review',
  requirePayment(0.05, { endpoint: 'full-code-review' }),
  async (req, res) => {
    const { commitMessage, regexDescription } = req.body;
    if (!commitMessage || !regexDescription) {
      return res.status(400).json({
        error: 'Missing "commitMessage" and/or "regexDescription" in body',
      });
    }

    const [roast, regex] = await Promise.all([
      roastCommit(commitMessage),
      buildRegex(regexDescription),
    ]);

    res.json({
      commitReview: roast,
      regexSuggestion: regex,
      receipt: {
        endpoint: 'full-code-review',
        amountUsdc: req.payment.amountUsdc,
        txId: req.payment.txId,
        confirmedRound: req.payment.confirmedRound,
        bundledCalls: ['roast-commit', 'regex-builder'],
      },
    });
  }
);

/**
 * Reference sketch: how the aggregator would pay a real *external* x402
 * endpoint on the caller's behalf, using its own treasury wallet. Not wired
 * up by default — included so the "atomic multi-endpoint routing" story in
 * the problem brief is demonstrable, not just described.
 */
// async function payExternalProvider(providerUrl, bodyPayload) {
//   const first = await fetch(providerUrl, { method: 'POST', body: JSON.stringify(bodyPayload) });
//   if (first.status !== 402) return first.json();
//   const challenge = (await first.json()).x402;
//   const txId = await signAndSubmitPayment(challenge); // see client/demo-client.js
//   const second = await fetch(providerUrl, {
//     method: 'POST',
//     headers: { 'X-PAYMENT-TXID': txId, 'content-type': 'application/json' },
//     body: JSON.stringify(bodyPayload),
//   });
//   return second.json();
// }

app.listen(PORT, () => {
  console.log(`TollBooth API listening on http://localhost:${PORT}`);
  console.log(`Treasury address: ${process.env.TREASURY_ADDRESS || '(not set — see .env)'}`);
});
