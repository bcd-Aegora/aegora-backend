const USDC_DECIMALS = 6;

/** String arithmetic only: money never goes through a JS number. */
export function formatAmount(baseUnits: string, asset: string): string {
  if (asset !== 'USDC' || !/^\d+$/.test(baseUnits)) {
    return `${baseUnits} base units of ${asset}`;
  }
  const padded = baseUnits.padStart(USDC_DECIMALS + 1, '0');
  const whole = padded.slice(0, -USDC_DECIMALS);
  const fraction = padded.slice(-USDC_DECIMALS).replace(/0+$/, '');
  return `${fraction ? `${whole}.${fraction}` : whole} ${asset}`;
}
