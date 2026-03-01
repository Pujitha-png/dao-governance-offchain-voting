# Test Report

## Environment

- OS: Windows
- Framework: Hardhat
- Solidity: 0.8.24

## Commands

```bash
npm run compile
npm run test
npm run coverage
```

## Latest Result

```text
  DAO Governance System
    GOVToken
      ✔ implements transfer/approve/transferFrom correctly
      ✔ supports delegateBySig and historical vote tracking
    Timelock + Governor
      ✔ configures timelock roles and delay correctly
      ✔ creates, votes, queues, and executes a proposal through timelock
      ✔ enforces proposer threshold via delegated votes
      ✔ rejects proposal creation with empty targets
      ✔ prevents queue/execute for defeated proposals
      ✔ supports emergency pause mechanism controlled by designated multisig signer
      ✔ blocks queue and execute while emergency pause is active
      ✔ stores off-chain attestation and allows lifecycle progression when attested as passed
      ✔ rejects off-chain attestation from unauthorized account
      ✔ validates off-chain attestation inputs
      ✔ enforces timelock minimum delay

  13 passing
```

## Coverage

```text
------------------|----------|----------|----------|----------|
File              |  % Stmts | % Branch |  % Funcs |  % Lines |
------------------|----------|----------|----------|----------|
 contracts/       |    88.76 |    52.88 |    73.17 |     90.2 |
  DAOGovernor.sol |    91.67 |    65.38 |    77.27 |    92.45 |
  DAOTimelock.sol |      100 |      100 |      100 |      100 |
  EmergencyPauseMultisig.sol |    95.83 |    43.75 |    85.71 |    96.77 |
  GOVToken.sol    |    83.33 |       50 |       80 |    83.33 |
  Treasury.sol    |    63.64 |    33.33 |    33.33 |    66.67 |
 contracts/mocks/ |        0 |      100 |        0 |        0 |
  Box.sol         |        0 |      100 |        0 |        0 |
------------------|----------|----------|----------|----------|
All files         |    87.78 |    52.88 |    71.43 |    88.46 |
------------------|----------|----------|----------|----------|
```
