// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {LiquidityAmounts} from "@uniswap/v4-core/test/utils/LiquidityAmounts.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

import {ZenithHook} from "../src/ZenithHook.sol";
import {ZenithSettler} from "../src/ZenithSettler.sol";
import {IZenithKeeper, IZenithReactive} from "../src/interfaces/IZenith.sol";
import {ZenithTestBase} from "./utils/ZenithTestBase.sol";

/// @notice Stands in for Reactive Network's system contract: records subscriptions and callback requests.
contract MockSystemContract {
    struct CallbackConfiguration {
        uint256 chainId;
        address recipient;
        uint64 gasLimit;
        bytes payload;
    }

    uint256[6][] public subscriptions;
    CallbackConfiguration[] internal _callbacks;

    function subscribe(uint256 chainId, address target, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        subscriptions.push([chainId, uint256(uint160(target)), t0, t1, t2, t3]);
    }

    uint256 public unsubscribed;

    function unsubscribe(uint256, address, uint256, uint256, uint256, uint256) external {
        ++unsubscribed;
    }

    function requestCallbackV_1_0(CallbackConfiguration memory config) external {
        _callbacks.push(config);
    }

    function subscriptionCount() external view returns (uint256) {
        return subscriptions.length;
    }

    function callbackCount() external view returns (uint256) {
        return _callbacks.length;
    }

    function callback(uint256 i) external view returns (CallbackConfiguration memory) {
        return _callbacks[i];
    }

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    receive() external payable {}
}

