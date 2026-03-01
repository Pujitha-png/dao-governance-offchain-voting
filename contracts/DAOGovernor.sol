// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";

import {GovernorUpgradeable} from "@openzeppelin/contracts-upgradeable/governance/GovernorUpgradeable.sol";
import {GovernorSettingsUpgradeable} from "@openzeppelin/contracts-upgradeable/governance/extensions/GovernorSettingsUpgradeable.sol";
import {GovernorCountingSimpleUpgradeable} from "@openzeppelin/contracts-upgradeable/governance/extensions/GovernorCountingSimpleUpgradeable.sol";
import {GovernorVotesUpgradeable} from "@openzeppelin/contracts-upgradeable/governance/extensions/GovernorVotesUpgradeable.sol";
import {GovernorVotesQuorumFractionUpgradeable} from "@openzeppelin/contracts-upgradeable/governance/extensions/GovernorVotesQuorumFractionUpgradeable.sol";
import {GovernorTimelockControlUpgradeable} from "@openzeppelin/contracts-upgradeable/governance/extensions/GovernorTimelockControlUpgradeable.sol";
import {TimelockControllerUpgradeable} from "@openzeppelin/contracts-upgradeable/governance/TimelockControllerUpgradeable.sol";

import {IVotes} from "@openzeppelin/contracts/governance/utils/IVotes.sol";

