# Threat model

Zenith pays curators for skill measured against a passive control, and takes part of a bond when they fall behind it. Anything that moves money on a score is a target, so we attacked our own rules before anyone else could. Each attack below is a test in [`test/ZenithAttacks.t.sol`](../test/ZenithAttacks.t.sol), run end to end against the real hook, settler and PoolManager. The numbers are from those tests (token amounts, 18 decimals).

Five of these were real holes: the deposit sandwich, which we demonstrated, the slash sandwich, which follows from the same arithmetic, and three found on Nov 28 after the first deployment: a curator reshaping its sleeve at a price it had just pushed, anyone poking the control in the middle of a price excursion, and a large deposit making a bonded sleeve look under-bonded so it could be force-closed. All five are fixed, and each defence has a planted bug in [`script/mutation.sh`](../script/mutation.sh) to prove the tests catch it if it regresses.

On Nov 30 an external audit of the second deployment found six more, including a way around the block-open price itself; they are attack 13 below, fixed in the third deployment. It also found a limit of the scoring rule that no fix in time could remove; that is attack 14, and the first of the known limitations.

## Who can attack

| Actor | What they control |
|---|---|
| Curator | Its sleeve's shape, its own trades in the pool, when it acts within a period |
| Depositor | When it deposits and withdraws, and how much |
| Anyone | Swaps, donations, deposits, calling `poke`, `settle`, `release`, `forceClose`, `observe`, `trip`, `rebalance` and the keeper's `sweep`; deploying reactive contracts that target the keeper |

Curators never hold depositors' funds: the hook executes shapes in the sleeve's own positions, and an invariant test checks that no tokens or claims reach a curator through deposits, withdrawals, reshapes, swaps and pokes. The invariant handler runs without a settler, so the one path that does pay a curator, its fee, is covered by the settlement tests instead.

## Attacks and defences

### 1. Pushing the price around settlement

**Attack.** A curator that has cut its liquidity since the period began moves the price just before settlement. At the pushed price its smaller position seems to have lost less than the control, so the score rises and a fee is paid. It then moves the price back, all in one transaction.

**Defence.** The hook records the pool price before the first swap of each block (`beforeSwap`), and at the checkpoint that starts every Zenith action, because the hook's own swaps skip `beforeSwap` (attack 13). Every checkpoint, rebase and bond check values holdings at that block-open price, so nothing done inside the block can move a score. The hook returns no delta and no fee override, so the pool routes exactly like a hookless one.

**Result.** `test_pricePushAroundSettlementEarnsNoFee`:

| Settlement | Excess |
|---|---|
| Without a push | −0.000000000000000004 |
| After a push in the same block | −0.79 |
| After the same push held into the next block | **+37.10** |

A push inside the block earns nothing; the lower score comes from the fees the push itself paid to the pool. The third row shows why the clamp matters: without it, the same push would have been worth 37 tokens of excess. A push now has to survive a whole block open to arbitrage.

### 2. Pushing the price to force-close a sleeve, or to shape without enough bond

**Attack.** A sleeve's bond must be at least 5% of its value. Someone pushes the price so a bonded sleeve looks under-bonded and calls `forceClose`, or an under-bonded curator pushes it so its sleeve looks small enough to shape.

**Defence.** `ZenithSettler.sleeveValue` uses the block-open price too.

**Result.** `test_pricePushCannotForceCloseABondedSleeve` and `test_pricePushCannotLetAnUnderBondedCuratorShape`. Neither works inside the block. A forced close succeeds only once the moved price has held for a block, at which point the sleeve really is under-bonded.

### 3. Wash trading through one's own range

**Attack.** A curator adds liquidity, then trades back and forth through its own range so its sleeve collects fees that look like good timing.

**Defence.** None is needed in the code. The curator pays every fee in full, gets back only its sleeve's share of them, and is paid 20% of the resulting excess.

**Result.** `test_washTradingCostsTheCuratorMoreThanItEarns`. Twenty round trips of 50 tokens, each ending at the exact starting price, raise the excess by 3.38 and earn a fee of 0.68. The curator ends **5.29 tokens poorer**.

### 4. Deposit sandwich around a large swap (fixed today)

**Attack.** Deposit heavily just before a large swap and withdraw just after, to take the fees that existing depositors' positions earn.

