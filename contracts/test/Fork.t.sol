// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Base} from "./Base.t.sol";
import {AirdropVault} from "../src/AirdropVault.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface IFiatToken {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function decimals() external view returns (uint8);
    function authorizationState(address, bytes32) external view returns (bool);
}

/// @notice Runs against the real tUSD8 on QDay Aevum testnet (chain 44005).
///   AEVUM_RPC_URL=https://rpc-test.qday.info forge test --match-contract Fork -vv
/// Skipped automatically when AEVUM_RPC_URL is not set.
contract ForkTest is Base {
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    bool noFork;

    function setUp() public {
        string memory rpc = vm.envOr("AEVUM_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            noFork = true;
            return;
        }
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 44005, "not Aevum testnet");
        token = IERC20(TUSD8);
        vault = new AirdropVault(token, treasury, [m0, m1, address(0)]);
        _setUsers(4);
    }

    modifier onlyFork() {
        if (noFork) vm.skip(true);
        _;
    }

    function test_fork_tokenShape() public onlyFork {
        assertEq(IFiatToken(TUSD8).decimals(), 6);
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("tUSD8"),
                keccak256("2"),
                block.chainid,
                TUSD8
            )
        );
        assertEq(IFiatToken(TUSD8).DOMAIN_SEPARATOR(), expected, "tUSD8 EIP-712 domain changed");
    }

    /// Funder signs one EIP-3009 authorization; vault pulls it; Mayors approve; Courier relays a gasless claim.
    function test_fork_fullLoop_realTUSD8() public onlyFork {
        uint256 funderKey = 0xF00D;
        address funder = vm.addr(funderKey);
        deal(TUSD8, funder, total);

        bytes32 nonce = keccak256("drop-city-fork");
        uint256 validBefore = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256(
                    "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
                ),
                funder,
                address(vault),
                total,
                0,
                validBefore,
                nonce
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", IFiatToken(TUSD8).DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(funderKey, digest);
        vault.fundWithAuthorization(funder, total, 0, validBefore, nonce, v, r, s);
        assertEq(token.balanceOf(address(vault)), total);
        assertTrue(IFiatToken(TUSD8).authorizationState(funder, nonce));

        uint64 deadline = uint64(block.timestamp + 1 days);
        _activate(deadline);
        vm.prank(m0);
        uint256 grant = vault.proposeCourier(courier, uint128(total), uint128(total), deadline);
        vm.prank(m1);
        vault.approve(grant);

        uint256 dl = block.timestamp + 1 hours;
        bytes memory sig = _signClaim(userKeys[0], users[0], amounts[0], courier, dl);
        vm.prank(courier);
        vault.claimFor(users[0], amounts[0], _proof(0), dl, sig);
        assertEq(token.balanceOf(users[0]), amounts[0]);

        vm.prank(users[1]);
        vault.claim(amounts[1], _proof(1));
        assertEq(token.balanceOf(users[1]), amounts[1]);
    }
}