contract DAOGovernor is
    Initializable,
    UUPSUpgradeable,
    AccessControlUpgradeable,
    PausableUpgradeable,
    GovernorUpgradeable,
    GovernorSettingsUpgradeable,
    GovernorCountingSimpleUpgradeable,
    GovernorVotesUpgradeable,
    GovernorVotesQuorumFractionUpgradeable,
    GovernorTimelockControlUpgradeable
{
    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;

    uint256 private _reentrancyStatus;

    bytes32 public constant OFFCHAIN_ATTESTER_ROLE = keccak256("OFFCHAIN_ATTESTER_ROLE");
    bytes32 public constant EMERGENCY_PAUSER_ROLE = keccak256("EMERGENCY_PAUSER_ROLE");

    struct OffchainAttestation {
        bool exists;
        bool passed;
        bytes32 snapshotId;
        uint256 forVotes;
        uint256 againstVotes;
        uint256 abstainVotes;
        address attester;
        uint64 submittedAt;
    }

    mapping(uint256 proposalId => OffchainAttestation attestation) private _offchainAttestations;

    event OffchainVoteResultSubmitted(
        uint256 indexed proposalId,
        bytes32 indexed snapshotId,
        bool passed,
        uint256 forVotes,
        uint256 againstVotes,
        uint256 abstainVotes,
        address indexed attester
    );

    event EmergencyPauseTriggered(address indexed pauser);
    event EmergencyPauseLifted(address indexed pauser);

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    modifier nonReentrant() {
        require(_reentrancyStatus != _ENTERED, "ReentrancyGuard: reentrant call");
        _reentrancyStatus = _ENTERED;
        _;
        _reentrancyStatus = _NOT_ENTERED;
    }

    function initialize(
        string memory name_,
        IVotes token_,
        address timelock_,
        uint48 votingDelayBlocks_,
        uint32 votingPeriodBlocks_,
        uint256 proposalThreshold_,
        uint256 quorumPercentage_,
        address admin_,
        address offchainAttester_,
        address emergencyPauser_
    ) public initializer {
        require(admin_ != address(0), "Admin cannot be zero");
        require(offchainAttester_ != address(0), "Attester cannot be zero");
        require(emergencyPauser_ != address(0), "Pauser cannot be zero");

        __Governor_init(name_);
        __GovernorSettings_init(votingDelayBlocks_, votingPeriodBlocks_, proposalThreshold_);
        __GovernorVotes_init(token_);
        __GovernorVotesQuorumFraction_init(quorumPercentage_);
        __GovernorTimelockControl_init(TimelockControllerUpgradeable(payable(timelock_)));
        __AccessControl_init();
        __Pausable_init();

        _reentrancyStatus = _NOT_ENTERED;

        _grantRole(DEFAULT_ADMIN_ROLE, admin_);
        _grantRole(OFFCHAIN_ATTESTER_ROLE, offchainAttester_);
        _grantRole(EMERGENCY_PAUSER_ROLE, emergencyPauser_);
    }

    function propose(
        address[] memory targets,
        uint256[] memory values,
        bytes[] memory calldatas,
        string memory description
    ) public override whenNotPaused returns (uint256) {
        require(targets.length > 0, "Targets cannot be empty");
        return super.propose(targets, values, calldatas, description);
    }

    function queue(
        address[] memory targets,
        uint256[] memory values,
        bytes[] memory calldatas,
        bytes32 descriptionHash
    ) public override whenNotPaused nonReentrant returns (uint256) {
        return super.queue(targets, values, calldatas, descriptionHash);
    }

    function execute(
        address[] memory targets,
        uint256[] memory values,
        bytes[] memory calldatas,
        bytes32 descriptionHash
    ) public payable override whenNotPaused nonReentrant returns (uint256) {
        return super.execute(targets, values, calldatas, descriptionHash);
    }

    function triggerEmergencyPause() external onlyRole(EMERGENCY_PAUSER_ROLE) {
        _pause();
        emit EmergencyPauseTriggered(msg.sender);
    }

    function liftEmergencyPause() external onlyRole(EMERGENCY_PAUSER_ROLE) {
        _unpause();
        emit EmergencyPauseLifted(msg.sender);
    }

    function submitOffchainVoteResult(
        uint256 proposalId,
        bytes32 snapshotId,
        bool passed,
        uint256 forVotes,
        uint256 againstVotes,
        uint256 abstainVotes
    ) external onlyRole(OFFCHAIN_ATTESTER_ROLE) whenNotPaused {
        require(snapshotId != bytes32(0), "Snapshot ID cannot be zero");
        require(proposalSnapshot(proposalId) > 0, "Unknown proposal");
        if (passed) {
            require(forVotes > againstVotes, "Invalid passed vote totals");
        }

        ProposalState current = super.state(proposalId);
        require(current != ProposalState.Executed, "Proposal already executed");
        require(current != ProposalState.Canceled, "Proposal canceled");

        _offchainAttestations[proposalId] = OffchainAttestation({
            exists: true,
            passed: passed,
            snapshotId: snapshotId,
            forVotes: forVotes,
            againstVotes: againstVotes,
            abstainVotes: abstainVotes,
            attester: msg.sender,
            submittedAt: uint64(block.timestamp)
        });

        emit OffchainVoteResultSubmitted(proposalId, snapshotId, passed, forVotes, againstVotes, abstainVotes, msg.sender);
    }

    function getOffchainAttestation(uint256 proposalId) external view returns (OffchainAttestation memory) {
        return _offchainAttestations[proposalId];
    }

    function state(uint256 proposalId)
        public
        view
        override(GovernorUpgradeable, GovernorTimelockControlUpgradeable)
        returns (ProposalState)
    {
        ProposalState baseState = super.state(proposalId);
        OffchainAttestation memory attestation = _offchainAttestations[proposalId];

        if (attestation.exists && attestation.passed) {
            if (baseState == ProposalState.Pending || baseState == ProposalState.Active || baseState == ProposalState.Defeated) {
                return ProposalState.Succeeded;
            }
        }

        return baseState;
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(AccessControlUpgradeable, GovernorUpgradeable)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }

    function proposalNeedsQueuing(uint256 proposalId)
        public
        view
        override(GovernorUpgradeable, GovernorTimelockControlUpgradeable)
        returns (bool)
    {
        return super.proposalNeedsQueuing(proposalId);
    }

    function votingDelay() public view override(GovernorUpgradeable, GovernorSettingsUpgradeable) returns (uint256) {
        return super.votingDelay();
    }

    function votingPeriod() public view override(GovernorUpgradeable, GovernorSettingsUpgradeable) returns (uint256) {
        return super.votingPeriod();
    }

    function proposalThreshold()
        public
        view
        override(GovernorUpgradeable, GovernorSettingsUpgradeable)
        returns (uint256)
    {
        return super.proposalThreshold();
    }

    function quorum(uint256 blockNumber)
        public
        view
        override(GovernorUpgradeable, GovernorVotesQuorumFractionUpgradeable)
        returns (uint256)
    {
        return super.quorum(blockNumber);
    }

    function _queueOperations(
        uint256 proposalId,
        address[] memory targets,
        uint256[] memory values,
        bytes[] memory calldatas,
        bytes32 descriptionHash
    ) internal override(GovernorUpgradeable, GovernorTimelockControlUpgradeable) returns (uint48) {
        return super._queueOperations(proposalId, targets, values, calldatas, descriptionHash);
    }

    function _executeOperations(
        uint256 proposalId,
        address[] memory targets,
        uint256[] memory values,
        bytes[] memory calldatas,
        bytes32 descriptionHash
    ) internal override(GovernorUpgradeable, GovernorTimelockControlUpgradeable) {
        super._executeOperations(proposalId, targets, values, calldatas, descriptionHash);
    }

    function _cancel(
        address[] memory targets,
        uint256[] memory values,
        bytes[] memory calldatas,
        bytes32 descriptionHash
    ) internal override(GovernorUpgradeable, GovernorTimelockControlUpgradeable) returns (uint256) {
        return super._cancel(targets, values, calldatas, descriptionHash);
    }

    function _executor() internal view override(GovernorUpgradeable, GovernorTimelockControlUpgradeable) returns (address) {
        return super._executor();
    }

    function _authorizeUpgrade(address newImplementation) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