**What we found.** Deposits used to land as idle tokens while buying shares of everything, positions included. In a probe with a deposit ten times the sleeve, the existing depositor kept only 0.021 of the 0.226 in fees it earned alone: **the attacker took 91%**.

**Defence.** A deposit now adds the same fraction of liquidity to every range, mirroring how a withdrawal removes it. The new money is in the pool, earning fees, from the moment it arrives.

**Result.** `test_depositSandwichEarnsNoMoreThanDirectLiquidity`:

| Existing depositor's exit value | Amount |
|---|---|
| No attacker | 200.2508 |
| Attacker adds the same liquidity directly to the pool | 200.0268 |
| Attacker deposits through Zenith | 200.0268 (2 wei apart) |

Depositing through Zenith is now exactly as good as being any other liquidity provider in that range. Just-in-time liquidity still dilutes every LP in a v4 pool, Zenith's and everyone else's; Zenith no longer adds a way to do it without providing liquidity.

A fuzz test (`testFuzz_depositIntoPositionsIsBoundedAndRoundTripsSafely`, 10,000 runs) checks random shapes, prices and offers: a deposit never charges more than offered and an immediate round trip never returns more than was paid. It found a 3-wei overcharge on very large deposits, now fixed.

### 5. Slash sandwich around a scheduled settlement (fixed today)

**Attack.** Settlement runs on a known schedule. Deposit heavily just before a settlement that slashes the curator, then leave, taking compensation meant for the depositors who bore the loss.

**Defence.** The settler holds a slash and releases it evenly over the next period, in the same way Yearn v3 vaults unlock profits gradually. Anyone can call `release`; Reactive Network will call it on a schedule.

**Result.** `test_slashSandwichTakesAlmostNothing`. Against a slash of 0.1288, an attacker who deposits ten times the sleeve and stays an hour gains 0.00066: **0.5%** of the slash. Released all at once, it would have taken its share of the sleeve, about 90%; the mutation check plants exactly that bug and this test catches it.

### 6. Reshaping at a pushed price (fixed Nov 28)

**Attack.** A curator that also has liquidity of its own outside Zenith pushes the price up through it, reshapes its sleeve into a narrow range just below the pushed price, then pushes the price back down through the sleeve. On the way down the sleeve buys at prices that are about to fall; the curator's own position sold at them on the way up. The block-open price protected scores, not this: a reshape moves real tokens at the real price.

**What we found.** In `test_reshapeAtAPushedPriceNeedsTheMoveToSurviveABlock`'s scenario, done in one block, the sleeve's depositors lost **7.80 tokens** (3.9% of the sleeve) and the curator came out **6.86 tokens** ahead. The slash that follows recovers at most 20% of the shortfall, so the attack paid. Deposits and redeploying the control add liquidity at the current price too, so anyone could run a version of it.

**Defence.** Liquidity can only be added while the price is within 30 ticks (about 0.3%) of the block's opening price. Adding liquidity in a reshape, in a deposit into a sleeve with positions, or in `deployControl` reverts with `PriceMoved` otherwise. Removing liquidity is never restricted: liquidity that leaves at a pushed price has already sold high, so withdrawals stay open at any price. A forced close or a breaker trip moves the sleeve to full range, which adds liquidity, so it waits for a steady price, at most until the next block (attack 12).

**Result.** `test_reshapeAtAPushedPriceIsRefused`, `test_depositAtAPushedPriceIsRefused` and `test_controlCannotBeRedeployedAtAPushedPrice` show each path refused, and `test_smallMovesInTheBlockStillAllowReshaping` shows ordinary trading does not stop a curator. Done across two blocks, the attack still works if nobody arbitrages the pushed price for a whole block, and the test logs the same 7.80 tokens: that is the prize an arbitrageur takes instead.

### 7. Poking the control in the middle of an excursion (fixed Nov 28)

**Attack.** Anyone can call `poke` on any sleeve, the control included, and every action on a sleeve used to checkpoint only that sleeve and the control. A curator who pokes the control at the far end of a price excursion gives the control a checkpoint its own sleeve does not get. Measured over two intervals, the excursion costs the control more than the same excursion measured over one costs the curator, so the curator looks skilled.

**What we found.** `test_pokingTheControlMidExcursionPaysNothing`: a curator who never changed anything scored **+1.18 tokens** of excess for one 60-token excursion out and back, 20% of it payable from its depositors.

**Defence.** Every checkpoint values every sleeve at the block-open price, the control first, so every curator is compared with the control over exactly the same intervals. Only the control and the sleeve being acted on collect their fees; the others are valued from their positions and their fees count when they next collect them.

