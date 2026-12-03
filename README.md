# Zenith

**Curators are paid for beating a passive twin in the same pool, and pay depositors when they fall behind it.**

Zenith is a Uniswap v4 hook for curated liquidity. Depositors fund sleeves in a shared pool. A curator posts a bond and a liquidity shape, and the hook runs that shape with the sleeve's capital. The curator never holds the money. Next to every curator sits a passive control sleeve: full-range liquidity that nobody touches, facing the same swaps in the same pool. Each period, the hook measures how much better or worse the curator did than the control would have done with the same liquidity. At a new high, the curator earns 20% of that excess; at a new low, 20% of the shortfall is taken from its bond and paid to its depositors.

Depositors get a curator whose pay depends on market-making skill, measured against a benchmark nobody can move, and whose mistakes are partly paid for by its own bond. If a sleeve falls 5% below the best it has done against the control, a circuit breaker moves it to passive full range and locks its curator out. Curators get capital without raising a fund, and a track record that luck alone cannot build over time. The settlement runs itself: Reactive Network calls it on a schedule, with no keeper bot.

Measured on mainnet, six managed Uniswap v3 vaults showed no significant skill over a passive LP, and at least four of them still took a cut of every fee. Zenith pays only for measured excess over a passive twin.

| | |
| --- | --- |
| Theme | UHI-11, Active Management and Curated Liquidity |
| Network | Unichain Sepolia, hook [`0x9d0eFd06215899F5614f7aC527c729e3Dd6dE080`](https://sepolia.uniscan.xyz/address/0x9d0eFd06215899F5614f7aC527c729e3Dd6dE080), verified on Sourcify |
| Partner | Reactive Network, live on Reactive Lasna: Cron callbacks reach the keeper on chain ([first one](https://sepolia.uniscan.xyz/tx/0x085d14ff62defa1085023c5aea47a917bb8ba0e279a333e9b41da526963632e8)) |
| Contracts | Hook, settler, maths library, keeper and reactive contract, every one under the 24 KB limit |
| Tests | 122 tests, including 6 invariants, 13 attack tests, 9 circuit-breaker tests, 9 regressions for an external audit's findings, twin-position fee tests and gas measurements; 34 planted bugs, all caught |
| Evidence | A study of 57 mainnet vaults, an attack on six scoring rules with mainnet data that chose Zenith's, and a replay of the circuit breaker on six of those vaults ([`evidence/`](evidence/)) |
| Frontend | [zenith-hook.vercel.app](https://zenith-hook.vercel.app): the pool, the scoreboard, the breaker's race against the twin and the Reactive loop, live; mint, trade, deposit and curate from a wallet |
| Slides | [zenith-hook.vercel.app/deck](https://zenith-hook.vercel.app/deck): the pitch in eleven slides (arrow keys to move) |

## Partner integration: Reactive Network

Zenith's settlement, circuit breaker and slash releases run on [Reactive Network](https://reactive.network), with no keeper bot of our own. It is live, not planned:

- **What runs on Reactive.** [`ZenithReactive`](src/ZenithReactive.sol), deployed on Reactive Lasna at [`0xCdd9…a5f7`](https://lasna.reactscan.net/address/0xCdd97A3B6D5A4c1426aa6A92DC576443428Da5f7), subscribes to Reactive's Cron. Every 1,000 Lasna blocks it asks Reactive for a 5M-gas callback to [`ZenithKeeper`](src/ZenithKeeper.sol) on Unichain Sepolia.
- **What the callback does.** The keeper visits every sleeve and does the one thing that is due: settle a finished period (pay the curator or slash its bond), trip the breaker, close an under-bonded sleeve, take a rebalancing step, or release a vested slash to depositors.
- **Why it can be trusted.** The keeper accepts a call only from Reactive's callback proxy, and only when the proxy reports that our own reactive contract asked for it (built on [`reactive-lib-omni`](https://github.com/Reactive-Network/reactive-lib-omni)).
- **Evidence.** Callbacks land on chain roughly every 18 minutes; the first on this deployment is [`0x085d…2e8`](https://sepolia.uniscan.xyz/tx/0x085d14ff62defa1085023c5aea47a917bb8ba0e279a333e9b41da526963632e8), sent by the callback proxy with the full 5,000,000 gas and using 362,064. The app's "Run by Reactive Network" section shows each one as it arrives.
- **If Reactive stops.** Every keeper action is also a public function, so Zenith keeps working; anyone can run the same sweep.

More in [Automation that has to run on someone else's network](#automation-that-has-to-run-on-someone-elses-network).

---

## Why

We found every contract that minted directly on three mainnet ETH/stablecoin pools and answers a vault interface: 57 vaults from May 2021 to July 2024. Six held at least $50,000 for at least 13 managed weeks. Each is compared with a fresh full-range position in the same pool over the same interval ([`evidence/`](evidence/)).

| Vault | Pool | Weeks | Skill vs passive, weekly (pp a year, 95% interval) | Total return | Passive | Fee cut proven on chain |
| --- | --- | --: | --: | --: | --: | --- |
| Gelato USDC/WETH `0xa6c4` | 0.05% | 19 | -9.3 (-26.7 to +8.2) | -54.5% | -37.2% | yes |
| Alpha Vault `0x9bf7` | 0.3% | 107 | -15.2 (-30.4 to +0.0) | -13.5% | +0.8% | yes |
| Visor USDC-ETH `0x716b` | 0.3% | 57 | +12.0 (-33.3 to +57.4) | -9.1% | -5.5% | not proven |
| xUSDC-ETH05 `0xa978` | 0.05% | 55 | -11.8 (-32.0 to +8.5) | -45.3% | -15.9% | not proven |
| Range WETH/USDC `0x9ad8` | 0.05% | 44 | -8.0 (-18.1 to +2.1) | +38.9% | +37.7% | yes |
| Gelato USDC/WETH `0x2441` | 0.3% | 17 | -30.6 (-71.0 to +9.7) | -18.9% | -11.9% | yes |

Three findings shaped Zenith:

1. **No vault showed significant skill.** One was nominally ahead of passive with weekly sampling, none with daily sampling.
2. **Operators were paid anyway.** In at least four of the six, the operator or protocol took a cut of every fee collected, readable from on-chain balances. The cut does not depend on beating anything.
3. **Total return mostly measures the market.** Skill explains 14% of the week-to-week variation in a vault's total-return gap to passive, and 3% of the day-to-day variation. The rest is which tokens the vault happened to hold.

"No significant skill" is not proof of no skill. The samples are short and the intervals wide. That is the point: today, nobody can tell, so nobody should be paid as if they could.

### Can skill be measured well enough to pay on?

Measured from outside, as in the study, not reliably. Our own data shows it. Skill kept its sign into the next quarter in only 8 of 15 vault-quarters, and shifting the weekly grid by a few days changes how many vaults look skilled from 1 to 3.

The study also shows why. Token-mix changes inside a sampling interval, from deposits or rebalances, leak price exposure into the measured skill. Zenith removes each cause:

- **The benchmark is a twin, not a study.** The control sleeve sits in the same pool and faces the same swaps at the same moments. Nothing about the market is estimated.
- **There is no sampling grid.** The score is taken from actual holdings at every deposit, withdrawal, reshape and settlement, so a change in token mix is never counted as skill.
- **Concentration alone scores zero, while the price stays in range.** The comparison is per unit of liquidity, so a curator who posts one narrow range and never moves it is neither rewarded in a choppy market nor punished in a trend, as long as the price stays inside its range ([`test/ZenithBenchmark.t.sol`](test/ZenithBenchmark.t.sol), [`test/ZenithScoring.t.sol`](test/ZenithScoring.t.sol)). Once the price leaves the range, it does not score zero; see [the scoring limit](#a-static-range-the-price-leaves-is-not-scored-at-zero).

The rule was chosen by attacking six candidates with strategies that use only past information, on 2,653 pool-days of mainnet data ([`evidence/SCORING.md`](evidence/SCORING.md)):

| Strategy | Zenith's rule (score, t) | Per-capital comparison (score, t) |
| --- | --: | --: |
| Static range, 5x concentrated | 0.000 (t 0.0) | -1.003 (t -2.2) |
| Idle | 0.000 (t 0.0) | +0.251 (t +2.2) |
| Momentum | +0.092 (t +1.2) | +0.068 (t +0.8) |
| Double down after a bad day | -0.016 (t -0.2) | -0.085 (t -1.1) |
| Ramp liquidity up within a period | -0.042 (t -0.4) | -0.081 (t -1.3) |
| Volatility timing | -0.031 (t -0.5) | -0.333 (t -3.6) |
| **60% foresight (real skill)** | **+0.745 (t +4.7)** | +0.383 (t +3.8) |

No history-only strategy scored above |t| = 1.2, and the one strategy with real information stood out. The model behind this table keeps every unit of a sleeve's liquidity in range; an external audit showed what a real range that the price leaves does to the score, [below](#a-static-range-the-price-leaves-is-not-scored-at-zero). Skill still takes many periods to show, and a single week can be lucky. So settlement is symmetric: a curator is paid on new highs of cumulative excess and slashed on new lows, so pure luck pays a curator nothing on average, and the bond repays depositors 20% of a bad run's measured shortfall, up to the size of the bond.

---

## How it works

```mermaid
flowchart LR
    D[Depositors] -- tokens --> S1[Curator sleeve]
    S1 -- shares --> D
    C[Curator] -- shape --> S1
    C -- bond --> ST[ZenithSettler]
    S1 --> P1[Curator's positions]
    CTRL[Control sleeve] --> P0[Full-range position]
    SW[Every swap] -- same flow --> P1
    SW -- same flow --> P0
    P1 -- holdings at every checkpoint --> SC{Score vs control}
    P0 --> SC
    R[Reactive Lasna, Cron tick] -- callback --> K[ZenithKeeper]
    K -- settle, trip, close, rebalance, release --> ST
    ST -- trip or close: full range, curator locked out --> S1
    ST -- fee on new high --> C
    ST -- slash on new low, released over a week --> S1
```

**Depositors** call `fund` on a sleeve and receive shares in it. The first deposit sets the sleeve's ratio; every later deposit buys the same fraction of everything the sleeve holds, idle tokens and every position alike, by adding that fraction of liquidity to each range. `withdraw` returns the same fraction of each. Depositors can leave at any time.

**Curators** open a sleeve, post a bond in token1, and call `setShape` with up to four ranges. Every deposit must leave the bond at 5% or more of the sleeve's value, so the bond sets how big the sleeve can grow. The hook removes the old positions and places the new ones inside one PoolManager unlock, each sleeve under its own position salt, so fees are attributed per sleeve to the wei. A curator can reshape as often as it likes. It can never withdraw depositors' money: an invariant test checks that no tokens or claims reach a curator through the hook's deposits, withdrawals, reshapes, swaps and pokes, and the settlement tests check that the only payment a curator ever receives is its fee.

**The control** is sleeve 0: full-range liquidity funded like any other, open to deposits at any time, and placed by `deployControl`. Nobody manages it.

**The score.** Per unit of in-range liquidity, every position in the pool earns the same result over the same interval. A curator's only lever is how much liquidity it has in range, and when. So the hook keeps an index of the control's result per unit of liquidity, and scores each curator on

**excess = Σ (in-range liquidity − liquidity at period start) × (control's result per unit of liquidity − its long-run average)**

computed from actual holdings at every checkpoint. Putting liquidity in before a profitable stretch scores; putting it in before a loss costs.

**Settlement.** Every 7 days, [`ZenithSettler`](src/ZenithSettler.sol) closes the sleeve's period and adds its excess to a running total. If the total reaches a new high, the curator is paid 20% of the gain from the sleeve's token1. If it reaches a new low, 20% of the drop is taken from the bond and released to the sleeve's depositors evenly over the next week. Both are capped at the bond, so a curator can win at most what it has at stake; without the cap, a curator's downside would stop at its bond while its upside did not, and gambling with depositors' money would pay on average. The fee's cap is the bond held through the whole period, so topping up the bond once a good result shows raises nothing. Gaining and giving back the same amount is neither paid twice nor slashed. A shaped sleeve whose bond falls below 5% of its value can be closed by anyone: it is moved to full range, and its curator is locked out until it bonds again and resumes. A pool whose control has been withdrawn has no benchmark: its curators cannot shape or take deposits, their sleeves can be closed the same way, and a period settled without a control is not scored.

**The circuit breaker.** The score pays a curator for timing, not for the price exposure its range takes on, so a curator can leave depositors far behind a passive LP without the score noticing. The settler therefore also tracks each sleeve's value per share against the control's, at the block-open price and including fees not yet collected. Deposits and withdrawals move neither, so the ratio moves only with how the sleeve performs. It records the best the ratio has reached, and once the ratio falls 5% below that best, anyone can trip the breaker; the keeper does on its next tick. The sleeve is then moved to full range and its curator is locked out: it cannot reshape, and nobody can deposit, but depositors can always leave. Pay does not change. The breaker limits how far depositors can fall behind; it never decides what the curator is paid.

**Automation.** [`ZenithReactive`](src/ZenithReactive.sol) on Reactive Lasna subscribes to a Cron tick. On each tick it asks Reactive to call [`ZenithKeeper`](src/ZenithKeeper.sol) on Unichain Sepolia, which visits every sleeve and does one thing for each, in this order: settles it if its period is over, trips its breaker if it is 5% behind its best, closes it if its bond falls short, takes a rebalancing step if it is passive and still lopsided, or releases its vested slash. Checking the breaker also records the sleeve's best against the control. Everything the keeper does is also a public function, so Zenith keeps working if Reactive stops.

---

## The hard parts

### A benchmark that concentration cannot game

A concentrated range holds several times the liquidity per dollar, so it multiplies fees and losses alike. Compared with full-range capital per dollar, a curator who parks one narrow range looks brilliant in a choppy market and negligent in a trend, without doing anything. [`test/ZenithBenchmark.t.sol`](test/ZenithBenchmark.t.sol) shows this on a real PoolManager. Zenith compares per unit of liquidity instead, against the control's long-run average, and the scoring tests pin the result: a static narrow range and a copy of the control score zero, within 1e9 wei, while the static range's raw result is more than 0.1 tokens either way, and an idle sleeve never starts a period at all.

Liquidity added during a period earns the control's long-run average for free, so the score subtracts that drift. Liquidity is scored against where the period started, not where it is now: scoring against current liquidity is one of the bugs the mutation check plants, and the tests catch it.

### Prices that can be pushed within a block

Scores and bonds are valued at the pool's own price, which anyone can move for a moment. Before the first swap of each block, `beforeSwap` records the pool's price, and every checkpoint, rebase and bond check uses that block-open price. The hook's own swaps, which move a tripped sleeve towards full range, do not call `beforeSwap`: Uniswap v4 skips the hook when the hook itself is the swapper. So every Zenith action records the open too, at the checkpoint it starts with. In v2 it did not, and an external audit used that to move the "open" inside one block ([below](#what-an-external-audit-found)). The hook returns no delta and no fee override, so a trader pays exactly what they would in a plain 0.30% pool, and the pool stays routable.

In [`test/ZenithAttacks.t.sol`](test/ZenithAttacks.t.sol), a curator that has cut its liquidity pushes the price with a 300-token swap just before settlement, then pushes it back.

| Settlement | Excess |
| --- | --: |
| No push | -0.000000000000000004 |
| Pushed inside the block | -0.79 |
| The same push held into the next block | **+37.10** |

Inside the block, the push earns nothing; the lower score is the fees the push itself paid. The last row is what the clamp prevents: to get it, a push must survive a whole block open to arbitrage. Bonds use the same price, so a push can neither force-close a bonded sleeve nor let an under-bonded curator shape.

### Five attacks our own tests found

We attacked Zenith's own rules, and five attacks worked:

- **Deposit sandwich.** Deposits used to land as idle tokens while buying shares of everything, positions included. Depositing ten times the sleeve just before a large swap and withdrawing just after took **91%** of the fees the existing depositor's positions earned. Deposits now add their share of liquidity to every range. The same attack now leaves the existing depositor exactly where it would be if the attacker had added that liquidity to the pool directly (200.0268 against 200.0268, 2 wei apart). A fuzz test over random shapes, prices and offers found and fixed a 3-wei overcharge on very large deposits along the way.
- **Reshaping at a pushed price.** Found after the first deployment. A curator with its own liquidity outside Zenith pushes the price up through it, reshapes its sleeve into a narrow range just below the pushed price, and pushes the price back down through the sleeve. In one block, the sleeve's depositors lost **7.80 tokens**, 3.9% of the sleeve, and the curator came out **6.86** ahead, more than any slash would take back. Liquidity can now only be added while the price is within 30 ticks of the block's opening price, in a reshape, a deposit or a control redeploy. Removing liquidity is never blocked.
- **Poking the control.** Anyone can checkpoint the control. Poking it at the far end of a price excursion gave the control a checkpoint the curator's sleeve did not get, so the excursion counted against the control and not the curator: a curator who never changed anything scored **+1.18 tokens** for one excursion, 20% of it payable from its depositors. Every checkpoint now values every sleeve, so each curator is compared with the control over exactly the same intervals, and the same excursion moves that score by 0.0036. That holds for an excursion that stays inside the curator's range; one that leaves it is [a different story](#a-static-range-the-price-leaves-is-not-scored-at-zero).
- **Force-closing a curator with a deposit.** A sleeve's bond must cover 5% of its value, and a deposit grows the value. One deposit twenty times the sleeve made a curator bonded at twice the minimum look under-bonded, and anyone, the keeper included, could then force-close it and pull every depositor's liquidity out of the pool. A deposit into a managed sleeve now reverts if it would outgrow the curator's bond: the curator decides how big its sleeve can get by how much it bonds.
- **Slash sandwich.** Settlement runs on a known schedule. Depositing heavily just before a slashing settlement and leaving just after would have taken about 90% of the compensation. Slashes are now released over the next week, as Yearn v3 vaults unlock profits, and an attacker who stays an hour takes **0.5%**.

| Attack | Result |
| --- | --- |
| Push the price around settlement | Earns no fee inside the block |
| Push the price to force-close a bonded sleeve | Fails inside the block, whether pushed by a trade or by the hook's own rebalancing swaps |
| Push the price to shape with too small a bond | Fails inside the block |
| Wash-trade through one's own range | Raises the score by 3.38 and pays a fee of 0.68, but the curator ends 5.29 tokens poorer |
| Poke the control at the far end of a price excursion inside the curator's range | Moves a static curator's score by 0.0036, from 1.18 before the fix |
| Reshape at a pushed price, then push it back through the sleeve | Refused inside the block; across blocks the move must survive a block of arbitrage |
| Deposit or redeploy the control at a pushed price | Refused inside the block |
| Deposit twenty times a sleeve, then force-close it | The deposit reverts, shaped sleeve or not; a bigger bond lets the sleeve grow |
| Deposit sandwich around a large swap | Exactly as good as adding the liquidity directly |
| Slash sandwich around a settlement | Takes 0.5% of the slash |
| Spike the price to trip a sleeve's breaker | Fails inside the block: both values use the block-open price, which the hook's own swaps no longer move |
| Sandwich the swap that rebalances a tripped sleeve | The swap only starts within 30 ticks of the block-open price and stops 100 ticks on |

Every current number is from the test of the same name; a figure from before a fix is what the same test showed on the earlier code. The full threat model, including what is argued but not tested, is in [`docs/threat-model.md`](docs/threat-model.md).

### What an external audit found

On Nov 30 we had the second deployment audited by a fresh reviewer working from the code alone, with proofs of concept on a fork of the live contracts. Each finding was checked against the code before anything was fixed, and every fix has a regression test in [`test/ZenithAuditFixes.t.sol`](test/ZenithAuditFixes.t.sol) and a planted bug in the mutation check. The third deployment carries the fixes; the second is archived with them listed in [`deployments/v2/`](deployments/v2/).

| Finding | What the audit showed on v2 | Fix |
| --- | --- | --- |
| The hook's own swap moved the block-open price | Rebalancing a tripped sleeve is the hook swapping, which skips `beforeSwap`, so the block's open was never recorded and every later check took the moved price as the open. Chained rebalances moved it 100 ticks a step: on a fork of the live pool, 1,000 ticks in one block. With it, the reshape-at-a-pushed-price attack worked again inside one block (depositors **-6.15**, curator **+5.37**), a bonded sleeve was force-closed in four steps, and an honest sleeve was tripped | Every checkpoint records the open. The hook's swaps now move the price at most one bounded step from the real open per block, and liquidity added after them is refused (`PriceMoved`) |
| The fee cap could be raised after the fact | The running excess is public, so a curator topped up its bond just before a winning settlement: a fee of **14.99** instead of 10.20, and the top-up came back out later | The cap is the bond held through the period |
| No control, no benchmark, still paid | With the control withdrawn, a curator kept shaping, a static range was paid 0.22 on its raw fees, and the breaker was off | Without a live control, a curator sleeve cannot shape or take deposits, can be closed, and is not scored |
| A tripped curator could resume | Once the price came back, a tripped curator resumed with its depositors still in, at 0.954 of its best | A trip is recorded; after one, the curator resumes only once every depositor has left |
| Unshaped sleeves could be force-closed | A sleeve funded before its bond, or a curator stepped down to idle, could be force-closed by anyone, which also made the first finding free to set up | A forced close needs liquidity placed, and every deposit needs a bond that covers it |
| The control refused deposits once deployed | `fund(0)` reverted, live | The control is always open to deposits |

The audit also found what no code change in time could fix: [a static range the price leaves is not scored at zero](#a-static-range-the-price-leaves-is-not-scored-at-zero). Its smaller findings are in the threat model, and the frontend ones are fixed: one failed RPC request no longer drops the event history, and trades now carry a price limit.

### A static range the price leaves is not scored at zero

The score compares every unit of a curator's liquidity with the control's result per unit. That is exact while the price is inside the curator's range. Once the price leaves the range, the range stops earning fees and stops losing to price moves, while the control goes on doing both, and the score counts the difference as if the curator had pulled its liquidity out. A curator who never touches its range is then scored as if it had timed something. Worse, the result depends on when checkpoints fall, and anyone can make one.

In the audit's tests, one excursion out of a ±600-tick range scored a static curator **-1.94** if nobody poked during it, and **+74.94** if someone poked at its far end; in a one-tick-spacing range, -89.5 or -1,689.5. A curator who knows this can collect a fee without skill, up to its bond; settlement's symmetry and the cap bound it, but do not remove it. The model behind the scoring table above never lets liquidity leave its range, so it could not see this.

The fix is a range-aware counterfactual: score each range against its own fee growth and its own loss between checkpoints, not the control's. That is a rewrite of the scoring core and does not fit in the hook's last bytes, so it is the main open problem of this design, and listed in the limits below.

### A breaker for the loss the score cannot see

The score is built to ignore price exposure, so a curator can lose depositors money without scoring badly. The breaker watches value instead. Three details made it more than a threshold:

- **A one-sided sleeve cannot simply go to full range.** A range the price has moved through holds only one token, and full range needs both. A tripped sleeve places what fits at full range, then swaps half of the rest through the pool. The swap only starts within 30 ticks of the block-open price and moves the price at most 100 ticks (about 1%), which bounds what a sandwich could take. In a thin pool the remainder waits for the next step: while more than 5% of the sleeve sits idle, anyone can take a step, the keeper does on every tick, and arbitrage restores the price in between.
- **Fees not yet collected count.** The control collects its fees at every checkpoint, a curator's sleeve only at its own. Left out, a curator earning well would look behind the control and could trip. The settler reads each position's uncollected fees from the PoolManager, and the bond check uses the same valuation.
- **It trips from the best, not the start.** A sleeve that gets ahead and then gives back 5% trips too, so a depositor who joined at the top is covered as well.

A curator closed for a short bond can resume once it bonds again and is within 5% of its best. After a breaker trip, it can resume only when every depositor has left, which resets the breaker: depositors who took the loss are never handed back to the curator who made it. The settler records which of the two happened; in v2 it did not, and a tripped curator could resume once the price came back.

| Test, in [`test/ZenithBreaker.t.sol`](test/ZenithBreaker.t.sol) | Result |
| --- | --- |
| A curator bets one-sided below the price, and the price keeps falling | Depositors end at **0.892** of the control with the breaker, **0.858** without |
| A sleeve 1.3% ahead of the control gives it back | Trips at 0.958, 5.4% below its best |
| Twenty rounds of trading around a narrow range | Never trips |
| A price spike inside the block | Cannot trip it |
| A sleeve earning more fees than the control, before it collects them | Counted ahead of the control, not behind |
| The rebalancing swap | Moves the price at most 100 ticks |

The first row shows the breaker's limits. It did not hold the loss to 5%. The sleeve tripped about 5% behind, then walked into full range over several steps while the price kept falling, paying the pool's fee and price impact on the way. The breaker cuts a losing bet short; it does not guarantee 95% of passive.

On mainnet, we replayed the six vaults of the study with the breaker, on daily samples and assuming a one-off rebalancing cost of 0.5% ([`evidence/BREAKER.md`](evidence/BREAKER.md)):

| Breaker | Vaults better off than as they ran | Worst vault against passive |
| --- | --: | --: |
| 3% | 5 of 6 | -35.1% to -4.2% |
| **5%, Zenith's** | **5 of 6** | **-35.1% to -8.3%** |
| 10% | 4 of 6 | -35.1% to -16.2% |

It has a cost. At 5%, the one vault that ran ahead of passive, `0x9ad8`, tripped late in its life and ends at -1.1% instead of +2.1%. The breaker compares total value, so it can also trip on bad luck. A 3% breaker did better on these six vaults, but six vaults are too few to tune on, and a tighter breaker trips more often on ordinary noise, each time paying for a rebalancing swap and locking out a curator.

### Fitting under 24 KB

The hook holds every sleeve's positions, so its flows run in its own context. At 25.1 KB it was over the limit. Valuation and deposit maths moved into a linked library, `ZenithMath`, and bonds, settlement and the circuit breaker into a separate contract, `ZenithSettler`, which the hook trusts for one entry point. The settler is also what the automation calls. The breaker's rebalancing swap pushed the hook over again. The swap now lives in the library as an external function, which runs in the hook's own context, and the hook is compiled for size, at 200 optimizer runs.

| Contract | Runtime size | Compiler |
| --- | --: | --- |
| `ZenithHook` | 24,539 B | 0.8.26 |
| `ZenithSettler` | 14,350 B | 0.8.26 |
| `ZenithKeeper` | 4,968 B | 0.8.30 |
| `ZenithMath` | 4,000 B | 0.8.26 |
| `ZenithReactive` | 2,502 B | 0.8.30 |

The hook has 37 bytes to spare, which is why new features go into the settler and keeper.

### Automation that has to run on someone else's network

Our first Reactive contract was built on Reactive's legacy library. It deployed and verified, but Lasna never counted its subscriptions and it never reacted: Reactive had moved to Reactive Omni, with a new system contract, `react` called directly, and callbacks requested from the system contract. We rebuilt the keeper and reactive contract on [`reactive-lib-omni`](https://github.com/Reactive-Network/reactive-lib-omni), which needs Solidity 0.8.29 or later, while the deployed hook stays on 0.8.26. The two meet through ABI-identical interfaces ([`src/interfaces/IZenith.sol`](src/interfaces/IZenith.sol)), and the tests deploy the new contracts from their compiled artifacts.

The keeper accepts a callback only from Reactive's callback proxy, and only when the proxy reports that our own reactive contract asked for it. One failing sleeve never blocks the others, and a sweep that runs low on gas stops before a sleeve it might not finish and resumes there on the next tick. Every checkpoint values every sleeve, so the heaviest sweeps are of a full pool, three curators with four ranges each. A whole sweep that settles all three and pays a fee costs 2.62M gas, one that settles and slashes 2.15M, one that trips a breaker 1.96M and one that force-closes 1.66M ([`test/ZenithReactive.t.sol`](test/ZenithReactive.t.sol)). Each is a whole sweep, so one sleeve's visit costs less, and each fits inside the 3.5M the keeper keeps back for a single sleeve. The keeper asks Reactive for 5M per callback, so every tick finishes at least one sleeve. Reactive's relayer honours the requested limit: the first callback on this deployment arrived with exactly 5,000,000 gas and used 362,064.

---

## Gas

Measured by [`test/ZenithGas.t.sol`](test/ZenithGas.t.sol) with Foundry 1.10.1, the version CI pins, through the test router. Every contract the call touches is cooled first, as in a fresh transaction, and the figures exclude the 21,000 base cost. The hookless pool has the same tokens, fee and liquidity, and every case starts from the same state.

| Swap | Gas | Over a hookless pool |
| --- | --: | --: |
| Hookless pool, first swap | 125,571 | |
| Zenith, first swap of the block | 137,793 | +12,222 |
| Hookless pool, later swap | 125,538 | |
| Zenith, any later swap in the block | 132,617 | +7,079 |

The first swap of each block writes one slot, the block's opening price; every later swap only reads it. Swaps never touch sleeves, scores or bonds; that work happens when curators, depositors and the keeper act.

| Operation | Gas |
| --- | --: |
| `fund`, one-range sleeve | 562,110 |
| `withdraw` a tenth, one-range sleeve | 297,701 |
| `setShape`, one range to four | 800,184 |
| `poke`, one range | 172,706 |
| `poke`, four ranges | 279,506 |
| `settle`, four ranges | 559,468 |

Every operation checkpoints the control as well as the sleeve, which is most of its cost.

---

## Security and testing

```bash
forge test                                        # 122 tests; Foundry 1.10 counts the 6 invariants as one, so 117
forge test --match-contract ZenithGasTest -vv     # the gas tables above
forge test --match-contract ZenithAttacksTest -vv # the attack numbers above
forge test --match-contract ZenithBreakerTest -vv # the breaker numbers above
script/mutation.sh                                # plants 34 bugs, expects every one caught
```

- **Invariants** ([`test/invariant/`](test/invariant/)): a handler drives random funding, withdrawals, reshapes, swaps, pokes and control redeploys, 64 calls deep in CI and 128 in the deep profile. After every call:
  1. the per-sleeve ledger equals the ERC-6909 claims the hook holds
  2. every stored range exists in the PoolManager with exactly that liquidity
  3. the hook never holds loose tokens
  4. **curators never hold funds**
  5. every share is owned
  6. a sleeve's collected fees never decrease
- **Twin positions:** every sleeve and the control earn exactly what a standalone v4 position with the same range and liquidity earns, to the wei, fuzzed over random swaps ([`test/ZenithTwinFees.t.sol`](test/ZenithTwinFees.t.sol)).
- **Attacks:** the thirteen attack tests above, the scoring tests for every no-skill strategy, the nine breaker tests, and nine regressions for the audit's findings ([`test/ZenithAuditFixes.t.sol`](test/ZenithAuditFixes.t.sol)).
- **Mutation check:** [`script/mutation.sh`](script/mutation.sh) plants 34 bugs one at a time, such as a shared position salt, a one-wei fee skim, scoring against current liquidity, spot-price valuation, a checkpoint that skips the other sleeves, a deposit that outgrows the bond, an uncapped fee, a breaker that never trips, a tripped curator who can still shape, uncollected fees left out of a sleeve's value, and a reactive contract that trusts a lookalike Cron event. Eleven were added for the audit: one per fix, such as a checkpoint that does not record the block-open price or a tripped curator who can resume, and the gaps its own mutants showed, such as a slash larger than the bond or a release that does not advance. The tests catch all 34.
- **Coverage:** 96.4% of lines, 95.7% of statements, 97.7% of functions and 85.2% of branches across `src/`, measured with Foundry 1.10.1 (`forge coverage --ir-minimum --report summary --no-match-coverage "(^test|^script|^lib/)"`).
- **No admin.** The hook has no owner, no upgrade path and no pause, and every parameter is a constant. The initializer can bind one pool and set the settler once. The reactive contract's deployer can name its keeper once, and can retire the reactive contract, which stops the automation and returns its REACT balance; every action it triggered stays a public function.

Identity never comes from a hook callback's `sender`, which is the router. Deposits, shapes and bonds go through Zenith's own entry points and use `msg.sender`.

---

## Hook permissions

| Callback | Why |
| --- | --- |
| `beforeInitialize` | Binds the hook to the first pool its initializer creates, rejects any other pool, and rejects native ETH. |
| `beforeSwap` | Records the pool's price before the block's first swap, so valuations use the block-open price. Returns no delta and no fee override. |

No callback changes a swap. The pool has a static 0.30% fee and routes like any other.

## Parameters

| Parameter | Value | Why |
| --- | --- | --- |
| Sleeves | 4: the control and up to 3 curators | Every checkpoint values every sleeve, so the heaviest sweep of a full pool, about 2.6M gas, must fit one Reactive callback |
| Ranges per sleeve | 4 | Bounds the gas of a reshape, a checkpoint and a forced close |
| Period | 7 days | Long enough for skill to show over noise, short enough to settle often |
| Curator share | 20% of new highs and of new lows, each capped at the bond (for the fee, the bond held through the period) | The same share and the same cap both ways, so luck nets to zero and a gamble has no upside the bond does not match |
| Minimum bond | 5% of the sleeve's value, at the block-open price, after every deposit | First-loss capital ahead of depositors, the limit on how big a sleeve can grow, and the trigger for a forced close |
| Slash release | Evenly over the next period | Takes the prize out of sandwiching a settlement |
| Circuit breaker | Trips 5% below a sleeve's best value per share against the control's | Limits the loss the score does not measure; see the replay above for 3% and 10% |
| Rebalancing swap | Starts within 30 ticks of the block-open price, moves it at most 100 ticks a step | Bounds what a sandwich can take from a tripped sleeve |
| Steady price for adding liquidity | Within 30 ticks (about 0.3%) of the block's opening price | Stops liquidity being placed at a pushed price and then traded through; ordinary trading in a block stays well inside it |
| Cron schedule | Cron1000, every 1,000 Lasna blocks (about 18 minutes) | Settles within minutes of a period's end and catches a falling bond quickly |
| Keeper gas | 3,500,000 kept back per sleeve, 5,000,000 per callback | The heaviest sweep measured, settling a full pool with a fee, costs about 2.6M in all; every tick finishes at least one sleeve and resumes from the next |
| Pool fee | 0.30%, static | |

---

## Live on Unichain Sepolia and Reactive Lasna

Deployed on Nov 30, 2026: the third deployment, with the fixes for what an external audit found in the second ([`deployments/v2/`](deployments/v2/)). Every contract, demo tokens included, is verified on [Sourcify](https://sourcify.dev/); the demo tokens are solmate's `MockERC20`.

| Contract | Chain | Address |
| --- | --- | --- |
| ZenithHook | Unichain Sepolia | [`0x9d0eFd06215899F5614f7aC527c729e3Dd6dE080`](https://sepolia.uniscan.xyz/address/0x9d0eFd06215899F5614f7aC527c729e3Dd6dE080) |
| ZenithSettler | Unichain Sepolia | [`0x0F88c668bc4FD2eb23aC8C8Bff596B55Eb84bA69`](https://sepolia.uniscan.xyz/address/0x0F88c668bc4FD2eb23aC8C8Bff596B55Eb84bA69) |
| ZenithMath | Unichain Sepolia | [`0x3726D22Ad77017227c9E139a73DAE1A0a53Dc314`](https://sepolia.uniscan.xyz/address/0x3726D22Ad77017227c9E139a73DAE1A0a53Dc314) |
| ZenithKeeper | Unichain Sepolia | [`0x40E93646c2E31f390E734C62b33f9A7e589aC95A`](https://sepolia.uniscan.xyz/address/0x40E93646c2E31f390E734C62b33f9A7e589aC95A) |
| ZenithReactive | Reactive Lasna | [`0xCdd97A3B6D5A4c1426aa6A92DC576443428Da5f7`](https://lasna.reactscan.net/address/0xCdd97A3B6D5A4c1426aa6A92DC576443428Da5f7) |
| zUSD, demo token0 | Unichain Sepolia | [`0x40ADac60aae076D45Ad6D2cd38CC19EA16049E05`](https://sepolia.uniscan.xyz/address/0x40ADac60aae076D45Ad6D2cd38CC19EA16049E05) |
| zETH, demo token1 | Unichain Sepolia | [`0xF854d8AB5F8A53D78c17b16062E60eE0308e5d0f`](https://sepolia.uniscan.xyz/address/0xF854d8AB5F8A53D78c17b16062E60eE0308e5d0f) |
| Uniswap v4 PoolManager | Unichain Sepolia | [`0x00B036B58a818B1BC34d502D3fE730Db729e62AC`](https://sepolia.uniscan.xyz/address/0x00B036B58a818B1BC34d502D3fE730Db729e62AC) |

Pool ID: `0xd1a2777327b2191da0ee9fff67c0878435a7c660a30d9291278df6e6c7251c2e` (0.30% fee, tick spacing 60). [`script/Demo.s.sol`](script/Demo.s.sol) added an ordinary LP's liquidity, funded the control with 100 of each token, opened a curator sleeve bonded with 20 zETH, funded it with 100 of each and gave it a two-range shape, and traded through it.

**The automation runs live.** The first Cron callback reached the keeper in [`0x085d…2e8`](https://sepolia.uniscan.xyz/tx/0x085d14ff62defa1085023c5aea47a917bb8ba0e279a333e9b41da526963632e8): Reactive's relayer called the callback proxy, the proxy called `ZenithKeeper.tick`, and the keeper swept the pool's curator sleeve (`Swept(1, 0, 0, 0, 0)`: visited, nothing due yet). Each tick since leaves the same event on the [keeper](https://sepolia.uniscan.xyz/address/0x40E93646c2E31f390E734C62b33f9A7e589aC95A).

The first two deployments are still on chain, with the problems that retired them, in [`deployments/v1/`](deployments/v1/) and [`deployments/v2/`](deployments/v2/). Our first keeper and reactive contract, built on Reactive's legacy library, are in [`deployments/legacy/`](deployments/legacy/).

### Trade through the pool yourself

The demo tokens are open-mint. With a little Unichain Sepolia ETH, mint some zUSD, approve Uniswap's test router and sell it into the pool. The hook runs on the swap:

```bash
RPC=https://sepolia.unichain.org
ZUSD=0x40ADac60aae076D45Ad6D2cd38CC19EA16049E05
ZETH=0xF854d8AB5F8A53D78c17b16062E60eE0308e5d0f
HOOK=0x9d0eFd06215899F5614f7aC527c729e3Dd6dE080
ROUTER=0x9140a78c1A137c7fF1c151EC8231272aF78a99A4

cast send $ZUSD "mint(address,uint256)" <your address> 10ether --rpc-url $RPC --account <keystore>
cast send $ZUSD "approve(address,uint256)" $ROUTER $(cast max-uint) --rpc-url $RPC --account <keystore>
cast send $ROUTER \
  "swap((address,address,uint24,int24,address),(bool,int256,uint160),(bool,bool),bytes)" \
  "($ZUSD,$ZETH,3000,60,$HOOK)" "(true,-1000000000000000000,4295128740)" "(false,false)" 0x \
  --rpc-url $RPC --account <keystore>
```

Then read what the curator sleeve has collected, and the price the hook values it at:

```bash
cast call $HOOK "getSleeve(uint256)((address,uint128,uint128,uint128,uint128,bool))" 1 --rpc-url $RPC
cast call $HOOK "blockOpenPrice()(uint160,int24)" --rpc-url $RPC
```

### Every function on a fork, with time moved forward

A settlement happens once a week, which a demo cannot wait for. The app can run against a local fork of the live chain instead, where the clock can be moved forward:

```bash
anvil --fork-url https://sepolia.unichain.org                         # a local copy of the live deployment
cd frontend && npm install && VITE_UNICHAIN_RPC=http://127.0.0.1:8545 npm run dev
```

Open the local address it prints. The app connects its own **Fork wallet** at once, the only wallet it offers on a fork: it needs no browser extension and sends from anvil's test accounts. A panel in the corner switches between acting as a curator, a depositor, a trader or sleeve 1's live curator, and moves the fork's clock forward by an hour, a day or a week. Every action in the app then works as it does live, including settling a period, releasing a slash, and a curator stepping down and taking its bond back. Reactive Network does not reach a fork, so there you run the keeper with **Run the keeper yourself**. Nothing on the fork touches the live chain.

### Deploy your own

```bash
forge script script/Deploy.s.sol         --rpc-url https://sepolia.unichain.org --broadcast --account <keystore>
forge script script/DeployReactive.s.sol --rpc-url https://lasna-rpc.rnk.dev/   --broadcast --account <keystore>
forge script script/DeployKeeper.s.sol   --rpc-url https://sepolia.unichain.org --broadcast --account <keystore>
forge script script/SetKeeper.s.sol      --rpc-url https://lasna-rpc.rnk.dev/   --broadcast --account <keystore>
forge script script/Demo.s.sol           --rpc-url https://sepolia.unichain.org --broadcast --account <keystore>
```

The reactive contract comes before the keeper because the keeper must know its address. Without `POOL_MANAGER` set and off Unichain Sepolia, `Deploy.s.sol` deploys a fresh PoolManager, which is how the scripts run on a local anvil node. Addresses are written to [`deployments/`](deployments/).

---

## Honest limits

- **Skill takes time to show.** The study's intervals are wide, and so will a curator's be. Symmetric settlement makes a lucky week and an unlucky one cancel on average, but a curator can still be paid for a lucky run before an unlucky one takes it back from the bond. The bond is the limit of what depositors can recover.
- **A curator who never changes its liquidity earns nothing,** by design. Zenith pays for timing liquidity, not for choosing a range once.
- **A static range the price leaves is not scored at zero.** The main open problem of this design, [described above](#a-static-range-the-price-leaves-is-not-scored-at-zero): once the price leaves a curator's range, the score depends on when checkpoints fall, and a curator who knows this can collect a fee without skill, up to its bond. The fix, a range-aware counterfactual, does not fit in this hook.
- **The control is real capital.** It earns the passive return for whoever funds it. A pool with an empty control has no benchmark, so its curators cannot shape or take deposits, their sleeves can be closed, and nothing is scored.
- **A price held across a block** is not clamped, and liquidity can be added at it. It is open to arbitrage for that block, and the attack tests show the size of the prize.
- **Depositors still carry the range's price exposure.** Zenith scores and pays for how a curator times liquidity, not for the price exposure its range takes on. A range can leave depositors behind a passive LP through price exposure alone, and that part of the loss is not slashed; in the study above, the Alpha Vault returned −13.5% while passive made +0.8%. Of the loss the score does measure, the bond repays 20%, up to its size, and depositors bear the rest. A curator cannot take the money, but it chooses where it sits. The circuit breaker limits how far this goes: a sleeve 5% behind its best against the control is moved to passive. That limit is not exact, as the breaker's tests show.
- **A trip costs something.** A tripped sleeve pays the pool's fee and price impact to get back to full range, over several steps in a thin pool, and keeps losing while it walks there. The breaker compares total value, so it can trip on bad luck, and in the mainnet replay it cut the one vault that was ahead from +2.1% to -1.1%. A tripped curator stays locked out until every depositor has left.
- **Who Zenith is for.** In the study, no vault showed significant skill, and a curator is paid 20% of excess skill. An average curator should therefore expect about nothing, and still has to lock a bond. Zenith is for curators who believe they have a real edge, a market-making desk for instance, and want to prove it in public; and for depositors who would rather pay only for an edge that shows up against a twin than for total return.
- **Leaving before a settlement** means a depositor neither pays its share of that period's fee nor receives its share of a slash. Funds handle this with fee equalisation; Zenith does not yet.
- **The keeper's ETH can be drained.** Reactive bills a callback to its recipient even when the recipient rejects it, so anyone can make the keeper pay for callbacks it refuses. That stops the automation, not Zenith: every action stays public, and topping up the keeper restores it.
- **Curator slots are first come, first served.** A pool has room for three curators, and anyone can open a sleeve. Someone could fill the slots to keep curators out; a production version would let an idle sleeve, one with no deposits and no bond, be reclaimed.
- **The control is funded like any sleeve,** and whoever funds it can withdraw. A pool whose control is withdrawn loses its benchmark: its curators can no longer shape, their sleeves can be closed to full range, and a period settled without a control is not scored. Whoever holds every share of the control can therefore void a period's score, a slash included; anyone can deposit into the control to prevent that. A production deployment would fund the control from a contract that cannot withdraw.
- **A slash's release pauses only if someone calls `release` while the sleeve is empty.** If nobody does, a newcomer collects what vested while nobody held the sleeve. The keeper calls it on every tick when nothing more urgent is due, but it can be drained (above).
- **A fee the sleeve could not pay at settlement,** because it held too little token1, is paid when token1 next appears, from whoever holds the sleeve then, depositors who joined later included.
- **The score counts fees when they are collected.** The control collects its fees at every checkpoint; a curator's sleeve only at its own. The breaker and the bond check count uncollected fees, but the score does not. A fee earned in token0 is valued at the price when it is collected, so the two can differ slightly; in the poke test above, by 0.0036 tokens.
- **One pool per hook, token1 bonds and a fixed 7-day period** are choices for this build, not limits of the method.
- **The hook is nearly full,** at 37 bytes under 24 KB. New features go in the settler or keeper.
- **The demo pool uses open-mint test tokens,** so Uniswap's interface does not route to it; trade through [the app](https://zenith-hook.vercel.app) or the router directly.

## Related designs

| Design | How it differs |
| --- | --- |
| Managed vaults on Uniswap v3 (Arrakis/G-UNI, Charm Alpha Vaults, Gamma/Visor) | A manager or a fixed strategy rebalances pooled capital, depositors are judged on total return, and the operator or protocol takes a cut of fees regardless of the result. The study above measures both. In Zenith the curator never holds the capital, is paid only on excess skill against a passive twin, and pays from a bond when it falls behind. |
| Bunni v2 (Uniswap v4 hook) | Liquidity is shaped automatically by a liquidity density function and rebalanced by rules, not by a person. Its auction-managed option lets a manager bid for the right to set the swap fee, but nobody chooses where the liquidity sits, so there is no placement to score. Zenith is for the opposite case: a human curator deciding where liquidity goes, paid only if those calls work. |
| Auction-managed AMMs ([Adams, Moallemi, Reynolds and Robinson, 2024](https://arxiv.org/abs/2403.03367)) | Managers bid rent, paid to LPs, for the right to set a pool's swap fee and keep its fees, so their pay is set by competition up front. They choose the fee, not where liquidity sits. Zenith pays after the fact, on measured excess against a twin, and takes from a bond when the result is negative. |

## Repository

| Path | Contents |
| --- | --- |
| [`src/ZenithHook.sol`](src/ZenithHook.sol) | The hook: sleeves, shapes, depositor shares, the block-open price and scoring |
| [`src/ZenithSettler.sol`](src/ZenithSettler.sol) | Bonds, symmetric settlement, slash release, forced close and the circuit breaker |
| [`src/ZenithMath.sol`](src/ZenithMath.sol) | Position valuation and deposit maths, linked as a library |
| [`src/ZenithKeeper.sol`](src/ZenithKeeper.sol), [`src/ZenithReactive.sol`](src/ZenithReactive.sol) | Reactive Network automation, on Reactive Omni |
| [`src/interfaces/IZenith.sol`](src/interfaces/IZenith.sol) | Interfaces shared between the two compilers |
| [`test/`](test/) | Unit, fuzz, twin-position, scoring, settlement, attack, breaker, Reactive, gas and invariant suites |
| [`script/`](script/) | Deploy, demo, the three Reactive steps, and the mutation check |
| [`deployments/`](deployments/) | Live addresses, the first deployment and the replaced legacy Reactive contracts |
| [`frontend/`](frontend/) | The app: Vite, React and viem. State is read from the contracts directly; event history comes from Blockscout's API through a cached function on the site, and the newest blocks from the RPC |
| [`evidence/`](evidence/) | The mainnet vault study, the scoring-rule attack and the breaker replay, in standard-library Python, reproducible offline |
| [`docs/threat-model.md`](docs/threat-model.md) | Every attack considered, tested or argued, and the known limits |

Built with Foundry, Solidity 0.8.26 (hook, settler, library) and 0.8.30 (Reactive contracts), OpenZeppelin's uniswap-hooks v1.2.1 with Uniswap v4-core and v4-periphery, and Reactive Network's reactive-lib-omni v0.1.0.
