// alignment's own config, end to end: creates the platform config from
// alignment_config.js (quoted in SOL), launches a token with the creator's
// first buy, trades all four ways, claims the creator's and the platform's
// fees, buys out the sale and graduates into Raydium CPMM.
//
// After every trade the curve's reserve, the tokens and the SOL vault must
// move exactly as launchpad_v3.js (the model) says. The raise is the real
// one, about 85 SOL, so run it on a local validator, not on devnet:
//
//   RPC=http://127.0.0.1:18899 KEYPAIR=wallet.json node test/alignment_local.mjs

import { readFileSync } from "node:fs";
import { Connection, Keypair, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import * as v3 from "../launchpad_v3.js";
import { ALIGNMENT_CONFIG } from "../alignment_config.js";

if (!process.env.RPC) throw new Error("set RPC to a local validator: this run raises about 85 SOL");
const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.KEYPAIR, "utf8"))));
const me = payer.publicKey;
const SOL = v3.NATIVE_MINT;
const conn = new Connection(process.env.RPC, "confirmed");

const sol = (lamports) => (Number(lamports) / 1e9).toFixed(6);
const tokens = (units) => (Number(units) / 1e6).toLocaleString("en-US");
let checks = 0;
function check(ok, what) {
  if (!ok) throw new Error(`FAILED: ${what}`);
  checks++;
  console.log(`  ✓ ${what}`);
}

async function send(what, tx, ...extra) {
  const sig = await sendAndConfirmTransaction(conn, tx, [payer, ...extra], { commitment: "confirmed" });
  console.log(`✓ ${what}`);
  return sig;
}

const start = await conn.getBalance(me);
if (start < 120_000_000_000) throw new Error(`only ${start / 1e9} SOL: the buy-out needs about 90`);

// ------------------------------------------------------------- the config

const problem = v3.checkConfig(ALIGNMENT_CONFIG);
if (problem?.error) throw new Error(`the config is refused: ${problem.error}`);
const preview = v3.previewConfig(ALIGNMENT_CONFIG);

const id = 1n;
const configKey = v3.configAddress(me, id);
if (!(await conn.getAccountInfo(configKey))) {
  await send("create alignment's config", new Transaction().add(v3.createConfigIx(me, id, SOL, me, me, ALIGNMENT_CONFIG)));
}
const config = v3.decodeConfig((await conn.getAccountInfo(configKey)).data, configKey);
check(config.quoteMint.equals(SOL), "the config is quoted in SOL");
check(config.threshold === preview.threshold && config.poolTokens === preview.poolTokens, "the program computed the same raise and pool tokens as the preview");
check(config.totalSupply === 1_000_000_000_000_000n, "supply is 1,000,000,000 tokens");
check(config.saleAmount === 793_100_000_000_000n, "793,100,000 tokens are for sale");
check(config.threshold > 85_000_000_000n && config.threshold < 85_010_000_000n, `the raise is ${sol(config.threshold)} SOL`);
check(config.feeStartBps === 125n && config.feeEndBps === 125n && config.feeMode === 0n, "the trade fee is a fixed 1.25%");
check(config.creatorShareBps === 5_000n && config.referralShareBps === 0n, "half of each fee is the creator's, none goes to a referrer");
check(config.graduateCpmm && !config.burnLp && config.cpmmIndex === 0n, "it graduates into Raydium CPMM, liquidity locked");
check(config.vestAmount === 0n && config.migrationFeeBps === 0n, "no vesting and no graduation fee");

// --------------------------------------------------------- launch + trade

const readCurve = async (l) => v3.decodeCurve((await conn.getAccountInfo(l.curve)).data, l.curve);
const vault = async (k) => v3.tokenAmount((await conn.getAccountInfo(k))?.data);
const slotOf = async (sig) => BigInt((await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 })).slot);

/** Sends a trade and checks the curve, the vault and the tokens against the model at its slot. */
async function trade(what, l, kind, a, b) {
  const before = await readCurve(l);
  const vaultBefore = await vault(l.quoteVault);
  const baseBefore = await v3.fetchBalance(conn, me, l.mint);
  const sig = await send(what, v3.tradeTx(l, SOL, me, kind, a, b, null));
  const t = v3.quoteTrade(config, before, kind, a, b, await slotOf(sig), false);
  const after = await readCurve(l);
  const buy = kind <= v3.KIND.buyExactOut;
  const vaultMoved = (await vault(l.quoteVault)) - vaultBefore;
  const baseMoved = (await v3.fetchBalance(conn, me, l.mint)) - baseBefore;
  const want = { reserve: buy ? t.quote : -t.quote, vault: buy ? t.pays : -t.gets, base: buy ? t.tokens : -t.tokens };
  if (t.error || after.reserve - before.reserve !== want.reserve || vaultMoved !== want.vault || baseMoved !== want.base) {
    throw new Error(`${what}: model ${JSON.stringify(t, (_, v) => (typeof v === "bigint" ? String(v) : v))}, chain: reserve ${after.reserve - before.reserve}, vault ${vaultMoved}, tokens ${baseMoved}`);
  }
  check(t.rate === 125n, `${tokens(t.tokens)} tokens for ${sol(t.quote)} SOL, fee ${sol(t.fee)} SOL at 1.25%: matches the model`);
  return t;
}