**Result.** The same excursion now moves that curator's score by 0.0036 tokens, the difference in when fees are counted. That is for an excursion that stays inside the curator's range; one that leaves it is attack 14. The cost is gas: each checkpoint values every sleeve, so a pool has room for three curators, and the heaviest whole sweep of a full pool (about 2.6M gas, a settlement of all three that pays a fee) fits one Reactive callback.

### 8. Gambling against a capped downside (fixed Nov 28)

**Risk.** A curator's slash stops at its bond, but its fee did not stop at anything. A curator with no skill and a high-variance strategy then expects to come out ahead: depositors pay for its lucky periods in full, and its unlucky ones only up to its bond.

**Defence.** The fee on a new high is capped at the bond too, exactly like the slash on a new low (`test_feeIsCappedAtTheBond`, `test_slashIsCappedAtTheBond`). A curator can win at most what it has at stake, and bonding more raises both its ceiling and its floor. Since Nov 30 the fee's cap is the bond held through the whole period (attack 13).

### 9. Collecting a slash meant for depositors who left (fixed Nov 28)

**Risk.** If every depositor leaves while a slash is still being released, the release keeps paying into a sleeve nobody holds, and the next depositor collects it.

**Defence.** The release pauses while a sleeve has no shares and resumes where it paused (`test_releasePausesWhileNobodyHoldsTheSleeve`). The pause only takes effect when someone calls `release` while the sleeve is empty. The keeper calls it on a tick when nothing more urgent is due for that sleeve, so normally within a tick or two; if nobody calls it, for instance while the keeper is drained, a newcomer collects what vested meanwhile (the audit measured 86% of a slash). A known limitation.

### 10. Shaping before the control exists (fixed Nov 28)

**Risk.** Without a live control there is no benchmark, so a curator's raw result would count as skill.

**Defence.** `setShape` reverts with `NoControl` until the control has had liquidity in range (`test_shapingNeedsALiveControl`). That check only covers a control that never existed: in v2, once the control was withdrawn, curators kept shaping and were paid on their raw result. Since Nov 30 a curator sleeve without a live control is not bonded, so it cannot shape or take deposits and can be closed, and a period settled without a control is not scored (attack 13).

### 11. Force-closing a curator with a deposit (fixed Nov 28)

**Attack.** A sleeve is bonded while its curator's bond covers 5% of its value, and anyone may force-close a sleeve that falls short. A deposit grows the value. Raised by an outside review of the code and confirmed by test: one deposit twenty times the sleeve made a curator bonded at twice the minimum look under-bonded, and `forceClose`, or the keeper on its next tick, then pulled every depositor's liquidity out of the pool. The attacker's cost was a deposit, a withdrawal and gas.

**Defence.** A deposit reverts with `NotBonded` if it would leave the curator's bond short (`test_aDepositCannotOutgrowTheBond`). In v2 this applied only to a sleeve holding positions, so a curator who stepped down to idle could still be force-closed this way; since Nov 30 it applies to every deposit, and a forced close needs liquidity placed (`test_aDepositCannotOutgrowTheBondOfAnUnshapedSleeve`, `test_anUnshapedSleeveCannotBeForceClosed`). The curator decides how big its sleeve can grow by how much it bonds. A sleeve can still fall short through a price move or a slash, and is then closed as before. With deposits unable to under-bond a sleeve, the keeper's deposit-triggered bond check had nothing left to catch and was removed; the Cron sweep still checks every sleeve's bond on every tick.

### 12. Gaming the circuit breaker (added Nov 28)

The breaker moves a sleeve to full range and locks out its curator once its value per share falls 5% below its best against the control's. Anyone can trip it, and anyone can take a rebalancing step, so each is a lever for an attacker.

