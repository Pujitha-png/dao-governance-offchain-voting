# DAO Governance Off-chain Voting (Hybrid)

An end-to-end Hardhat project that implements a modular DAO governance stack on EVM:

- `GOVToken` (ERC20 + ERC20Permit + ERC20Votes)
- `DAOTimelock` (execution delay and operation gating)
- `DAOGovernor` (OpenZeppelin Governor modules + UUPS upgradeability + emergency pause + conceptual off-chain vote attestation)
- `Treasury` (governed asset holder)
- `EmergencyPauseMultisig` (2-of-3 multisig used to trigger emergency pause/unpause)

The design combines on-chain token-weighted governance with a conceptual bridge for off-chain result attestation to support Snapshot-like workflows.

## Project Structure

```
contracts/
  GOVToken.sol
  DAOTimelock.sol
  DAOGovernor.sol
  Treasury.sol
  mocks/Box.sol
scripts/
  deploy.js
  simulateOffchainResult.js
test/
  DAOGovernance.test.js
hardhat.config.js
docker-compose.yml
Dockerfile
.env.example
```

## Architecture Diagram

```mermaid
flowchart LR
      U[Token Holders] -->|delegate / vote| G[DAOGovernor (UUPS Proxy)]
      A[Off-chain Attester] -->|submitOffchainVoteResult| G
      M[EmergencyPauseMultisig] -->|trigger/lift pause| G
      G -->|queue/execute proposals| T[DAOTimelock]
      T -->|onlyOwner actions| R[Treasury]
      GOV[GOVToken ERC20Votes] -->|voting snapshots| G
```

## Key Design Decisions

1. **OpenZeppelin-first composition**
   - Reuses audited governance primitives (`GovernorSettings`, `GovernorCountingSimple`, `GovernorVotesQuorumFraction`, `GovernorTimelockControl`) for security and predictability.

2. **Upgradeable Governor (UUPS)**
   - `DAOGovernor` uses a proxy so the protocol can patch logic while retaining proposal state and role configuration.
   - Upgrade authorization is locked behind `DEFAULT_ADMIN_ROLE`.

3. **Emergency pause controlled by separate signer (multisig-ready)**
   - `EMERGENCY_PAUSER_ROLE` can halt proposal creation/queue/execution.
   - Role is intentionally separated from proposer/voter flow.

4. **Conceptual off-chain attestation path**
   - `submitOffchainVoteResult(...)` is restricted to `OFFCHAIN_ATTESTER_ROLE`.
   - Input checks enforce non-zero snapshot id, known proposal id, and coherent passed vote totals.
   - If attested as passed, proposal state is conceptually treated as `Succeeded`, enabling normal timelock queue/execution.

5. **Strict timelock role ownership model**
   - `DAOGovernor` is granted both `PROPOSER_ROLE` and `EXECUTOR_ROLE` on timelock.
   - Deployer `DEFAULT_ADMIN_ROLE` on timelock is revoked after setup.
   - This avoids open execution and aligns with tightly controlled governance execution.

6. **Event-driven transparency**
   - Native Governor and Timelock events plus custom events (`OffchainVoteResultSubmitted`, pause events).

## Security Considerations

- **Access Control:** strict role checks via `AccessControlUpgradeable`.
- **Execution Delay:** timelock enforces minimum delay before proposal execution.
- **External Calls:** governor queue/execute are guarded with `nonReentrant`.
- **Emergency Controls:** pause/unpause is role-restricted and intended for multisig operation.
- **Multisig Emergency Flow:** emergency pause actions are executed through a threshold multisig transaction flow.
- **Validation:** explicit `require` checks and custom errors for invalid recipient/balance in treasury.

## Gas & Efficiency Notes

- Uses established OZ vote snapshot primitives (`ERC20Votes`) instead of custom snapshot storage.
- Stores off-chain attestation in compact struct and avoids redundant writes.
- Enables optimizer in `hardhat.config.js` (`runs: 200`).

## Setup

### 1) Install dependencies

```bash
npm install
```

### 2) Configure environment

```bash
cp .env.example .env
```

Populate:

- `RPC_URL`
- `PRIVATE_KEY`
- `ETHERSCAN_API_KEY` (optional)
- governance/timelock parameters
- `PAUSER_MULTISIG_ADDRESS`
- `PAUSER_MULTISIG_OWNERS`
- `PAUSER_MULTISIG_REQUIRED`
- `OFFCHAIN_ATTESTER_ADDRESS`