const meta = { name: `alignment test ${Date.now() % 100000}`, symbol: "ALGN", uri: "https://alignment-rho.vercel.app/token.json" };
const built = await v3.launchTx(conn, me, config, meta, { maxIn: 1_000_000_000n, minOut: 0n });
await send(`launch ${meta.name} with the creator's first buy of 1 SOL`, built.tx, built.curve);
const l = { ...built.keys, config: configKey };
let curve = await readCurve(l);
check(curve.reserve > 0n, `the first buy landed: ${tokens(curve.sold)} tokens sold`);

await trade("buy with 5 SOL", l, v3.KIND.buyExactIn, 5_000_000_000n, 0n);
await trade("buy exactly 10,000,000 tokens", l, v3.KIND.buyExactOut, 10_000_000_000_000n, 2_000_000_000n);
const held = await v3.fetchBalance(conn, me, l.mint);
await trade("sell a third of the tokens", l, v3.KIND.sellExactIn, held / 3n, 0n);
await trade("sell for exactly 0.5 SOL", l, v3.KIND.sellExactOut, 500_000_000n, held);

curve = await readCurve(l);
const total = curve.creatorFees + curve.platformFees;
check(curve.platformFees - curve.creatorFees >= 0n && curve.platformFees - curve.creatorFees <= 5n,
  `fees so far: creator ${sol(curve.creatorFees)} SOL, alignment ${sol(curve.platformFees)} SOL (half each of ${sol(total)})`);

for (const [what, platform] of [["claim the creator's fees", false], ["claim alignment's fees", true]]) {
  const before = await conn.getBalance(me);
  curve = await readCurve(l);
  const owed = platform ? curve.platformFees : curve.creatorFees;
  const sig = await send(what, v3.claimTx(l, SOL, me, platform));
  const fee = BigInt((await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 })).meta.fee);
  const gained = BigInt(await conn.getBalance(me)) - BigInt(before) + fee;
  check(gained === owed, `${sol(owed)} SOL reached the wallet`);
}

// ---------------------------------------------------- sell-out, graduation

curve = await readCurve(l);
await trade("buy out the rest of the sale", l, v3.KIND.buyExactOut, config.saleAmount - curve.sold, 100_000_000_000n);
curve = await readCurve(l);
check(curve.state === 1 && curve.sold === config.saleAmount, "sold out");
check(curve.reserve === config.threshold, `the curve holds the whole raise: ${sol(curve.reserve)} SOL`);

const before = await conn.getBalance(me);
await send("graduate into Raydium CPMM", v3.graduateCpmmTx(l, config, me));
const cost = before - (await conn.getBalance(me));
curve = await readCurve(l);
const k = v3.cpmmKeys(l, SOL, config.cpmmIndex);
const g = v3.graduation(config);
check(curve.state === 2 && curve.pool.equals(k.pool), `graduated into Raydium pool ${k.pool.toBase58()}`);
const pool = await conn.getAccountInfo(k.pool);
check(!!pool && pool.owner.equals(v3.CPMM_PROGRAM_ID), "the pool belongs to Raydium's CPMM program");
const [a, b] = [await vault(k.vault0), await vault(k.vault1)];
const [quoteIn, baseIn] = a === g.poolTokens ? [b, a] : [a, b];
check(baseIn === g.poolTokens, `the pool holds ${tokens(baseIn)} tokens, ${(Number(baseIn) / 1e13).toFixed(2)}% of the supply`);
check(quoteIn >= g.poolQuote, `and ${sol(quoteIn)} SOL: the whole raise`);
const price = Number(quoteIn) / 1e9 / (Number(baseIn) / 1e6);
check(Math.abs(price * 1e9 - 410.88) < 0.5, `the pool opens at a market cap of ${(price * 1e9).toFixed(2)} SOL`);
check(cost > 150_000_000 && cost < 200_000_000, `graduating cost ${sol(cost)} SOL (Raydium's create-pool fee and rents)`);
const leftover = await v3.fetchBalance(conn, me, l.mint);
console.log(`  the wallet now holds ${tokens(leftover)} tokens (its own buys plus the rounding leftover)`);

console.log(`\nok: ${checks} checks passed with alignment's config. Spent ${((start - (await conn.getBalance(me))) / 1e9).toFixed(4)} SOL.`);
