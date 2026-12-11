// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base} from "./Base.t.sol";
import {AirdropVault} from "../src/AirdropVault.sol";
import {MockTUSD8} from "./utils/MockTUSD8.sol";
import {Merkle} from "./utils/Merkle.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract AirdropVaultTest is Base {
    MockTUSD8 mock;
    uint64 deadline;

    function setUp() public {
        vm.warp(1_765_000_000);
        mock = new MockTUSD8();
        _deploy(IERC20(address(mock)));
        _setUsers(5);
        mock.mint(address(vault), total);
        deadline = uint64(block.timestamp + 7 days);
    }

    // ------------------------------------------------------------ constructor
    function test_RevertWhen_DuplicateMayors() public {
        vm.expectRevert(AirdropVault.BadMayors.selector);
        new AirdropVault(token, treasury, [m0, m0, m2]);
    }

    function test_RevertWhen_ZeroMayor() public {
        vm.expectRevert(AirdropVault.BadMayors.selector);
        new AirdropVault(token, treasury, [m0, address(0), m2]);
    }

    function test_TwoWalletsWithoutBackupStillRequireTwoApprovals() public {
        AirdropVault pair = new AirdropVault(token, treasury, [m0, m1, address(0)]);
        mock.mint(address(pair), total);

        vm.prank(m0);
        uint256 id = pair.proposeRound(root, total, deadline);
        assertEq(pair.currentRound(), 0);

        vm.expectRevert(AirdropVault.AlreadyApproved.selector);
        vm.prank(m0);
        pair.approve(id);
        vm.expectRevert(AirdropVault.NotMayor.selector);
        vm.prank(address(0));
        pair.approve(id);
        vm.expectRevert(AirdropVault.NotMayor.selector);
        vm.prank(m2);
        pair.approve(id);

        vm.prank(m1);
        pair.approve(id);
        assertEq(pair.currentRound(), 1);
    }

    function test_BackupCanApproveWhenConfigured() public {
        vm.prank(m0);
        uint256 id = vault.proposeRound(root, total, deadline);
        vm.prank(m2);
        vault.approve(id);
        assertEq(vault.currentRound(), 1);
    }

    // ------------------------------------------------------------- Mayor quorum
    function test_OneMayorCannotActivateRound() public {
        vm.prank(m0);
        uint256 id = vault.proposeRound(root, total, deadline);
        assertEq(vault.currentRound(), 0);
        assertFalse(vault.proposal(id).executed);
    }

    function test_TwoMayorsActivateRound() public {
        _activate(deadline);
        assertEq(vault.currentRound(), 1);
        (bytes32 r, uint128 t,, uint64 d) = vault.rounds(1);
        assertEq(r, root);
        assertEq(t, total);
        assertEq(d, deadline);
    }

    function test_RevertWhen_SameMayorApprovesTwice() public {
        vm.prank(m0);
        uint256 id = vault.proposeRound(root, total, deadline);
        vm.prank(m0);
        vm.expectRevert(AirdropVault.AlreadyApproved.selector);
        vault.approve(id);
    }

    function test_RevertWhen_NonMayorProposes() public {
        vm.prank(users[0]);
        vm.expectRevert(AirdropVault.NotMayor.selector);
        vault.proposeRound(root, total, deadline);
    }

    function test_RevertWhen_NonMayorApproves() public {
        vm.prank(m0);
        uint256 id = vault.proposeRound(root, total, deadline);
        vm.prank(users[0]);
        vm.expectRevert(AirdropVault.NotMayor.selector);
        vault.approve(id);
    }

    function test_RevertWhen_ApproveExecuted() public {
        vm.prank(m0);
        uint256 id = vault.proposeRound(root, total, deadline);
        vm.prank(m1);
        vault.approve(id);
        vm.prank(m2);
        vm.expectRevert(AirdropVault.AlreadyExecuted.selector);
        vault.approve(id);
    }

    function test_RevertWhen_Underfunded() public {
        vm.prank(m0);
        uint256 id = vault.proposeRound(root, total + 1, deadline);
        vm.prank(m1);
        vm.expectRevert(abi.encodeWithSelector(AirdropVault.Underfunded.selector, total, total + 1));
        vault.approve(id);
    }

    function test_RevertWhen_NewRoundWhileOpen() public {
        _activate(deadline);
        vm.prank(m0);
        uint256 id = vault.proposeRound(root, total, deadline + 1);
        vm.prank(m1);
        vm.expectRevert(AirdropVault.RoundStillOpen.selector);
        vault.approve(id);
    }

    function test_RevertWhen_ProposalExpired() public {
        vm.prank(m0);
        uint256 id = vault.proposeRound(root, total, uint64(block.timestamp + 30 days));
        vm.warp(block.timestamp + vault.PROPOSAL_TTL() + 1);
        vm.prank(m1);
        vm.expectRevert(AirdropVault.ProposalExpired.selector);
        vault.approve(id);
    }

    function test_RevertWhen_ApprovedAfterDeadlinePassed() public {
        vm.prank(m0);
        uint256 id = vault.proposeRound(root, total, uint64(block.timestamp + 1 hours));
        vm.warp(block.timestamp + 2 hours);
        vm.prank(m1);
        vm.expectRevert(AirdropVault.BadParams.selector);
        vault.approve(id);
    }

    // ------------------------------------------------------------------ claim
    function test_ClaimSelf() public {
        _activate(deadline);
        vm.prank(users[2]);
        vault.claim(amounts[2], _proof(2));
        assertEq(token.balanceOf(users[2]), amounts[2]);
        assertTrue(vault.hasClaimed(1, users[2]));
    }

    function test_AllUsersClaim() public {
        _activate(deadline);
        for (uint256 i; i < users.length; ++i) {
            vm.prank(users[i]);
            vault.claim(amounts[i], _proof(i));
        }
        assertEq(token.balanceOf(address(vault)), 0);
        (,, uint128 claimed,) = vault.rounds(1);
        assertEq(claimed, total);
    }

    function test_RevertWhen_DoubleClaim() public {
        _activate(deadline);
        vm.startPrank(users[0]);
        vault.claim(amounts[0], _proof(0));
        vm.expectRevert(AirdropVault.AlreadyClaimed.selector);
        vault.claim(amounts[0], _proof(0));
    }

    function test_RevertWhen_WrongAmount() public {
        _activate(deadline);
        vm.prank(users[0]);
        vm.expectRevert(AirdropVault.InvalidProof.selector);
        vault.claim(amounts[0] + 1, _proof(0));
    }

    function test_RevertWhen_StrangerUsesProof() public {
        _activate(deadline);
        vm.prank(makeAddr("sybil"));
        vm.expectRevert(AirdropVault.InvalidProof.selector);
        vault.claim(amounts[0], _proof(0));
    }

    function test_RevertWhen_ClaimBeforeRound() public {
        vm.prank(users[0]);
        vm.expectRevert(AirdropVault.RoundClosed.selector);
        vault.claim(amounts[0], _proof(0));
    }

    function test_RevertWhen_ClaimAfterDeadline() public {
        _activate(deadline);
        vm.warp(deadline + 1);
        vm.prank(users[0]);
        vm.expectRevert(AirdropVault.RoundClosed.selector);
        vault.claim(amounts[0], _proof(0));
    }

    // ---------------------------------------------------------- pause/unpause
    function test_AnyMayorPauses_TwoUnpause() public {
        _activate(deadline);
        vm.prank(m2);
        vault.pause();
        vm.prank(users[0]);
        vm.expectRevert(AirdropVault.IsPaused.selector);
        vault.claim(amounts[0], _proof(0));

        vm.prank(m2);
        uint256 id = vault.proposeUnpause();
        assertTrue(vault.paused());
        vm.prank(m0);
        vault.approve(id);
        assertFalse(vault.paused());

        vm.prank(users[0]);
        vault.claim(amounts[0], _proof(0));
    }

    // ---------------------------------------------------------------- courier
    function test_CourierRelaysGaslessClaim() public {
        _activate(deadline);
        _grantCourier(uint128(total), uint128(AMT * 5), deadline);
        uint256 dl = block.timestamp + 1 hours;
        bytes memory sig = _signClaim(userKeys[1], users[1], amounts[1], courier, dl);

        vm.prank(courier);
        vault.claimFor(users[1], amounts[1], _proof(1), dl, sig);

        assertEq(token.balanceOf(users[1]), amounts[1]);
        (, uint128 spent,,) = vault.couriers(courier);
        assertEq(spent, amounts[1]);
    }

    function test_RevertWhen_CourierNotGranted() public {
        _activate(deadline);
        uint256 dl = block.timestamp + 1 hours;
        bytes memory sig = _signClaim(userKeys[0], users[0], amounts[0], courier, dl);
        vm.prank(courier);
        vm.expectRevert(AirdropVault.NotCourier.selector);
        vault.claimFor(users[0], amounts[0], _proof(0), dl, sig);
    }

    function test_RevertWhen_OneMayorGrantsCourier() public {
        _activate(deadline);
        vm.prank(m0);
        vault.proposeCourier(courier, uint128(total), uint128(total), deadline);
        (,,, uint64 expiry) = vault.couriers(courier);
        assertEq(expiry, 0);
    }

    function test_RevertWhen_CourierRevoked() public {
        _activate(deadline);
        _grantCourier(uint128(total), uint128(total), deadline);
        vm.prank(m1);
        vault.revokeCourier(courier);
        uint256 dl = block.timestamp + 1 hours;
        bytes memory sig = _signClaim(userKeys[0], users[0], amounts[0], courier, dl);
        vm.prank(courier);
        vm.expectRevert(AirdropVault.NotCourier.selector);
        vault.claimFor(users[0], amounts[0], _proof(0), dl, sig);
    }

    function test_RevertWhen_CourierExpired() public {
        _activate(deadline);
        _grantCourier(uint128(total), uint128(total), uint64(block.timestamp + 1 hours));
        vm.warp(block.timestamp + 2 hours);
        uint256 dl = block.timestamp + 1 hours;
        bytes memory sig = _signClaim(userKeys[0], users[0], amounts[0], courier, dl);
        vm.prank(courier);
        vm.expectRevert(AirdropVault.CourierExpired.selector);
        vault.claimFor(users[0], amounts[0], _proof(0), dl, sig);
    }

    function test_RevertWhen_CourierOverPerClaimCap() public {
        _activate(deadline);
        _grantCourier(uint128(total), uint128(AMT), deadline);
        uint256 dl = block.timestamp + 1 hours;
        bytes memory sig = _signClaim(userKeys[1], users[1], amounts[1], courier, dl);
        vm.prank(courier);
        vm.expectRevert(AirdropVault.CourierCapExceeded.selector);
        vault.claimFor(users[1], amounts[1], _proof(1), dl, sig);
    }

    function test_RevertWhen_CourierOverTotalCap() public {
        _activate(deadline);
        _grantCourier(uint128(AMT * 2), uint128(AMT * 2), deadline);
        uint256 dl = block.timestamp + 1 hours;
        vm.startPrank(courier);
        vault.claimFor(users[0], amounts[0], _proof(0), dl, _signClaim(userKeys[0], users[0], amounts[0], courier, dl));
        bytes memory sig = _signClaim(userKeys[1], users[1], amounts[1], courier, dl);
        vm.expectRevert(AirdropVault.CourierCapExceeded.selector);
        vault.claimFor(users[1], amounts[1], _proof(1), dl, sig);
    }

    function test_RevertWhen_SignatureByWrongKey() public {
        _activate(deadline);
        _grantCourier(uint128(total), uint128(total), deadline);
        uint256 dl = block.timestamp + 1 hours;
        bytes memory sig = _signClaim(userKeys[0], users[1], amounts[1], courier, dl); // alice signs for bob
        vm.prank(courier);
        vm.expectRevert(AirdropVault.BadSignature.selector);
        vault.claimFor(users[1], amounts[1], _proof(1), dl, sig);
    }

    function test_RevertWhen_SignatureForOtherCourier() public {
        _activate(deadline);
        _grantCourier(uint128(total), uint128(total), deadline);
        uint256 dl = block.timestamp + 1 hours;
        bytes memory sig = _signClaim(userKeys[0], users[0], amounts[0], makeAddr("otherCourier"), dl);
        vm.prank(courier);
        vm.expectRevert(AirdropVault.BadSignature.selector);
        vault.claimFor(users[0], amounts[0], _proof(0), dl, sig);
    }

    function test_RevertWhen_SignatureExpired() public {
        _activate(deadline);
        _grantCourier(uint128(total), uint128(total), deadline);
        uint256 dl = block.timestamp + 1 hours;
        bytes memory sig = _signClaim(userKeys[0], users[0], amounts[0], courier, dl);
        vm.warp(dl + 1);
        vm.prank(courier);
        vm.expectRevert(AirdropVault.SignatureExpired.selector);
        vault.claimFor(users[0], amounts[0], _proof(0), dl, sig);
    }

    function test_RevertWhen_CourierReplaysSignature() public {
        _activate(deadline);
        _grantCourier(uint128(total), uint128(total), deadline);
        uint256 dl = block.timestamp + 1 hours;
        bytes memory sig = _signClaim(userKeys[0], users[0], amounts[0], courier, dl);
        vm.startPrank(courier);
        vault.claimFor(users[0], amounts[0], _proof(0), dl, sig);
        vm.expectRevert(AirdropVault.AlreadyClaimed.selector);
        vault.claimFor(users[0], amounts[0], _proof(0), dl, sig);
    }

    // ------------------------------------------------------------ fund / sweep
    function test_FundWithAuthorization() public {
        uint256 funderKey = 0xF00D;
        address funder = vm.addr(funderKey);
        mock.mint(funder, 1_000_000);
        uint256 before = token.balanceOf(address(vault));
        bytes32 nonce = keccak256("n1");
        bytes32 structHash = keccak256(
            abi.encode(
                mock.RECEIVE_WITH_AUTHORIZATION_TYPEHASH(),
                funder,
                address(vault),
                1_000_000,
                0,
                block.timestamp + 1 hours,
                nonce
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", mock.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(funderKey, digest);
        vault.fundWithAuthorization(funder, 1_000_000, 0, block.timestamp + 1 hours, nonce, v, r, s);
        assertEq(token.balanceOf(address(vault)), before + 1_000_000);
    }

    function test_SweepAfterDeadline() public {
        _activate(deadline);
        vm.prank(users[0]);
        vault.claim(amounts[0], _proof(0));
        vm.expectRevert(AirdropVault.RoundStillOpen.selector);
        vault.sweep();
        vm.warp(deadline + 1);
        vault.sweep();
        assertEq(token.balanceOf(treasury), total - amounts[0]);
    }

    function test_SecondRoundAfterFirstCloses() public {
        _activate(deadline);
        vm.warp(deadline + 1);
        uint64 d2 = uint64(block.timestamp + 7 days);
        _activate(d2);
        assertEq(vault.currentRound(), 2);
        // users can claim again in the new round
        vm.prank(users[0]);
        vault.claim(amounts[0], _proof(0));
    }

    /// Town loop: round 1 closes, leftovers are swept, the vault is refilled, a new root is approved.
    function test_TownLoop_SweepRefillNextRound() public {
        _activate(deadline);
        vm.prank(users[0]);
        vault.claim(amounts[0], _proof(0));
        vm.warp(deadline + 1);
        vault.sweep();
        assertEq(token.balanceOf(address(vault)), 0);

        // round 2 list: citizen users[0] + newcomer
        bytes32[] memory l2 = new bytes32[](2);
        address newcomer = makeAddr("newcomer");
        l2[0] = vault.leaf(users[0], AMT);
        l2[1] = vault.leaf(newcomer, AMT);
        bytes32 root2 = Merkle.root(l2);
        uint64 d2 = uint64(block.timestamp + 7 days);

        vm.prank(m0);
        uint256 id = vault.proposeRound(root2, 2 * AMT, d2);
        vm.prank(m2);
        vm.expectRevert(abi.encodeWithSelector(AirdropVault.Underfunded.selector, 0, 2 * AMT));
        vault.approve(id); // not refilled yet

        mock.mint(address(vault), 2 * AMT);
        vm.prank(m2);
        vault.approve(id);
        assertEq(vault.currentRound(), 2);

        vm.prank(users[0]);
        vault.claim(AMT, Merkle.proof(l2, 0));
        assertTrue(vault.hasClaimed(2, users[0]));
        // round-1 proof no longer works
        vm.prank(users[1]);
        vm.expectRevert(AirdropVault.InvalidProof.selector);
        vault.claim(amounts[1], _proof(1));
    }

    // ------------------------------------------------------------------- fuzz
    function testFuzz_RejectsArbitraryClaim(address who, uint256 amount) public {
        _activate(deadline);
        for (uint256 i; i < users.length; ++i) {
            vm.assume(!(who == users[i] && amount == amounts[i]));
        }
        vm.prank(who);
        vm.expectRevert(AirdropVault.InvalidProof.selector);
        vault.claim(amount, _proof(0));
    }

    function testFuzz_CourierCannotExceedCap(uint128 cap) public {
        cap = uint128(bound(cap, 1, total - 1));
        _activate(deadline);
        _grantCourier(cap, cap, deadline);
        uint256 dl = block.timestamp + 1 hours;
        vm.startPrank(courier);
        for (uint256 i; i < users.length; ++i) {
            bytes memory sig = _signClaim(userKeys[i], users[i], amounts[i], courier, dl);
            try vault.claimFor(users[i], amounts[i], _proof(i), dl, sig) {} catch {}
        }
        (, uint128 spent,,) = vault.couriers(courier);
        assertLe(spent, cap);
    }
}
