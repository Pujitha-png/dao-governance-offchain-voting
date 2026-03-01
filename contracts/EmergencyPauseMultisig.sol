// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract EmergencyPauseMultisig {
    error NotOwner();
    error InvalidRequirement();
    error TxDoesNotExist();
    error AlreadyConfirmed();
    error NotEnoughConfirmations();
    error AlreadyExecuted();

    struct Transaction {
        address target;
        uint256 value;
        bytes data;
        bool executed;
        uint256 confirmations;
    }

    mapping(address => bool) public isOwner;
    address[] public owners;
    uint256 public required;

    Transaction[] public transactions;
    mapping(uint256 => mapping(address => bool)) public isConfirmed;

    event TransactionSubmitted(uint256 indexed txId, address indexed owner, address indexed target, uint256 value);
    event TransactionConfirmed(uint256 indexed txId, address indexed owner);
    event TransactionExecuted(uint256 indexed txId, address indexed owner);

    modifier onlyOwner() {
        if (!isOwner[msg.sender]) revert NotOwner();
        _;
    }

    constructor(address[] memory owners_, uint256 required_) {
        uint256 ownersLen = owners_.length;
        if (ownersLen == 0 || required_ == 0 || required_ > ownersLen) revert InvalidRequirement();

        for (uint256 i = 0; i < ownersLen; ++i) {
            address owner = owners_[i];
            require(owner != address(0), "Owner cannot be zero");
            require(!isOwner[owner], "Duplicate owner");
            isOwner[owner] = true;
            owners.push(owner);
        }

        required = required_;
    }

    function submitTransaction(address target, uint256 value, bytes calldata data) external onlyOwner returns (uint256 txId) {
        require(target != address(0), "Target cannot be zero");
        txId = transactions.length;
        transactions.push(Transaction({
            target: target,
            value: value,
            data: data,
            executed: false,
            confirmations: 0
        }));

        emit TransactionSubmitted(txId, msg.sender, target, value);
        _confirmTransaction(txId, msg.sender);
    }

    function confirmTransaction(uint256 txId) external onlyOwner {
        _confirmTransaction(txId, msg.sender);
    }

    function executeTransaction(uint256 txId) external onlyOwner {
        if (txId >= transactions.length) revert TxDoesNotExist();
        Transaction storage txn = transactions[txId];
        if (txn.executed) revert AlreadyExecuted();
        if (txn.confirmations < required) revert NotEnoughConfirmations();

        txn.executed = true;
        (bool success,) = txn.target.call{value: txn.value}(txn.data);
        require(success, "Multisig call failed");

        emit TransactionExecuted(txId, msg.sender);
    }

    function getTransactionCount() external view returns (uint256) {
        return transactions.length;
    }

    function _confirmTransaction(uint256 txId, address owner) internal {
        if (txId >= transactions.length) revert TxDoesNotExist();
        if (isConfirmed[txId][owner]) revert AlreadyConfirmed();

        isConfirmed[txId][owner] = true;
        transactions[txId].confirmations += 1;

        emit TransactionConfirmed(txId, owner);
    }
}
