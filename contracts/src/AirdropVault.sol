// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @dev Subset of EIP-3009 used to pull funds into the vault in one signed step.
interface IERC3009 {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}

/// @title Drop City AirdropVault
/// @notice Merkle airdrop vault for tUSD8 on QDay Aevum testnet.
///   - Mayor: 3 keys; a claim list (Merkle root) goes live only after 2-of-3 approve it.
///   - Courier: an AI relayer that submits users' signed claims so users pay no gas.
///     It is scoped: total cap, per-claim cap and expiry. Any single Mayor can revoke it instantly.
///   - Any single Mayor can pause; unpausing needs 2-of-3.
/// @dev Shanghai EVM only (no transient storage / mcopy). Uses OZ 5.0.2.
contract AirdropVault is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------ types
    enum Action {
        ActivateRound, // a = root, b = total, c = claimDeadline
        SetCourier, //    a = courier (as bytes32), b = totalCap, c = expiry, d = perClaimCap
        Unpause
    }

    struct Proposal {
        Action action;
        bytes32 a;
        uint256 b;
        uint256 c;
        uint256 d;
        uint8 approvals; // bitmask of mayor indexes that approved
        bool executed;
        uint64 expiresAt; // stale proposals cannot be approved
    }

    struct Round {
        bytes32 root;
        uint128 total; //     max that can be claimed this round
        uint128 claimed; //   claimed so far
        uint64 deadline; //   claims close after this timestamp
    }

    struct Courier {
        uint128 cap; //        total it may relay
        uint128 spent; //      relayed so far
        uint128 perClaimCap; // max per single claim
        uint64 expiry; //      unusable after this timestamp
    }

    uint64 public constant PROPOSAL_TTL = 3 days;

    bytes32 public constant CLAIM_TYPEHASH =
        keccak256("Claim(uint256 round,address account,uint256 amount,address courier,uint256 deadline)");

    // ------------------------------------------------------------------ state
    IERC20 public immutable token;
    address public immutable treasury; // where unclaimed funds go after a round ends
    address[3] public mayors;

    uint256 public currentRound; // 0 = none yet
    mapping(uint256 => Round) public rounds;
    mapping(uint256 => mapping(address => bool)) public hasClaimed;

    mapping(address => Courier) public couriers;

    Proposal[] internal _proposals;
    bool public paused;

    // ----------------------------------------------------------------- events
    event Proposed(uint256 indexed id, Action action, address indexed by);
    event Approved(uint256 indexed id, address indexed by, uint8 approvals);
    event RoundActivated(uint256 indexed round, bytes32 root, uint256 total, uint64 deadline);
    event Claimed(uint256 indexed round, address indexed account, uint256 amount, address indexed relayer);
    event CourierSet(address indexed courier, uint256 cap, uint256 perClaimCap, uint64 expiry);
    event CourierRevoked(address indexed courier, address indexed by);
    event Funded(address indexed from, uint256 amount);
    event Swept(uint256 indexed round, uint256 amount);
    event Paused(address indexed by);
    event Unpaused();

    // ----------------------------------------------------------------- errors
    error NotMayor();
    error BadMayors();
    error IsPaused();
    error UnknownProposal();
    error AlreadyExecuted();
    error AlreadyApproved();
    error ProposalExpired();
    error RoundStillOpen();
    error RoundClosed();
    error Underfunded(uint256 have, uint256 need);
    error AlreadyClaimed();
    error InvalidProof();
    error OverRoundTotal();
    error NotCourier();
    error CourierExpired();
    error CourierCapExceeded();
    error SignatureExpired();
    error BadSignature();
    error BadParams();

    modifier onlyMayor() {
        if (_mayorIndex(msg.sender) == type(uint256).max) revert NotMayor();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert IsPaused();
        _;
    }

    constructor(IERC20 token_, address treasury_, address[3] memory mayors_) EIP712("DropCity AirdropVault", "1") {
        if (address(token_) == address(0) || treasury_ == address(0)) revert BadParams();
        if (mayors_[0] == address(0) || mayors_[1] == address(0)) revert BadMayors();
        // The third slot may be empty. The approval threshold is always two.
        for (uint256 i; i < 3; ++i) {
            for (uint256 j; j < i; ++j) {
                if (mayors_[i] == mayors_[j]) revert BadMayors();
            }
        }
        token = token_;
        treasury = treasury_;
        mayors = mayors_;
    }

    // ============================================================ Mayor quorum: two approvals

    /// @notice Propose a new claim round. Proposer's approval counts as 1 of 2.
    function proposeRound(bytes32 root, uint256 total, uint64 deadline) external onlyMayor returns (uint256 id) {
        if (root == bytes32(0) || total == 0 || total > type(uint128).max || deadline <= block.timestamp) {
            revert BadParams();
        }
        id = _propose(Action.ActivateRound, root, total, deadline, 0);
    }

    /// @notice Propose granting (or replacing) a scoped Courier role.
    function proposeCourier(address courier, uint128 cap, uint128 perClaimCap, uint64 expiry)
        external
        onlyMayor
        returns (uint256 id)
    {
        if (courier == address(0) || cap == 0 || perClaimCap == 0 || perClaimCap > cap || expiry <= block.timestamp) {
            revert BadParams();
        }
        id = _propose(Action.SetCourier, bytes32(uint256(uint160(courier))), cap, expiry, perClaimCap);
    }

    function proposeUnpause() external onlyMayor returns (uint256 id) {
        id = _propose(Action.Unpause, 0, 0, 0, 0);
    }

    /// @notice Second Mayor approves; the action runs as soon as 2 of 3 have approved.
    function approve(uint256 id) external onlyMayor {
        _approve(id, msg.sender);
    }

    /// @notice Emergency brake: any one Mayor.
    function pause() external onlyMayor {
        paused = true;
        emit Paused(msg.sender);
    }

    /// @notice Kill switch for a Courier: any one Mayor, takes effect immediately.
    function revokeCourier(address courier) external onlyMayor {
        delete couriers[courier];
        emit CourierRevoked(courier, msg.sender);
    }

    // ================================================================= funding

    /// @notice Pull tUSD8 in with a single EIP-3009 signature from the funder (no approve tx).
    function fundWithAuthorization(
        address from,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        IERC3009(address(token)).receiveWithAuthorization(
            from, address(this), value, validAfter, validBefore, nonce, v, r, s
        );
        emit Funded(from, value);
    }

    // ================================================================== claims

    /// @notice Claim your own allocation (you pay gas).
    function claim(uint256 amount, bytes32[] calldata proof) external nonReentrant whenNotPaused {
        _claim(msg.sender, amount, proof, msg.sender);
    }

    /// @notice Courier submits a claim the user signed off-chain (user pays no gas).
    /// @param signature EIP-712 `Claim` signed by `account` naming this courier.
    function claimFor(
        address account,
        uint256 amount,
        bytes32[] calldata proof,
        uint256 sigDeadline,
        bytes calldata signature
    ) external nonReentrant whenNotPaused {
        Courier storage c = couriers[msg.sender];
        if (c.expiry == 0) revert NotCourier();
        if (block.timestamp > c.expiry) revert CourierExpired();
        if (amount > c.perClaimCap || uint256(c.spent) + amount > c.cap) revert CourierCapExceeded();
        if (block.timestamp > sigDeadline) revert SignatureExpired();

        bytes32 digest = _hashTypedDataV4(
            keccak256(abi.encode(CLAIM_TYPEHASH, currentRound, account, amount, msg.sender, sigDeadline))
        );
        if (!SignatureChecker.isValidSignatureNow(account, digest, signature)) revert BadSignature();

        c.spent += uint128(amount);
        _claim(account, amount, proof, msg.sender);
    }

    /// @notice After a round's deadline, send what is left to the treasury.
    function sweep() external nonReentrant {
        uint256 r = currentRound;
        if (r == 0 || block.timestamp <= rounds[r].deadline) revert RoundStillOpen();
        uint256 bal = token.balanceOf(address(this));
        if (bal > 0) token.safeTransfer(treasury, bal);
        emit Swept(r, bal);
    }

    // ================================================================== views

    function claimDigest(uint256 round, address account, uint256 amount, address courier, uint256 sigDeadline)
        external
        view
        returns (bytes32)
    {
        return _hashTypedDataV4(keccak256(abi.encode(CLAIM_TYPEHASH, round, account, amount, courier, sigDeadline)));
    }

    function leaf(address account, uint256 amount) public pure returns (bytes32) {
        // Double-hashed leaf, same as OpenZeppelin StandardMerkleTree (["address","uint256"]).
        return keccak256(bytes.concat(keccak256(abi.encode(account, amount))));
    }

    function proposal(uint256 id) external view returns (Proposal memory) {
        if (id >= _proposals.length) revert UnknownProposal();
        return _proposals[id];
    }

    function proposalCount() external view returns (uint256) {
        return _proposals.length;
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // =============================================================== internal

    function _claim(address account, uint256 amount, bytes32[] calldata proof, address relayer) internal {
        uint256 r = currentRound;
        Round storage rd = rounds[r];
        if (r == 0 || block.timestamp > rd.deadline) revert RoundClosed();
        if (hasClaimed[r][account]) revert AlreadyClaimed();
        if (!MerkleProof.verifyCalldata(proof, rd.root, leaf(account, amount))) revert InvalidProof();
        if (uint256(rd.claimed) + amount > rd.total) revert OverRoundTotal();

        hasClaimed[r][account] = true;
        rd.claimed += uint128(amount);
        token.safeTransfer(account, amount);
        emit Claimed(r, account, amount, relayer);
    }

    function _propose(Action action, bytes32 a, uint256 b, uint256 c, uint256 d) internal returns (uint256 id) {
        id = _proposals.length;
        _proposals.push(Proposal(action, a, b, c, d, 0, false, uint64(block.timestamp) + PROPOSAL_TTL));
        emit Proposed(id, action, msg.sender);
        _approve(id, msg.sender);
    }

    function _approve(uint256 id, address mayor) internal {
        if (id >= _proposals.length) revert UnknownProposal();
        Proposal storage p = _proposals[id];
        if (p.executed) revert AlreadyExecuted();
        if (block.timestamp > p.expiresAt) revert ProposalExpired();
        uint8 bit = uint8(1 << _mayorIndex(mayor));
        if (p.approvals & bit != 0) revert AlreadyApproved();
        p.approvals |= bit;
        uint8 count = _popcount(p.approvals);
        emit Approved(id, mayor, count);
        if (count >= 2) {
            p.executed = true;
            _execute(p);
        }
    }

    function _execute(Proposal storage p) internal {
        if (p.action == Action.ActivateRound) {
            uint256 prev = currentRound;
            if (prev != 0 && block.timestamp <= rounds[prev].deadline) revert RoundStillOpen();
            if (p.c <= block.timestamp) revert BadParams();
            uint256 bal = token.balanceOf(address(this));
            if (bal < p.b) revert Underfunded(bal, p.b);
            uint256 r = prev + 1;
            currentRound = r;
            rounds[r] = Round({root: p.a, total: uint128(p.b), claimed: 0, deadline: uint64(p.c)});
            emit RoundActivated(r, p.a, p.b, uint64(p.c));
        } else if (p.action == Action.SetCourier) {
            if (p.c <= block.timestamp) revert BadParams();
            address courier = address(uint160(uint256(p.a)));
            couriers[courier] =
                Courier({cap: uint128(p.b), spent: 0, perClaimCap: uint128(p.d), expiry: uint64(p.c)});
            emit CourierSet(courier, p.b, p.d, uint64(p.c));
        } else {
            paused = false;
            emit Unpaused();
        }
    }

    function _mayorIndex(address who) internal view returns (uint256) {
        if (who == address(0)) return type(uint256).max;
        for (uint256 i; i < 3; ++i) {
            if (mayors[i] == who) return i;
        }
        return type(uint256).max;
    }

    function _popcount(uint8 x) internal pure returns (uint8 n) {
        while (x != 0) {
            n += x & 1;
            x >>= 1;
        }
    }
}
