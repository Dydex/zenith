#!/usr/bin/env bash
# Mutation check for Zenith's accounting, scoring, settlement and attack defences.
#
# Plants one deliberate bug at a time in one of Zenith's contracts and runs the tests that should
# catch it: twin fee tests for accounting, scoring tests for scoring, settler tests for settlement and the attack
# tests for the defences, the Reactive tests for automation. Each bug must make those tests fail ("killed").
# A bug the tests miss ("survived") means the tests are weaker than they claim.
# The original files are always restored, even if the script is interrupted.
#
# Usage: script/mutation.sh
set -euo pipefail
cd "$(dirname "$0")/.."

FILES=(src/ZenithHook.sol src/ZenithSettler.sol src/ZenithKeeper.sol src/ZenithReactive.sol)
BACKUP=$(mktemp -d)
for f in "${FILES[@]}"; do cp "$f" "$BACKUP/$(basename "$f")"; done
restore() { for f in "${FILES[@]}"; do cp "$BACKUP/$(basename "$f")" "$f"; done; }
trap 'restore; rm -rf "$BACKUP"' EXIT

survived=0

# Applies a sed expression, confirms the file changed, runs the given test contract and reports the outcome.
mutate() {
    local name=$1 expr=$2 suite=${3:-ZenithTwinFeesTest} file=${4:-hook}
    restore
    local target
    case "$file" in
        hook) target=src/ZenithHook.sol ;;
        settler) target=src/ZenithSettler.sol ;;
        keeper) target=src/ZenithKeeper.sol ;;
        reactive) target=src/ZenithReactive.sol ;;
    esac
    local original="$BACKUP/$(basename "$target")"
    sed -i "$expr" "$target"
    if cmp -s "$original" "$target"; then
        echo "ERROR    $name: mutation did not apply (source changed?)"
        exit 2
    fi
    if forge test --match-contract "$suite" >/dev/null 2>&1; then
        echo "SURVIVED $name"
        survived=$((survived + 1))
    else
        echo "KILLED   $name"
    fi
}

mutate "all sleeves share one position salt" \
    's/return bytes32(sleeveId);/return bytes32(0);/'
mutate "collected fees are not counted" \
    's/sleeve.fees0 += fees0.toUint128();/sleeve.fees0 += 0;/'
mutate "one wei skimmed on every collection" \
    's/uint256 received = net.toUint256();/uint256 received = net.toUint256() - (net > 1 ? 1 : 0);/'

# The fee-collection loop in _poke skips its last range.
poke_loop=$(awk '/function _poke\(/{f=1} f && /for \(uint256 i; i < current.length; \+\+i\)/{print NR; exit}' "$BACKUP/ZenithHook.sol")
mutate "fee collection skips the last range" \
    "${poke_loop}s/i < current.length/i + 1 < current.length/"

mutate "score against current liquidity instead of period-start liquidity" \
    's/int256 expected = start \* (controlIndex - score.indexLast)/int256 expected = uint256(score.inRange).toInt256() * (controlIndex - score.indexLast)/' \
    ZenithScoringTest
mutate "deposits counted as skill" \
    's/        _rebase(sleeveId, supply + shares, supply);/        \/\/ no rebase/' \
    ZenithScoringTest
mutate "scores valued at the spot price, not the block-open price" \
    's/if (open.blockNumber == block.number) return (open.sqrtPriceX96, open.tick);/if (false) return (open.sqrtPriceX96, open.tick);/' \
    ZenithAttacksTest
mutate "a checkpoint values only the control and the sleeve acted on" \
    's/_accrue(id, sqrtPriceX96, tick, id == CONTROL_SLEEVE || id == sleeveId);/if (id == CONTROL_SLEEVE || id == sleeveId) _accrue(id, sqrtPriceX96, tick, true);/' \
    ZenithAttacksTest
# The bond check at the end of a deposit (setShape has its own).
fund_bond=$(awk '/A deposit may not outgrow/{f=1} f && /_requireBonded\(sleeveId\);/{print NR; exit}' "$BACKUP/ZenithHook.sol")
mutate "a deposit may outgrow the curator's bond" \
    "${fund_bond}s/_requireBonded(sleeveId);/if (false) _requireBonded(sleeveId);/" \
    ZenithAttacksTest
mutate "curators may shape with no live control" \
    's/if (controlIndexStart == 0) revert NoControl();/if (false) revert NoControl();/' \
    ZenithLedgerTest
mutate "liquidity added however far the price has moved in the block" \
    's/if (moved > MAX_PRICE_MOVE || moved < -MAX_PRICE_MOVE) revert PriceMoved();/moved;/' \
    ZenithAttacksTest
mutate "a closed sleeve is not rebalanced through the pool" \
    's/(int256 delta0, int256 delta1) = ZenithMath.swapToBalance(poolManager, key, sleeve.idle0, sleeve.idle1);/(int256 delta0, int256 delta1) = (int256(0), int256(0));/' \
    ZenithBreakerTest