/// @notice Reactive Network automation on Reactive Omni. The reactive contract turns Cron ticks and deposits into
/// callback requests to the system contract; the callback proxy delivers them to the keeper, writing the reactive
/// contract's address over the first argument; the keeper settles, releases and force-closes. The system contract
/// and the proxy are simulated. The keeper and reactive contract are compiled with 0.8.30 and used here through
/// their interfaces.
contract ZenithReactiveTest is ZenithTestBase {
    uint256 internal constant UNICHAIN_SEPOLIA = 1301;
    uint256 internal constant LASNA = 5_318_007;
    address internal constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address internal constant LEGACY_SYSTEM = 0x0000000000000000000000000000000000fffFfF;
    uint256 internal constant CRON1000 = 0xe20b31294d84c3661ddc8f423abb9c70310d0cf172aa2714ead78029b325e3f4;
    uint256 internal constant IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;

    ZenithSettler internal settler;
    IZenithKeeper internal keeper;
    IZenithReactive internal reactive;
    MockSystemContract internal system;
    address internal proxy = makeAddr("callbackProxy");
    address internal curator = makeAddr("curator");
    uint256 internal sleeve;
    uint128 internal narrow;

    function setUp() public override {
        super.setUp();
        settler = new ZenithSettler(hook);
        hook.setSettler(address(settler));

        vm.etch(SYSTEM, address(new MockSystemContract()).code);
        system = MockSystemContract(payable(SYSTEM));
        reactive =
            IZenithReactive(deployCode("ZenithReactive.sol:ZenithReactive", abi.encode(UNICHAIN_SEPOLIA, CRON1000)));
        keeper = IZenithKeeper(
            deployCode("ZenithKeeper.sol:ZenithKeeper", abi.encode(address(settler), proxy, address(reactive)))
        );
        reactive.setKeeper(address(keeper));

        _addExternalLiquidity(-6000, 6000, 1000e18);
        hook.fund(hook.CONTROL_SLEEVE(), 100e18, 100e18);
        hook.deployControl();
        sleeve = _openFundedSleeve(curator, 100e18, 100e18);
        narrow = LiquidityAmounts.getLiquidityForAmounts(
            SQRT_PRICE_1_1, TickMath.getSqrtPriceAtTick(-600), TickMath.getSqrtPriceAtTick(600), 100e18 - 1, 100e18 - 1
        );
        MockERC20 token1 = MockERC20(Currency.unwrap(currency1));
        token1.mint(curator, 1000e18);
        vm.prank(curator);
        token1.approve(address(settler), type(uint256).max);
    }

    // ------------------------------------------------------------------
    // Keeper
    // ------------------------------------------------------------------

    function test_tickSettlesEverySleeveWhosePeriodIsOver() public {
        _bond(sleeve, 20e18);
        _shape(sleeve, narrow);
        uint256 second = _openBondedShapedSleeve();

        vm.expectEmit(address(keeper));
        emit IZenithKeeper.Swept(2, 0, 0, 0, 0);
        vm.prank(proxy);
        keeper.tick(address(reactive)); // nothing due yet, but every tick leaves a trace

        vm.warp(block.timestamp + hook.PERIOD());
        vm.expectEmit(address(keeper));
        emit IZenithKeeper.Swept(2, 2, 0, 0, 0);
        vm.prank(proxy);
        keeper.tick(address(reactive));
        assertEq(hook.getScore(sleeve).periodStart, block.timestamp, "first sleeve settled");
        assertEq(hook.getScore(second).periodStart, block.timestamp, "second sleeve settled");
    }

    function test_tickReleasesVestedSlashes() public {
        _bond(sleeve, 20e18);
        _shape(sleeve, narrow / 4);
        vm.warp(block.timestamp + 1 days);
        _shape(sleeve, narrow);
        _trade(true, -80e18);
        _shape(sleeve, narrow / 4);
        vm.warp(block.timestamp + hook.PERIOD());
        vm.prank(proxy);
        keeper.tick(address(reactive)); // settles, and slashes
        (,,,,, uint256 pending,,) = settler.accounts(sleeve);
        assertGt(pending, 0, "a slash is waiting");

        uint256 idle = hook.getSleeve(sleeve).idle1;
        vm.warp(block.timestamp + hook.PERIOD() / 2);
        vm.prank(proxy);
        keeper.tick(address(reactive));
        assertEq(hook.getSleeve(sleeve).idle1 - idle, pending / 2, "half released to depositors");
    }

    /// @notice A price move can leave a bond short; the next tick closes the sleeve.
    function test_tickClosesASleeveThePriceLeftUnderBonded() public {
        _bond(sleeve, 10e18);
        _shape(sleeve, narrow);
        vm.prank(proxy);
        keeper.tick(address(reactive));
        assertEq(hook.getRanges(sleeve).length, 1, "still bonded: left alone");

        _trade(false, -400e18); // token0 doubles against token1: the same bond no longer covers the sleeve
        vm.prank(proxy);
        keeper.tick(address(reactive)); // goes passive; one-sided, so half is swapped this tick
        vm.roll(block.number + 1);
        vm.prank(proxy);
        keeper.tick(address(reactive)); // and placed at full range on the next
        _assertFullRange(sleeve);
    }

    function test_onlyTheCallbackProxyCanCall() public {
        address stranger = makeAddr("stranger");
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSignature("NotAuthorized(address,address)", stranger, proxy));
        keeper.tick(address(reactive));
    }

    function test_onlyOurReactiveContractCanAsk() public {
        address other = makeAddr("someone else's reactive contract");
        vm.prank(proxy);
        vm.expectRevert(abi.encodeWithSignature("CallbackNotAuthorized(address,address)", other, address(reactive)));
        keeper.tick(other);
    }

    function test_oneFailingSleeveDoesNotBlockTheOthers() public {
        _bond(sleeve, 20e18);
        _shape(sleeve, narrow);
        uint256 second = _openBondedShapedSleeve();
        vm.warp(block.timestamp + hook.PERIOD());
        vm.mockCallRevert(address(settler), abi.encodeCall(ZenithSettler.settle, (sleeve)), bytes("boom"));

        vm.expectEmit(address(keeper));
        emit IZenithKeeper.ActionFailed(sleeve, ZenithSettler.settle.selector, bytes("boom"));
        keeper.sweep();
        assertEq(hook.getScore(second).periodStart, block.timestamp, "the other sleeve was still settled");
    }

    /// @notice A sweep that runs short of gas stops before a sleeve it might not finish, and the next one starts
    /// from that sleeve.
    function test_sweepResumesWhereItRanOutOfGas() public {
        _bond(sleeve, 20e18);
        _shape(sleeve, narrow);
        uint256 second = _openBondedShapedSleeve();
        uint256 third = _openBondedShapedSleeve();
        vm.warp(block.timestamp + hook.PERIOD());

        keeper.sweep{gas: keeper.GAS_PER_SLEEVE() + 150_000}();
        uint256 done;
        for (uint256 id = sleeve; id <= third; ++id) {
            if (hook.getScore(id).periodStart == block.timestamp) ++done;
        }
        assertGt(done, 0, "made progress");
        assertLt(done, 3, "ran out of gas before the end");

        keeper.sweep();
        assertEq(hook.getScore(sleeve).periodStart, block.timestamp);
        assertEq(hook.getScore(second).periodStart, block.timestamp);
        assertEq(hook.getScore(third).periodStart, block.timestamp, "the rest were finished next time");
    }

    /// @notice The heaviest visits a sweep can make to one sleeve, each of which must fit the allowance the keeper
    /// keeps back, or a sweep could start a sleeve it cannot finish. A sweep does at most one thing per sleeve, so a
    /// rally that both costs the curator against the control and leaves its bond short takes two visits: settled and
    /// slashed, then force-closed. Run with `--isolate` so every call is a fresh transaction with cold storage.
    function test_worstCaseSleeveFitsTheGasAllowance() public {
        _rallyAgainstTheCurator(1);
    }

    /// @notice The same in a full pool, every curator sleeve with four ranges, because every checkpoint values every
    /// sleeve.
    function test_worstCaseSleeveInAFullPoolFitsTheGasAllowance() public {
        _rallyAgainstTheCurator(hook.MAX_SLEEVES() - 1);
    }

    /// @notice A settlement that pays the curator a fee, in a full pool.
    function test_feePayingSettlementInAFullPoolFitsTheGasAllowance() public {
        _bond(sleeve, 20e18);
        _fourRanges(narrow / 48);
        _fillPool();
        vm.warp(block.timestamp + 1 days);
        _fourRanges(narrow / 12); // large before a fee-rich, range-bound stretch
        for (uint256 i; i < 10; ++i) {
            _trade(true, -20e18);
            _trade(false, -20e18);
        }
        vm.warp(block.timestamp + 6 days);
        uint256 used = _measureSweep();
        (,,,, uint256 feeOwed,,,) = settler.accounts(sleeve);
        assertGt(hook.getScore(sleeve).lastExcess, 0, "a good period");
        assertEq(feeOwed, 0, "the fee was paid");
        emit log_named_uint("gas for a fee-paying settlement in a full pool", used);
        assertLt(used, keeper.GAS_PER_SLEEVE(), "fits the allowance");
    }

    /// @notice The keeper trips the breaker on its sweep: a curator whose one-sided bet has left its sleeve 5% behind
    /// the control is moved to full range on the next tick. A trip is the heaviest visit after a fee-paying
    /// settlement, so it is measured in a full pool too.
    function test_keeperTripsTheBreakerInAFullPool() public {
        _bond(sleeve, 50e18);
        _fillPool();
        ZenithHook.Range[] memory below = new ZenithHook.Range[](4);
        below[0] = _range(-3000, -60, 2e20); // about 73 of the sleeve's 100 token1 in all four
        below[1] = _range(-2400, -120, 2e20);
        below[2] = _range(-1800, -180, 2e20);
        below[3] = _range(-1200, -240, 2e20);
        vm.prank(curator);
        hook.setShape(sleeve, below);
        vm.prank(proxy);
        keeper.tick(address(reactive)); // records the best against the control
        for (uint256 i; i < 20 && !settler.observe(sleeve); ++i) {
            _trade(true, -20e18);
        }
        assertTrue(settler.observe(sleeve), "due");

        uint256 used = _measureSweep();
        (, bool passive,) = settler.breakers(sleeve);
        assertTrue(passive, "tripped by the keeper");
        emit log_named_uint("gas for a trip in a full pool", used);
        assertLt(used, keeper.GAS_PER_SLEEVE(), "fits the allowance");
    }

    function _rallyAgainstTheCurator(uint256 curators) internal {
        _bond(sleeve, 10.2e18);
        _fourRanges(narrow / 48); // small at the period's start
        if (curators > 1) _fillPool();
        vm.warp(block.timestamp + 1 days);
        _fourRanges(narrow / 12); // large just before a trend
        _trade(false, -150e18); // token0 rallies: a loss against the control, and a bigger sleeve in token1
        vm.warp(block.timestamp + 6 days);

        uint256 settling = _measureSweep();
        (,,,,, uint256 pending,,) = settler.accounts(sleeve);
        assertGt(pending, 0, "settled and slashed");
        assertGt(hook.getRanges(sleeve).length, 0, "closed on a later visit, not this one");
        uint256 closing = _measureSweep();
        _assertFullRange(sleeve);

        emit log_named_uint("curator sleeves", curators);
        emit log_named_uint("gas for settling and slashing", settling);
        emit log_named_uint("gas for the forced close     ", closing);
        assertLt(settling, keeper.GAS_PER_SLEEVE(), "settling fits the allowance");
        assertLt(closing, keeper.GAS_PER_SLEEVE(), "closing fits the allowance");
    }

    /// @dev Opens curator sleeves up to the limit, each bonded with four small ranges.
    function _fillPool() internal {
        for (uint256 i = hook.sleeveCount(); i < hook.MAX_SLEEVES(); ++i) {
            uint256 id = _openFundedSleeve(curator, 100e18, 100e18);
            _bond(id, 20e18);
            _fourRangesOn(id, narrow / 48);
        }
        assertEq(hook.sleeveCount(), hook.MAX_SLEEVES(), "a full pool");
    }

    function _measureSweep() internal returns (uint256 used) {
        vm.roll(block.number + 1);
        uint256 before = gasleft();
        keeper.sweep();
        used = before - gasleft();
    }

    // ------------------------------------------------------------------
    // Reactive contract
    // ------------------------------------------------------------------

    function test_subscribesToCron() public view {
        assertEq(system.subscriptionCount(), 1);
        _assertSubscription(0, [block.chainid, uint256(uint160(LEGACY_SYSTEM)), CRON1000, IGNORE, IGNORE, IGNORE]);
    }

    function test_onlyTheSystemContractCanReact() public {
        address stranger = makeAddr("stranger");
        IZenithReactive.LogRecord memory log = _cronLog();
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSignature("NotAuthorized(address,address)", stranger, SYSTEM));
        reactive.react(log);
    }

    function test_keeperIsSetOnceByTheDeployer() public {
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(abi.encodeWithSignature("NotOwner()"));
        reactive.setKeeper(address(1));
        vm.expectRevert(abi.encodeWithSignature("KeeperAlreadySet()"));
        reactive.setKeeper(address(1));
    }

    /// @notice Retiring unsubscribes, returns the balance to the deployer's choice of address, and only the deployer
    /// can do it.
    function test_retireUnsubscribesAndReturnsTheBalance() public {
        vm.deal(address(reactive), 3 ether);
        address payable to = payable(makeAddr("treasury"));
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(abi.encodeWithSignature("NotOwner()"));
        reactive.retire(to);

        reactive.retire(to);
        assertEq(system.unsubscribed(), 1, "unsubscribed");
        assertEq(to.balance, 3 ether, "balance returned");
        assertEq(address(reactive).balance, 0);
    }

    function test_reactsToNothingUntilTheKeeperIsSet() public {
        IZenithReactive fresh =
            IZenithReactive(deployCode("ZenithReactive.sol:ZenithReactive", abi.encode(UNICHAIN_SEPOLIA, CRON1000)));
        uint256 before = system.callbackCount();
        vm.prank(SYSTEM);
        fresh.react(_cronLog());
        assertEq(system.callbackCount(), before, "no callback without a keeper");
    }

    function test_cronTickRequestsASweep() public {
        vm.prank(SYSTEM);
        reactive.react(_cronLog());
        _assertCallback(abi.encodeCall(IZenithKeeper.tick, (address(0))));
    }

    function test_ignoresLookalikeEvents() public {
        IZenithReactive.LogRecord memory fakeCron = _cronLog();
        fakeCron.contractAddress = makeAddr("not the system contract");
        IZenithReactive.LogRecord memory otherTopic = _cronLog();
        otherTopic.topic0 = uint256(keccak256("Cron100()"));
        vm.startPrank(SYSTEM);
        reactive.react(fakeCron);
        reactive.react(otherTopic);
        vm.stopPrank();
        assertEq(system.callbackCount(), 0, "no callbacks");
    }

    /// @notice The whole loop: a Cron tick reaches the reactive contract, which requests a callback; the proxy
    /// delivers it on the hook's chain with the reactive contract's address written in; the keeper settles.
    function test_cronTickSettlesASleeveEndToEnd() public {
        _bond(sleeve, 20e18);
        _shape(sleeve, narrow);
        vm.warp(block.timestamp + hook.PERIOD());

        vm.prank(SYSTEM);
        reactive.react(_cronLog());
        MockSystemContract.CallbackConfiguration memory config = system.callback(0);
        assertEq(config.chainId, UNICHAIN_SEPOLIA, "to the hook's chain");
        assertEq(config.recipient, address(keeper), "to the keeper");

        _deliver(config.payload, address(reactive));
        assertEq(hook.getScore(sleeve).periodStart, block.timestamp, "settled by the callback");
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /// @dev What Reactive's callback proxy does: write the requesting contract's address over the first argument.
    function _deliver(bytes memory payload, address sender) internal {
        assembly {
            mstore(add(payload, 36), sender)
        }
        vm.prank(proxy);
        (bool ok,) = address(keeper).call(payload);
        assertTrue(ok, "callback delivered");
    }

    function _assertCallback(bytes memory payload) internal view {
        assertEq(system.callbackCount(), 1);
        MockSystemContract.CallbackConfiguration memory config = system.callback(0);
        assertEq(config.chainId, UNICHAIN_SEPOLIA);
        assertEq(config.recipient, address(keeper));
        assertEq(config.gasLimit, reactive.CALLBACK_GAS_LIMIT());
        assertEq(config.payload, payload);
    }

    function _cronLog() internal pure returns (IZenithReactive.LogRecord memory log) {
        log.chainId = LASNA;
        log.contractAddress = LEGACY_SYSTEM;
        log.topic0 = CRON1000;
        log.data = abi.encode(uint256(1000));
        log.opCode = 1;
    }

    function _assertSubscription(uint256 i, uint256[6] memory expected) internal view {
        for (uint256 j; j < 6; ++j) {
            assertEq(system.subscriptions(i, j), expected[j]);
        }
    }

    function _fourRanges(uint128 liquidity) internal {
        _fourRangesOn(sleeve, liquidity);
    }

    function _fourRangesOn(uint256 id, uint128 liquidity) internal {
        ZenithHook.Range[] memory shape = new ZenithHook.Range[](4);
        shape[0] = _range(-600, 600, liquidity);
        shape[1] = _range(-1200, 1200, liquidity);
        shape[2] = _range(-1800, 1800, liquidity);
        shape[3] = _range(-2400, 2400, liquidity);
        vm.prank(curator);
        hook.setShape(id, shape);
    }

    function _openBondedShapedSleeve() internal returns (uint256 id) {
        id = _openFundedSleeve(curator, 100e18, 100e18);
        _bond(id, 20e18);
        _shape(id, narrow);
    }

    function _bond(uint256 id, uint256 amount) internal {
        vm.prank(curator);
        settler.postBond(id, amount);
    }

    function _shape(uint256 id, uint128 liquidity) internal {
        ZenithHook.Range[] memory shape = new ZenithHook.Range[](1);
        shape[0] = _range(-600, 600, liquidity);
        vm.prank(curator);
        hook.setShape(id, shape);
    }
}
