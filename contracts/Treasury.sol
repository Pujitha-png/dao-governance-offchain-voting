// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

contract Treasury is Ownable, Pausable {
    error InvalidRecipient();
    error InsufficientBalance(uint256 requested, uint256 available);

    event Deposited(address indexed sender, uint256 amount);
    event Withdrawn(address indexed recipient, uint256 amount);

    constructor(address owner_) Ownable(owner_) {
        require(owner_ != address(0), "Owner cannot be zero");
    }

    receive() external payable {
        emit Deposited(msg.sender, msg.value);
    }

    function deposit() external payable whenNotPaused {
        emit Deposited(msg.sender, msg.value);
    }

    function withdrawFunds(address payable recipient, uint256 amount) external onlyOwner whenNotPaused {
        if (recipient == address(0)) revert InvalidRecipient();
        uint256 balance = address(this).balance;
        if (amount > balance) revert InsufficientBalance(amount, balance);

        (bool sent,) = recipient.call{value: amount}("");
        require(sent, "Transfer failed");
        emit Withdrawn(recipient, amount);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function getBalance() external view returns (uint256) {
        return address(this).balance;
    }
}
