// client/spend-guard.js
// -----------------------------------------------------------------------------
// Agent-side Spend Policy Guard. Runs BEFORE any payment is signed, so a
// misbehaving or manipulated agent can never pay more than its owner allowed.
// -----------------------------------------------------------------------------

class SpendGuard {
  constructor(policy) {
    this.policy = {
      maxPerCallUsdc: policy.maxPerCallUsdc,
      maxPerSessionUsdc: policy.maxPerSessionUsdc,
      allowedEndpoints: policy.allowedEndpoints || [],
    };
    this.spentThisSessionUsdc = 0;
  }

  /**
   * Checks a x402 challenge against policy. Throws if it should be blocked,
   * otherwise returns silently (approved).
   */
  check(challenge) {
    const { amount, endpoint } = challenge;

    if (!this.policy.allowedEndpoints.includes(endpoint)) {
      throw new Error(`SpendGuard: endpoint "${endpoint}" is not in the allow-list`);
    }
    if (amount > this.policy.maxPerCallUsdc) {
      throw new Error(
        `SpendGuard: per-call price ${amount} USDC exceeds limit ${this.policy.maxPerCallUsdc} USDC`
      );
    }
    if (this.spentThisSessionUsdc + amount > this.policy.maxPerSessionUsdc) {
      throw new Error(
        `SpendGuard: paying ${amount} USDC would exceed session limit ${this.policy.maxPerSessionUsdc} USDC`
      );
    }
  }

  recordSpend(amountUsdc) {
    this.spentThisSessionUsdc += amountUsdc;
  }
}

module.exports = { SpendGuard };