- **Tripping a sleeve with a price spike.** Both values are taken at the block-open price, so a push inside the block moves neither (`test_aPriceSpikeCannotTripInsideTheBlock`). In v2 a spike made with the hook's own rebalancing swaps did move it (attack 13).
- **Making a sleeve look behind before it collects.** The control collects its fees at every checkpoint, a curator's sleeve only at its own. Fees a sleeve has earned but not collected are read from the PoolManager and counted (`test_uncollectedFeesCount`; the mutation check plants their omission).
- **Sandwiching the rebalancing swap.** A tripped sleeve that holds mostly one token swaps half the surplus through the pool. The swap only starts within 30 ticks of the block-open price, and it stops 100 ticks from where it started (`test_theRebalancingSwapIsBounded`), so the sleeve always trades within about 1.3% of the block-open price. That holds since Nov 30, when the hook's own swaps stopped moving the recorded open (`test_theHooksOwnSwapKeepsTheBlockOpenPrice`). A swap that would cross within 100 ticks of the pool's minimum or maximum tick reverts, so a sleeve at the price limits cannot be tripped, closed or rebalanced; argued. What a thin pool cannot take waits for the next step. The size of a sandwich's take inside that band is argued, not tested.
- **Delaying a trip or a forced close.** Pushing the price more than 30 ticks from the block-open price just before the keeper's transaction makes the trip revert with `PriceMoved`. The keeper records the failure and moves on, and the next tick tries again. The attacker pays the pool's fee on every push and only delays the trip.
- **Tripping a curator with a gift.** `donate` pays in-range liquidity. A curator whose range is out of range gets none of it, so a large enough donation would put it behind the control. To trip it, the donor must raise the control's value by 5% and give every in-range LP in the pool the same per unit of liquidity. It gains nothing but locking that curator out, and the sleeve's depositors are moved to passive. Argued, not tested.
- **Escaping after a trip.** A tripped curator cannot resume while any depositor remains (`test_resumingAfterATripNeedsAFreshStart`, `test_aTrippedCuratorCannotResumeWhenTheRatioRecovers`), and its bond stays locked while its sleeve holds liquidity, passive or not. Settlement goes on as before, because the breaker never decides pay. In v2, `resume` could not tell a trip from a forced close, and a tripped curator resumed once the price recovered (attack 13).

### 13. Findings of the external audit (fixed Nov 30)

An outside reviewer audited the second deployment from the code alone, with proofs of concept on a fork of the live contracts. Every finding was checked against the code, and each fix has a regression test in [`test/ZenithAuditFixes.t.sol`](../test/ZenithAuditFixes.t.sol) and a planted bug in the mutation check.

- **The hook's own swap moved the block-open price.** `ZenithMath.swapToBalance` runs in the hook's context, so its swap has the hook as `msg.sender`, and v4 does not call a hook on its own swaps. When that swap was the first price move of a block, the open was never recorded, `blockOpenPrice()` fell through to the moved spot price, and the steady-price check before the next rebalance compared spot with spot. Chained rebalances moved the "open" 100 ticks a step: on a fork of the live pool, from tick 100 to 1,100 in one block. With a free passive sleeve to rebalance (see the forced-close finding below), attack 6 worked again inside one block (depositors -6.15, curator +5.37), a sleeve bonded at 10.2 on 200 was force-closed after four steps, and an honest sleeve was tripped. **Fix:** the checkpoint that starts every Zenith action records the open. The hook's swaps then move the price at most one bounded step from the real open per block (`test_theHooksOwnSwapKeepsTheBlockOpenPrice`), and adding liquidity after them is refused (`test_noReshapeAtAPriceTheHooksSwapMoved`). Swaps through the pool cost the same gas as before.
- **The fee cap could be raised after the result was known.** The cap was the bond at settlement, and the period's excess is public. A curator topped up its bond only when winning: a fee of 14.99 instead of 10.20, and the top-up came back out after stepping down. **Fix:** the cap is the bond held since the last settlement; bond posted before the curator first shapes counts at once (`test_aLastMinuteTopUpDoesNotRaiseTheFeeCap`).
- **A withdrawn control left curators managing.** See attack 10. **Fix:** without a live control, a curator sleeve is not bonded and a period is not scored (`test_withoutAControlCuratorsCannotShapeAndAreNotPaid`).
- **A tripped curator could resume.** See attack 12. **Fix:** the breaker records a trip, and after one `resume` needs an empty sleeve.
- **Unshaped sleeves could be force-closed.** A sleeve with depositors but no bond yet, or whose curator had stepped down to idle, could be closed by anyone, which swapped its depositors' tokens through the pool, locked the curator out, and gave the first finding a free passive sleeve to rebalance. **Fix:** see attack 11.
- **The control refused deposits once deployed.** `fund(0)` checked a bond the control can never have, and `forceClose(0)` was callable. **Fix:** the control is always bonded and never closable (`test_theControlTakesDepositsOnceDeployed`).

