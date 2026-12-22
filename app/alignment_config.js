// alignment's platform config: the terms every launch on alignment uses.
//
// The curve is one constant-product segment over virtual reserves of
// 30 SOL and 1,073,000,000 tokens. 793,100,000 tokens are for sale, which
// raises about 85 SOL; the rest of the 1,000,000,000 supply goes into the
// Raydium CPMM pool at graduation, at the curve's closing price.

const TOKEN = 1_000_000n; // 6 decimals
const SOL = 1_000_000_000n; // lamports

export const ALIGNMENT_CONFIG = {
  tokenDecimals: 6n,
  totalSupply: 1_000_000_000n * TOKEN,

  // No creator vesting.
  vestAmount: 0n,
  vestCliff: 0n,
  vestDuration: 0n,

  // Graduation costs nothing extra.
  migrationFeeBps: 0n,
  migrationCreatorBps: 0n,

  // The locked liquidity's fees: half to the creator, half to alignment.
  lpCreatorBps: 5_000n,

  // Raydium CPMM sets the pool's fee from its own AmmConfig, so this is 0.
  poolFeeBps: 0n,

  // Token name, ticker and image can't be changed after launch.
  metadataPolicy: 0n,

  // A fixed 1.25% fee on every trade, half of it to the token's creator.
  feeMode: 0n,
  feeStartBps: 125n,
  feeEndBps: 125n,
  feePeriod: 0n,
  feeReductionBps: 0n,
  dynMaxBps: 0n,
  dynFactor: 0n,
  dynHalfLife: 0n,
  creatorShareBps: 5_000n,
  referralShareBps: 0n,

  // Graduate into Raydium CPMM, AmmConfig 0, liquidity locked (not burned).
  cpmm: { index: 0n, burnLp: false },

  // [tokens sold at the segment's end, virtual SOL, virtual tokens]
  segments: [[793_100_000n * TOKEN, 30n * SOL, 1_073_000_000n * TOKEN]],
};
