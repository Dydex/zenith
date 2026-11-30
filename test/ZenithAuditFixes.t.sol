// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {LiquidityAmounts} from "@uniswap/v4-core/test/utils/LiquidityAmounts.sol";
import {console2} from "forge-std/console2.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

import {ZenithHook} from "../src/ZenithHook.sol";
import {ZenithSettler} from "../src/ZenithSettler.sol";
import {ZenithTestBase} from "./utils/ZenithTestBase.sol";

/// @notice Regressions for the findings of the external audit of v2 (Nov 30). Each test is the finding's scenario,
/// asserting the behaviour the fix gives.
contract ZenithAuditFixesTest is ZenithTestBase {
    using StateLibrary for IPoolManager;

    ZenithSettler internal settler;
    address internal curator = makeAddr("curator");
    address internal other = makeAddr("other");
    uint256 internal sleeve;
    uint128 internal narrow;

    function setUp() public override {
        super.setUp();
        settler = new ZenithSettler(hook);
        hook.setSettler(address(settler));
        _addExternalLiquidity(-6000, 6000, 1000e18);
        hook.fund(hook.CONTROL_SLEEVE(), 100e18, 100e18);
        hook.deployControl();
        sleeve = _openFundedSleeve(curator, 100e18, 100e18);
        narrow = LiquidityAmounts.getLiquidityForAmounts(
            SQRT_PRICE_1_1, TickMath.getSqrtPriceAtTick(-600), TickMath.getSqrtPriceAtTick(600), 100e18 - 1, 100e18 - 1
        );
        _give(curator);
        _give(other);
    }

    // ------------------------------------------------------------------
    // H-1: the hook's own swap cannot move the block-open price
    // ------------------------------------------------------------------

    /// @notice v4 skips beforeSwap when the hook itself swaps, so the rebalancing swap used to move the price without
    /// the block's open being recorded. Every later check in that block then took the moved price as the open, and
    /// repeated rebalances could walk the "open" anywhere. Now the open is recorded at the checkpoint before the swap.
    function test_theHooksOwnSwapKeepsTheBlockOpenPrice() public {
        _tripOneSidedSleeve();
        assertTrue(settler.unbalanced(sleeve), "still one-sided after the trip");
        vm.roll(block.number + 1);
        (uint160 open, int24 openTick,,) = manager.getSlot0(key.toId());

        // Nothing has swapped in this block. Anyone rebalances: the hook swaps first.
        settler.rebalance(sleeve);
        (uint160 seen,) = hook.blockOpenPrice();
        assertTrue(_spot() != open, "the hook's swap moved the price");
        assertEq(seen, open, "the block-open price is the block's open, not the hook's swap");

        // Chaining more rebalances in the same block cannot push the price further: the steady-price rule now
        // compares with the real open.
        for (uint256 i; i < 20; ++i) {
            try settler.rebalance(sleeve) {} catch {}
        }
        int256 moved = int256(_tick()) - openTick;
        console2.log("ticks the hook's swaps moved the price in one block", moved);
        assertLe(moved < 0 ? -moved : moved, 130, "at most one bounded swap from near the open");
    }

    /// @notice After the hook's swap moved the price, nobody can add liquidity in that block at the moved price.
    function test_noReshapeAtAPriceTheHooksSwapMoved() public {
        uint256 second = _openFundedSleeve(other, 100e18, 100e18);
        vm.prank(other);
        settler.postBond(second, 20e18);
        _tripOneSidedSleeve();
        vm.roll(block.number + 1);
        int24 openTick = _tick();
        settler.rebalance(sleeve);
        int24 moved = _tick() - openTick;
        assertGt(moved < 0 ? -moved : moved, 30, "pushed past the 30-tick steady-price limit");

        ZenithHook.Range[] memory shape = new ZenithHook.Range[](1);
        shape[0] = _range(-600, 600, narrow / 2);
        vm.prank(other);
        vm.expectRevert(ZenithHook.PriceMoved.selector);
        hook.setShape(second, shape);
    }

    // ------------------------------------------------------------------
    // M-1: the fee cap is the bond held through the period
    // ------------------------------------------------------------------

    /// @notice A curator could see a winning period's excess, top up the bond just before settling to lift the cap,
    /// and take the top-up back later. Bond posted mid-period now counts only from the next settlement.
    function test_aLastMinuteTopUpDoesNotRaiseTheFeeCap() public {
        _bond(sleeve, 10.2e18); // the minimum for a 200-token sleeve
        _shape(sleeve, -600, 600, narrow);
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 7 days);
        _winningExcursion();

        uint256 snap = vm.snapshotState();
        uint256 feeAtMinimum = _settleFee();
        vm.revertToState(snap);

        _bond(sleeve, 100e18); // top up once the result is known
        uint256 feeAfterTopUp = _settleFee();
        console2.log("fee, minimum bond    ", feeAtMinimum);
        console2.log("fee, after a top-up  ", feeAfterTopUp);
        assertGt(feeAtMinimum, 0, "a winning period");
        assertEq(feeAfterTopUp, feeAtMinimum, "the top-up did not raise the cap");
        assertEq(settler.feeCap(sleeve), 110.2e18, "it counts from the next period");
    }

    // ------------------------------------------------------------------
    // M-2: no control, no management and no score
    // ------------------------------------------------------------------

    function test_withoutAControlCuratorsCannotShapeAndAreNotPaid() public {
        _bond(sleeve, 20e18);
        _shape(sleeve, -600, 600, narrow / 4);
        vm.roll(block.number + 1);
        hook.withdraw(0, hook.sharesOf(0, address(this)), address(this)); // the control's only funder leaves
        assertEq(hook.totalShares(0), 0);

        assertFalse(settler.isBonded(sleeve), "no benchmark: not managed");
        ZenithHook.Range[] memory shape = new ZenithHook.Range[](1);
        shape[0] = _range(-600, 600, narrow / 4);
        vm.prank(curator);
        vm.expectRevert(ZenithHook.NotBonded.selector);
        hook.setShape(sleeve, shape);
        vm.prank(other);
        vm.expectRevert(ZenithHook.NotBonded.selector);
        hook.fund(sleeve, 1e18, 1e18);

        // Anyone, or the keeper, moves the sleeve to full range: the safe default without a benchmark.
        assertTrue(settler.closable(sleeve));
        settler.forceClose(sleeve);
        _assertFullRange(sleeve);

        for (uint256 i; i < 10; ++i) {
            _trade(true, -20e18);
            _trade(false, -20e18);
        }
        vm.warp(block.timestamp + 7 days);
        (int256 excess, uint256 fee,) = settler.settle(sleeve);
        assertEq(excess, 0, "a period without a control is not scored");
        assertEq(fee, 0, "nothing paid on a raw result");
    }

    // ------------------------------------------------------------------
    // M-3: a tripped curator resumes only once every depositor has left
    // ------------------------------------------------------------------

    function test_aTrippedCuratorCannotResumeWhenTheRatioRecovers() public {
        _tripOneSidedSleeve();
        // The price recovers until the sleeve is back within 5% of its best: enough for the old rule.
        for (uint256 i; i < 60 && settler.relativeValue(sleeve) * 10_000 < _peak() * 9_500; ++i) {
            _trade(false, -10e18);
        }
        assertGe(settler.relativeValue(sleeve) * 10_000, _peak() * 9_500, "recovered");
        _bond(sleeve, 50e18);
        assertGt(hook.totalShares(sleeve), 0, "depositors still in");

        vm.prank(curator);
        vm.expectRevert(ZenithSettler.CannotResume.selector);
        settler.resume(sleeve);
    }

    /// @notice A passive sleeve cannot be closed again: each close swaps through the pool.
    function test_aPassiveSleeveCannotBeClosedAgain() public {
        _tripOneSidedSleeve();
        vm.roll(block.number + 1);
        vm.expectRevert(ZenithSettler.AlreadyPassive.selector);
        settler.forceClose(sleeve);
    }

    // ------------------------------------------------------------------
    // M-4: nothing to close in an unshaped sleeve, and every deposit needs a bond
    // ------------------------------------------------------------------

    function test_anUnshapedSleeveCannotBeForceClosed() public {
        // Funded in setUp, never bonded, never shaped.
        assertFalse(settler.closable(sleeve));
        vm.prank(other);
        vm.expectRevert(ZenithSettler.NothingToClose.selector);
        settler.forceClose(sleeve);
    }

    function test_aDepositCannotOutgrowTheBondOfAnUnshapedSleeve() public {
        _bond(sleeve, 20e18); // twice the minimum
        _shape(sleeve, -600, 600, narrow);
        vm.prank(curator);
        hook.setShape(sleeve, new ZenithHook.Range[](0)); // steps to idle for a while
        vm.roll(block.number + 1);

        vm.prank(other);
        vm.expectRevert(ZenithHook.NotBonded.selector);
        hook.fund(sleeve, 4000e18, 4000e18);
        vm.prank(other);
        hook.fund(sleeve, 50e18, 50e18); // what the bond covers is still welcome
    }

    // ------------------------------------------------------------------
    // L-1: the control takes deposits at any time
    // ------------------------------------------------------------------

    function test_theControlTakesDepositsOnceDeployed() public {
        uint256 before = hook.totalShares(0);
        vm.prank(other);
        hook.fund(0, 10e18, 10e18);
        assertGt(hook.totalShares(0), before);
        assertTrue(settler.isBonded(0));
        vm.expectRevert(ZenithSettler.NothingToClose.selector);
        settler.forceClose(0);
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /// @dev A one-sided bet below the price that the price falls through until the breaker trips: the tripped sleeve is
    /// left holding mostly token0, so its rebalancing swaps move the price.
    function _tripOneSidedSleeve() internal {
        _bond(sleeve, 50e18);
        ZenithHook.Range[] memory shape = new ZenithHook.Range[](1);
        shape[0] = _range(
            -3000,
            -60,
            LiquidityAmounts.getLiquidityForAmount1(
                TickMath.getSqrtPriceAtTick(-3000), TickMath.getSqrtPriceAtTick(-60), 90e18
            )
        );
        vm.prank(curator);
        hook.setShape(sleeve, shape);
        vm.roll(block.number + 1);
        settler.observe(sleeve);
        for (uint256 i; i < 40 && !settler.observe(sleeve); ++i) {
            _trade(true, -20e18);
        }
        settler.trip(sleeve);
    }

    /// @dev A period that ends well ahead: an excursion out of the range with the control poked at the far end.
    function _winningExcursion() internal {
        (uint160 start,,,) = manager.getSlot0(key.toId());
        _swapAs(other, true, 250e18);
        vm.roll(block.number + 1);
        hook.poke(0);
        _swapToPrice(other, start);
        vm.roll(block.number + 1);
        hook.poke(sleeve);
    }

    function _settleFee() internal returns (uint256 fee) {
        (, fee,) = settler.settle(sleeve);
        (,,,, uint256 owed,,,) = settler.accounts(sleeve);
        fee += owed;
    }

    function _bond(uint256 id, uint256 amount) internal {
        vm.prank(curator);
        settler.postBond(id, amount);
    }

    function _shape(uint256 id, int24 lo, int24 hi, uint128 liquidity) internal {
        ZenithHook.Range[] memory shape = new ZenithHook.Range[](1);
        shape[0] = _range(lo, hi, liquidity);
        vm.prank(curator);
        hook.setShape(id, shape);
    }

    function _peak() internal view returns (uint256 p) {
        (p,,) = settler.breakers(sleeve);
    }

    function _spot() internal view returns (uint160 p) {
        (p,,,) = manager.getSlot0(key.toId());
    }

    function _tick() internal view returns (int24 t) {
        (, t,,) = manager.getSlot0(key.toId());
    }

    function _swapAs(address who, bool zeroForOne, uint256 amountIn) internal {
        vm.prank(who);
        swapRouter.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(amountIn),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ZERO_BYTES
        );
    }

    function _swapToPrice(address who, uint160 target) internal {
        vm.prank(who);
        swapRouter.swap(
            key,
            SwapParams({zeroForOne: _spot() > target, amountSpecified: -100_000e18, sqrtPriceLimitX96: target}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ZERO_BYTES
        );
    }

    function _give(address who) internal {
        MockERC20 t0 = MockERC20(Currency.unwrap(currency0));
        MockERC20 t1 = MockERC20(Currency.unwrap(currency1));
        t0.mint(who, 100_000e18);
        t1.mint(who, 100_000e18);
        vm.startPrank(who);
        t0.approve(address(hook), type(uint256).max);
        t1.approve(address(hook), type(uint256).max);
        t1.approve(address(settler), type(uint256).max);
        t0.approve(address(swapRouter), type(uint256).max);
        t1.approve(address(swapRouter), type(uint256).max);
        vm.stopPrank();
    }
}