The audit's frontend findings are fixed too: one failed RPC request no longer drops the event history, and trades carry a price limit from their quote.

### 14. A static range the price leaves (open)

**Risk.** The score charges every unit of a curator's liquidity the control's result per unit. While the price is inside the curator's range, the two earn and lose alike. Once it leaves, the range stops earning fees and stops losing to the move while the control does not, and the drift term then treats the range as liquidity the curator pulled. A static range is scored as timing, and how much depends on where checkpoints fall, which anyone can choose by poking.

**What the audit found.** A static ±600-tick range, one excursion out of it: **-1.94** of excess if nobody pokes, **+74.94** if the far end is poked. A one-tick-spacing range on a 180-token sleeve: -89.5 or -1,689.5. A static curator collected a fee of 14.99 from its depositors this way. The scoring-rule study ([`evidence/SCORING.md`](../evidence/SCORING.md)) modelled liquidity as always in range, so it could not see this.

**Why it is open.** A real fix scores each range against its own counterfactual: its fee growth inside, and its own loss between checkpoint prices. That replaces the scoring core and does not fit the hook's last bytes before the deadline. Symmetric settlement and the cap at the bond held through the period bound what it can pay; they do not remove it.

## Argued, not yet tested

- **Griefing another sleeve.** Trading heavily can lower the score of a sleeve whose liquidity is below its period-start level, as in row two of attack 1. The attacker pays the pool's fee on all of that volume (0.9 tokens for the 300-token push) to cause a slash of 20% of the drop (about 0.16), and gains nothing.
- **Donations.** `donate` pays in-range positions directly. A curator donating to its own range pays all in-range LPs to get back its share, which is wash trading with no trade. Scores are taken from holdings, never from `feesAccrued`, so a donation cannot be misread.
- **Period-boundary timing.** A curator can cut liquidity just before a period closes, so the next period's baseline is low. Liquidity added later is then scored against the control's long-run average, which makes the period a bet on beating that average. The high- and low-water marks pay gains and slash losses alike, so the bet has no expected edge.

## Known limitations

- **A static range the price leaves is not scored at zero** (attack 14). The main open problem.
- **A price held across a block.** The clamp and the steady-price rule make in-block pushes free of effect, not multi-block ones. A push that survives a block is exposed to arbitrage for that block. On a chain with private ordering, a well-funded attacker could still try it, and the attack tests show the size of the prize.
- **Leaving before a settlement.** A depositor who withdraws before settlement neither pays its share of that period's curator fee nor receives its share of a slash. Funds handle this with fee equalisation; Zenith does not yet.
- **Draining the keeper's ETH.** Reactive bills a callback to its recipient even when the recipient rejects it. Anyone can deploy a reactive contract that requests callbacks to `ZenithKeeper`: the keeper refuses them, but each still costs it gas, and a keeper in debt receives nothing. This stops the automation, not Zenith. Settlement, release and forced close stay public functions anyone can call, and topping up the keeper and calling `coverDebt` restores it.
- **Curator slots are first come, first served.** Three per pool, and anyone can open one, so someone could fill them. A production version would let an idle sleeve be reclaimed.
- **The control's funder can withdraw it,** which removes the benchmark: curators stop shaping, their sleeves can be closed, and periods are not scored. Whoever holds every control share can therefore void a period's score, slash included; anyone can deposit into the control to prevent it.
- **A slash's release pauses only when someone calls `release` on an empty sleeve** (attack 9).
- **A fee the sleeve could not pay** at settlement, for lack of token1, is paid later from whoever holds the sleeve then, including depositors who joined after.
- **Two source comments are stale** in the deployed code and were left so the verified source matches: `ZenithKeeper`'s per-sleeve allowance comment calls a 2.6M whole sweep one sleeve's visit, and `ZenithReactive`'s callback comment refers to an earlier contract's 3,000,000 limit.
- **The breaker's limit is not exact.** A tripped sleeve keeps losing while it walks into full range, and pays the pool's fee and price impact to get there. In `test_aOneSidedBetTripsTheBreaker` depositors ended 10.8% behind the control, against 14.2% without the breaker. It compares total value, so it can trip on bad luck; on mainnet data it cut the one vault that was ahead of passive ([`evidence/BREAKER.md`](../evidence/BREAKER.md)).
- **One pool per hook, token1 bonds and a fixed 7-day period** are design choices for the hookathon, not limits of the method.