mutate "deposits stay idle instead of buying into positions" \
    's/(int256 net0, int256 net1) = _scaleRanges(sleeveId, shares, supply, true);/(int256 net0, int256 net1) = (int256(0), int256(0));/' \
    ZenithAttacksTest

mutate "high-water mark never advances (gains paid again)" \
    's/            account.highWater = cumulative;/            account.highWater = account.highWater;/' \
    ZenithSettlerTest settler
mutate "slash kept by the settler instead of reaching depositors" \
    's/hook.settle(sleeveId, int256(released), address(0), false);/hook.settle(sleeveId, 0, address(0), false);/' \
    ZenithSettlerTest settler
mutate "fee not capped at the bond" \
    's/account.feeOwed += fee < cap ? fee : cap;/account.feeOwed += fee;/' \
    ZenithSettlerTest settler
mutate "slash released into a sleeve nobody holds" \
    's/if (hook.totalShares(sleeveId) == 0) {/if (false) {/' \
    ZenithSettlerTest settler
mutate "the breaker never trips" \
    's/return relative \* BPS < breaker.peak \* (BPS - BREAKER_BPS);/return false;/' \
    ZenithBreakerTest settler
mutate "a tripped sleeve does not lock its curator out" \
    's/if (breakers\[sleeveId\].passive || hook.totalShares(0) == 0) return false;/if (hook.totalShares(0) == 0) return false;/' \
    ZenithBreakerTest settler
mutate "uncollected fees left out of a sleeve's value" \
    's/        amount0 += fees0;/        amount0 += 0;/' \
    ZenithBreakerTest settler
mutate "slash released all at once" \
    's/released = elapsed >= left ? pending : pending \* elapsed \/ left;/released = pending;/' \
    ZenithAttacksTest settler

mutate "keeper never releases vested slashes" \
    's/if (pending == 0) return false;/return false;/' \
    ZenithReactiveTest keeper
mutate "reactive contract trusts a Cron topic from any emitter" \
    's/ || log.contractAddress != LEGACY_SYSTEM) return;/) return;/' \
    ZenithReactiveTest reactive

# Found by the v2 audit (Nov 30): each fix, and the gaps the audit's own mutants showed.
open_line=$(awk '/function _checkpoint\(/{f=1} f && /_open = BlockOpen/{print NR; exit}' "$BACKUP/ZenithHook.sol")
mutate "the hook's own swap can move the block-open price" \
    "${open_line}s/_open = BlockOpen(sqrtPriceX96, tick, uint64(block.number));//" \
    ZenithAuditFixesTest
mutate "a deposit into an unshaped sleeve skips the bond check" \
    "${fund_bond}s/_requireBonded(sleeveId);/if (_ranges[sleeveId].length > 0) _requireBonded(sleeveId);/" \
    ZenithAuditFixesTest
mutate "a bond topped up mid-period raises the fee cap" \
    's/uint256 cap = feeCap\[sleeveId\] < account.bond ? feeCap\[sleeveId\] : account.bond;/uint256 cap = account.bond;/' \
    ZenithAuditFixesTest settler
mutate "a sleeve without a control is still managed" \
    's/if (breakers\[sleeveId\].passive || hook.totalShares(0) == 0) return false;/if (breakers[sleeveId].passive) return false;/' \
    ZenithAuditFixesTest settler
mutate "a period without a control is scored" \
    's/excess = hook.totalShares(0) == 0 ? int256(0) : hook.getScore(sleeveId).lastExcess;/excess = hook.getScore(sleeveId).lastExcess;/' \
    ZenithAuditFixesTest settler
mutate "a tripped curator resumes while depositors remain" \
    's/if (breaker.tripped) revert CannotResume();//' \
    ZenithAuditFixesTest settler
mutate "an unshaped sleeve can be force-closed" \
    's/if (sleeveId == 0 || hook.getRanges(sleeveId).length == 0) revert NothingToClose();/if (sleeveId == 0) revert NothingToClose();/' \
    ZenithAuditFixesTest settler
mutate "the control refuses deposits" \
    's/if (sleeveId == 0) return true;/if (false) return true;/' \
    ZenithAuditFixesTest settler
mutate "a passive sleeve can be closed again" \
    's/if (breakers\[sleeveId\].passive) revert AlreadyPassive();//' \
    ZenithAuditFixesTest settler
mutate "slash not capped at the bond" \
    's/if (slashed > account.bond) slashed = account.bond;//' \
    ZenithSettlerTest settler
release_line=$(awk '/account.pending = pending - released;/{f=1} f && /account.lastRelease = /{print NR; exit}' "$BACKUP/ZenithSettler.sol")
mutate "a release does not advance the schedule (over-releases)" \
    "${release_line}s/account.lastRelease = uint64(block.timestamp);//" \
    ZenithSettlerTest settler

if [ "$survived" -gt 0 ]; then
    echo "$survived mutant(s) survived"
    exit 1
fi
echo "All mutants killed"
