/**
 * Cost = tokens × price per 1M tokens. Prices change and differ per tier, so they are NOT
 * hard-coded: set EVAL_PRICE_INPUT_PER_M_USD and EVAL_PRICE_OUTPUT_PER_M_USD from the
 * official Gemini pricing page (https://ai.google.dev/gemini-api/docs/pricing) for the model
 * in GEMINI_MODEL. Without them the report says "not configured" instead of guessing.
 */
export function priceConfig(): { input: number; output: number } | null {
  const input = Number(process.env.EVAL_PRICE_INPUT_PER_M_USD);
  const output = Number(process.env.EVAL_PRICE_OUTPUT_PER_M_USD);
  return Number.isFinite(input) && input > 0 && Number.isFinite(output) && output > 0
    ? { input, output }
    : null;
}

export function costUsd(inputTokens: number, outputTokens: number): number | null {
  const price = priceConfig();
  if (!price) return null;
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}