Notes:

- If `PAUSER_MULTISIG_ADDRESS` is provided, deploy script uses it directly as `EMERGENCY_PAUSER_ROLE` holder.
- If `PAUSER_MULTISIG_ADDRESS` is omitted, deploy script auto-deploys `EmergencyPauseMultisig` and assigns it `EMERGENCY_PAUSER_ROLE`.

## Compile & Test

```bash
npm run compile
npm run test
npm run coverage
```

## Evaluator Quick Run

Use these exact commands in order:

```bash
npm install
npm run compile
npm run test
npm run coverage
npm run deploy:hardhat
```

## Local Deployment

Terminal 1:

```bash
npx hardhat node
```

Terminal 2:

```bash
npm run deploy:local
```

Single-command in-memory deployment:

```bash
npm run deploy:hardhat
```

## Testnet Deployment (Sepolia)

```bash
npm run deploy:sepolia
```

## How to Interact (Typical Flow)

1. **Delegate voting power**
   - `GOVToken.delegate(delegatee)`
2. **Create proposal**
   - `DAOGovernor.propose(targets, values, calldatas, description)`
3. **Vote**
   - `castVote(proposalId, support)` with `support`: `0=Against, 1=For, 2=Abstain`
4. **Queue after success**
   - `queue(targets, values, calldatas, descriptionHash)`
5. **Execute after timelock delay**
   - `execute(targets, values, calldatas, descriptionHash)`

### Off-chain Attestation Demo

Set env:

- `GOVERNOR_ADDRESS`
- `PROPOSAL_ID`
- `SNAPSHOT_ID` (optional label)

Run:

```bash
npx hardhat run scripts/simulateOffchainResult.js --network localhost
```

## Docker Usage

Run local node:

```bash
docker compose up hardhat-node
```

Run tests:

```bash
docker compose up dao-tests --build
```

Deploy to local node:

```bash
docker compose up dao-deploy-local --build
```

## Upgrade Strategy (UUPS)

- Current governor is deployed behind a UUPS proxy.
- To upgrade:
  1. Deploy new implementation.
  2. Call proxy upgrade through an account with `DEFAULT_ADMIN_ROLE`.
  3. Re-run governance smoke tests.
- Storage layout compatibility must be preserved across versions.

## Testing Strategy

`test/DAOGovernance.test.js` validates:

- Token transfer/approval/`transferFrom`
- Delegation + `delegateBySig` + historical vote snapshots
- Proposal lifecycle: create → vote → succeeded/defeated → queue → execute
- Quorum/threshold enforcement and invalid action reverts
- Timelock delay enforcement
- Emergency pause behavior
- Off-chain vote attestation flow

See `TEST_REPORT.md` for run evidence format.

## Core Requirement Coverage Map

- ERC20 + delegation + snapshots: `contracts/GOVToken.sol`
- Timelock with minimum delay and role model: `contracts/DAOTimelock.sol`
- Governor with settings/counting/quorum/timelock control: `contracts/DAOGovernor.sol`
- Proposal creation/voting/queue/execution events and state transitions: `contracts/DAOGovernor.sol` + `test/DAOGovernance.test.js`
- Emergency pause controlled by multisig: `contracts/EmergencyPauseMultisig.sol` + `test/DAOGovernance.test.js`
- Off-chain attestation simulation: `submitOffchainVoteResult` + `scripts/simulateOffchainResult.js`
- Deployment wiring: `scripts/deploy.js`
- Dockerized run path: `docker-compose.yml` + `Dockerfile`

## Evidence of Functionality

### Deployment Output (Hardhat in-memory)

```text
Deploying contracts with: 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266

Deployment Summary
GOVToken      : 0x5FbDB2315678afecb367f032d93F642f64180aa3
DAOTimelock   : 0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512
DAOGovernor   : 0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9
Treasury      : 0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9
Pause Multisig: 0x0165878A594ca255338adfa4d48449f69242Eb8F
```

### Test Output Summary

```text
13 passing
```

### Coverage Summary

```text
All files | 87.78% statements | 50% branches | 71.43% functions | 88.46% lines
```
