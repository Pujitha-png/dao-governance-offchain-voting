const hre = require("hardhat");

async function main() {
  const { ethers } = hre;
  const governorAddress = process.env.GOVERNOR_ADDRESS;
  const proposalIdRaw = process.env.PROPOSAL_ID;
  const snapshotIdRaw = process.env.SNAPSHOT_ID || "snapshot-demo";

  if (!governorAddress || !proposalIdRaw) {
    throw new Error("Set GOVERNOR_ADDRESS and PROPOSAL_ID in environment before running script");
  }

  const proposalId = BigInt(proposalIdRaw);
  const snapshotId = ethers.keccak256(ethers.toUtf8Bytes(snapshotIdRaw));

  const governor = await ethers.getContractAt("DAOGovernor", governorAddress);

  const tx = await governor.submitOffchainVoteResult(proposalId, snapshotId, true, 10_000n, 3_000n, 500n);
  await tx.wait();

  const state = await governor.state(proposalId);
  const attestation = await governor.getOffchainAttestation(proposalId);

  console.log("Off-chain result submitted for proposal:", proposalId.toString());
  console.log("Current on-chain governor state enum:", state.toString());
  console.log("Attestation:", attestation);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
