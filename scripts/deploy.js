const hre = require("hardhat");
require("dotenv").config();

function envNum(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === "") {
    return fallback;
  }
  return BigInt(value);
}

async function main() {
  const { ethers, upgrades } = hre;
  const [deployer, owner2, owner3] = await ethers.getSigners();

  const tokenName = process.env.GOV_TOKEN_NAME || "Governance Token";
  const tokenSymbol = process.env.GOV_TOKEN_SYMBOL || "GOV";
  const initialSupply = envNum("INITIAL_SUPPLY_WEI", 1_000_000n * 10n ** 18n);

  const minDelay = Number(envNum("MIN_DELAY_SECONDS", 3600n));
  const votingDelay = Number(envNum("VOTING_DELAY_BLOCKS", 1n));
  const votingPeriod = Number(envNum("VOTING_PERIOD_BLOCKS", 20n));
  const proposalThreshold = envNum("PROPOSAL_THRESHOLD_WEI", 1_000n * 10n ** 18n);
  const quorumPercentage = Number(envNum("QUORUM_PERCENTAGE", 4n));

  const offchainAttester = process.env.OFFCHAIN_ATTESTER_ADDRESS || deployer.address;

  const explicitPauserMultisig = process.env.PAUSER_MULTISIG_ADDRESS;
  const multisigRequired = Number(process.env.PAUSER_MULTISIG_REQUIRED || 2);
  const multisigOwnersEnv = process.env.PAUSER_MULTISIG_OWNERS;

  console.log("Deploying contracts with:", deployer.address);

  const GOVToken = await ethers.getContractFactory("GOVToken");
  const govToken = await GOVToken.deploy(tokenName, tokenSymbol, initialSupply);
  await govToken.waitForDeployment();

  const DAOTimelock = await ethers.getContractFactory("DAOTimelock");
  const timelock = await DAOTimelock.deploy(minDelay, [], [], deployer.address);
  await timelock.waitForDeployment();

  let pauserMultisig;
  if (explicitPauserMultisig) {
    pauserMultisig = explicitPauserMultisig;
  } else {
    const defaultOwners = [deployer.address, owner2.address, owner3.address];
    const ownerList = multisigOwnersEnv
      ? multisigOwnersEnv
          .split(",")
          .map((value) => value.trim())
          .filter((value) => value.length > 0)
      : defaultOwners;

    const EmergencyPauseMultisig = await ethers.getContractFactory("EmergencyPauseMultisig");
    const deployedMultisig = await EmergencyPauseMultisig.deploy(ownerList, multisigRequired);
    await deployedMultisig.waitForDeployment();
    pauserMultisig = await deployedMultisig.getAddress();
  }

  const DAOGovernor = await ethers.getContractFactory("DAOGovernor");
  const governor = await upgrades.deployProxy(
    DAOGovernor,
    [
      "DAO Governor",
      await govToken.getAddress(),
      await timelock.getAddress(),
      votingDelay,
      votingPeriod,
      proposalThreshold,
      quorumPercentage,
      deployer.address,
      offchainAttester,
      pauserMultisig
    ],
    { kind: "uups", initializer: "initialize" }
  );
  await governor.waitForDeployment();

  const Treasury = await ethers.getContractFactory("Treasury");
  const treasury = await Treasury.deploy(await timelock.getAddress());
  await treasury.waitForDeployment();

  const proposerRole = await timelock.PROPOSER_ROLE();
  const executorRole = await timelock.EXECUTOR_ROLE();
  const cancellerRole = await timelock.CANCELLER_ROLE();
  const adminRole = await timelock.DEFAULT_ADMIN_ROLE();

  await (await timelock.grantRole(proposerRole, await governor.getAddress())).wait();
  await (await timelock.grantRole(executorRole, await governor.getAddress())).wait();
  await (await timelock.grantRole(cancellerRole, await governor.getAddress())).wait();
  await (await timelock.revokeRole(adminRole, deployer.address)).wait();

  console.log("\nDeployment Summary");
  console.log("GOVToken      :", await govToken.getAddress());
  console.log("DAOTimelock   :", await timelock.getAddress());
  console.log("DAOGovernor   :", await governor.getAddress());
  console.log("Treasury      :", await treasury.getAddress());
  console.log("Pause Multisig:", pauserMultisig);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
