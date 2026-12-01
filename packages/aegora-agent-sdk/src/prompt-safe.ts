const SECRET_KEY =
  /^(authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|private[_-]?key|bearer)$/i;
const BEARER_LIKE = /\bBearer\s+[A-Za-z0-9._\-+=/]+/gi;
const HEX_KEY_LIKE = /\b0x[a-fA-F0-9]{64}\b/g;

/**
 * Strip credential-shaped fields/strings before anything is pasted into an LLM prompt.
 * Does not prove a value is safe — only removes common secret patterns.
 */
export function safeForPrompt(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(BEARER_LIKE, 'Bearer [REDACTED]').replace(HEX_KEY_LIKE, '0x[REDACTED]');
  }
  if (Array.isArray(value)) {
    return value.map((item) => safeForPrompt(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SECRET_KEY.test(key) ? '[REDACTED]' : safeForPrompt(nested);
    }
    return out;
  }
  return value;
}
