// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";

contract DAOTimelock is TimelockController {
    constructor(uint256 minDelay_, address[] memory proposers_, address[] memory executors_, address admin_)
        TimelockController(minDelay_, proposers_, executors_, admin_)
    {}
}
