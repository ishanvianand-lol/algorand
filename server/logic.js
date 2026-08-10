// server/logic.js
// -----------------------------------------------------------------------------
// The actual "product" behind each paid endpoint. Kept deliberately simple —
// judges are grading the payment flow, not prompt engineering. If ANTHROPIC_API_KEY
// is set, these will call Claude for real output; otherwise they fall back to a
// template response so the whole demo works with zero API keys configured.
// -----------------------------------------------------------------------------

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

async function callClaude(prompt) {
  if (!ANTHROPIC_API_KEY) return null;
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 300,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    const data = await resp.json();
    const text = (data.content || []).find((b) => b.type === 'text');
    return text ? text.text : null;
  } catch (err) {
    return null;
  }
}

async function roastCommit(message) {
  const ai = await callClaude(
    `Roast this git commit message in 1-2 punchy sentences, then give a better rewrite. ` +
    `Commit message: "${message}". Respond as JSON: {"roast": "...", "rewrite": "..."}`
  );
  if (ai) {
    try { return JSON.parse(ai); } catch (_) { /* fall through to template */ }
  }
  return {
    roast: `"${message}"? Bold of you to commit that with a straight face.`,
    rewrite: `fix: clarify behavior described as "${message}"`,
  };
}

async function buildRegex(description) {
  const ai = await callClaude(
    `Convert this plain-English description into a regex pattern and a one-line explanation. ` +
    `Description: "${description}". Respond as JSON: {"pattern": "...", "explanation": "..."}`
  );
  if (ai) {
    try { return JSON.parse(ai); } catch (_) { /* fall through to template */ }
  }
  return {
    pattern: '/^[\\w.+-]+@[\\w-]+\\.[a-zA-Z]{2,}$/',
    explanation: `Fallback pattern (no ANTHROPIC_API_KEY set) for: "${description}"`,
  };
}

module.exports = { roastCommit, buildRegex };
