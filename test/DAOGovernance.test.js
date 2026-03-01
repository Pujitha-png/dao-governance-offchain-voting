const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");
const { time, mine } = require("@nomicfoundation/hardhat-network-helpers");

describe("DAO Governance System", function () {
  const INITIAL_SUPPLY = ethers.parseEther("1000000");
  const MIN_DELAY = 3600;
  const VOTING_DELAY = 1;
  const VOTING_PERIOD = 10;
  const PROPOSAL_THRESHOLD = ethers.parseEther("1000");
  const QUORUM_PERCENTAGE = 4;

  let deployer;
  let proposer;
  let voter1;
  let voter2;
  let attester;
  let pauser;
  let recipient;

  let token;
  let timelock;
  let governor;
  let treasury;
  let box;
  let emergencyMultisig;

  async function deploySystem() {
    [deployer, proposer, voter1, voter2, attester, pauser, recipient] = await ethers.getSigners();

    const GOVToken = await ethers.getContractFactory("GOVToken");
    token = await GOVToken.deploy("Governance Token", "GOV", INITIAL_SUPPLY);
    await token.waitForDeployment();

    await (await token.transfer(proposer.address, ethers.parseEther("50000"))).wait();
    await (await token.transfer(voter1.address, ethers.parseEther("120000"))).wait();
    await (await token.transfer(voter2.address, ethers.parseEther("120000"))).wait();

    await (await token.connect(proposer).delegate(proposer.address)).wait();
    await (await token.connect(voter1).delegate(voter1.address)).wait();
    await (await token.connect(voter2).delegate(voter2.address)).wait();

    const DAOTimelock = await ethers.getContractFactory("DAOTimelock");
    timelock = await DAOTimelock.deploy(MIN_DELAY, [], [], deployer.address);
    await timelock.waitForDeployment();

    const EmergencyPauseMultisig = await ethers.getContractFactory("EmergencyPauseMultisig");
    emergencyMultisig = await EmergencyPauseMultisig.deploy(
      [pauser.address, attester.address, voter1.address],
      2
    );
    await emergencyMultisig.waitForDeployment();

    const DAOGovernor = await ethers.getContractFactory("DAOGovernor");
    governor = await upgrades.deployProxy(
      DAOGovernor,
      [
        "DAO Governor",
        await token.getAddress(),
        await timelock.getAddress(),
        VOTING_DELAY,
        VOTING_PERIOD,
        PROPOSAL_THRESHOLD,
        QUORUM_PERCENTAGE,
        deployer.address,
        attester.address,
        await emergencyMultisig.getAddress()
      ],
      { kind: "uups", initializer: "initialize" }
    );
    await governor.waitForDeployment();

    const Treasury = await ethers.getContractFactory("Treasury");
    treasury = await Treasury.deploy(await timelock.getAddress());
    await treasury.waitForDeployment();

    const Box = await ethers.getContractFactory("Box");
    box = await Box.deploy();
    await box.waitForDeployment();

    const proposerRole = await timelock.PROPOSER_ROLE();
    const executorRole = await timelock.EXECUTOR_ROLE();
    const cancellerRole = await timelock.CANCELLER_ROLE();
    const adminRole = await timelock.DEFAULT_ADMIN_ROLE();

    await (await timelock.grantRole(proposerRole, await governor.getAddress())).wait();
    await (await timelock.grantRole(executorRole, await governor.getAddress())).wait();
    await (await timelock.grantRole(cancellerRole, await governor.getAddress())).wait();
    await (await timelock.revokeRole(adminRole, deployer.address)).wait();

    await deployer.sendTransaction({ to: await treasury.getAddress(), value: ethers.parseEther("20") });
  }

  beforeEach(async function () {
    await deploySystem();
  });

  describe("GOVToken", function () {
    it("implements transfer/approve/transferFrom correctly", async function () {
      await (await token.connect(proposer).approve(voter1.address, ethers.parseEther("100"))).wait();
      await (await token.connect(voter1).transferFrom(proposer.address, voter2.address, ethers.parseEther("40"))).wait();

      expect(await token.balanceOf(voter2.address)).to.equal(ethers.parseEther("120040"));
      expect(await token.allowance(proposer.address, voter1.address)).to.equal(ethers.parseEther("60"));
    });

    it("supports delegateBySig and historical vote tracking", async function () {
      const nonce = await token.nonces(voter1.address);
      const chainId = (await ethers.provider.getNetwork()).chainId;
      const expiry = (await time.latest()) + 3600;

      const signature = await voter1.signTypedData(
        {
          name: "Governance Token",
          version: "1",
          chainId,
          verifyingContract: await token.getAddress()
        },
        {
          Delegation: [
            { name: "delegatee", type: "address" },
            { name: "nonce", type: "uint256" },
            { name: "expiry", type: "uint256" }
          ]
        },
        {
          delegatee: proposer.address,
          nonce,
          expiry
        }
      );

      const { v, r, s } = ethers.Signature.from(signature);
      await (await token.delegateBySig(proposer.address, nonce, expiry, v, r, s)).wait();

      await mine(1);
      const currentBlock = await ethers.provider.getBlockNumber();
      expect(await token.getPastVotes(proposer.address, currentBlock - 1)).to.be.gt(0);
    });
  });

  describe("Timelock + Governor", function () {
    it("configures timelock roles and delay correctly", async function () {
      const proposerRole = await timelock.PROPOSER_ROLE();
      const executorRole = await timelock.EXECUTOR_ROLE();
      const adminRole = await timelock.DEFAULT_ADMIN_ROLE();

      expect(await timelock.getMinDelay()).to.equal(MIN_DELAY);
      expect(await timelock.hasRole(proposerRole, await governor.getAddress())).to.equal(true);
      expect(await timelock.hasRole(executorRole, await governor.getAddress())).to.equal(true);
      expect(await timelock.hasRole(adminRole, deployer.address)).to.equal(false);
      expect(await timelock.hasRole(executorRole, ethers.ZeroAddress)).to.equal(false);
    });

    async function createTreasuryProposal(amount = ethers.parseEther("1"), description = "Treasury payout") {
      const encodedCall = treasury.interface.encodeFunctionData("withdrawFunds", [recipient.address, amount]);
      const targets = [await treasury.getAddress()];
      const values = [0];
      const calldatas = [encodedCall];

      const tx = await governor.connect(proposer).propose(targets, values, calldatas, description);
      const receipt = await tx.wait();
      const event = receipt.logs.find((l) => l.fragment && l.fragment.name === "ProposalCreated");
      return {
        proposalId: event.args.proposalId,
        targets,
        values,
        calldatas,
        descriptionHash: ethers.id(description)
      };
    }

    it("creates, votes, queues, and executes a proposal through timelock", async function () {
      const proposal = await createTreasuryProposal();

      await mine(VOTING_DELAY + 1);
      await expect(governor.connect(proposer).castVote(proposal.proposalId, 1)).to.emit(governor, "VoteCast");
      await expect(governor.connect(voter1).castVote(proposal.proposalId, 1)).to.emit(governor, "VoteCast");
      await expect(governor.connect(voter2).castVote(proposal.proposalId, 0)).to.emit(governor, "VoteCast");

      await mine(VOTING_PERIOD + 1);
      expect(await governor.state(proposal.proposalId)).to.equal(4n);

      await expect(
        governor.queue(proposal.targets, proposal.values, proposal.calldatas, proposal.descriptionHash)
      ).to.emit(governor, "ProposalQueued");

      await time.increase(MIN_DELAY + 1);
      await mine(1);

      const before = await ethers.provider.getBalance(recipient.address);
      await expect(
        governor.execute(proposal.targets, proposal.values, proposal.calldatas, proposal.descriptionHash)
      ).to.emit(governor, "ProposalExecuted");
      const after = await ethers.provider.getBalance(recipient.address);

      expect(after - before).to.equal(ethers.parseEther("1"));
      expect(await governor.state(proposal.proposalId)).to.equal(7n);
    });

    it("enforces proposer threshold via delegated votes", async function () {
      await expect(
        governor.connect(recipient).propose([await box.getAddress()], [0], [box.interface.encodeFunctionData("store", [11])], "No power")
      ).to.be.reverted;
    });

    it("rejects proposal creation with empty targets", async function () {
      await expect(governor.connect(proposer).propose([], [], [], "Empty proposal")).to.be.revertedWith(
        "Targets cannot be empty"
      );
    });

    it("prevents queue/execute for defeated proposals", async function () {
      const proposal = await createTreasuryProposal();

      await mine(VOTING_DELAY + 1);
      await governor.connect(voter2).castVote(proposal.proposalId, 0);
      await mine(VOTING_PERIOD + 1);

      expect(await governor.state(proposal.proposalId)).to.equal(3n);
      await expect(
        governor.queue(proposal.targets, proposal.values, proposal.calldatas, proposal.descriptionHash)
      ).to.be.reverted;
    });

    it("supports emergency pause mechanism controlled by designated multisig signer", async function () {
      const pauseData = governor.interface.encodeFunctionData("triggerEmergencyPause");
      const unpauseData = governor.interface.encodeFunctionData("liftEmergencyPause");

      await expect(
        emergencyMultisig.connect(pauser).submitTransaction(await governor.getAddress(), 0, pauseData)
      ).to.emit(emergencyMultisig, "TransactionSubmitted");

      await expect(emergencyMultisig.connect(attester).confirmTransaction(0)).to.emit(
        emergencyMultisig,
        "TransactionConfirmed"
      );

      await expect(emergencyMultisig.connect(pauser).executeTransaction(0)).to.emit(
        emergencyMultisig,
        "TransactionExecuted"
      );

      await expect(
        governor.connect(proposer).propose([await box.getAddress()], [0], [box.interface.encodeFunctionData("store", [9])], "Paused propose")
      ).to.be.revertedWithCustomError(governor, "EnforcedPause");

      await expect(
        emergencyMultisig.connect(attester).submitTransaction(await governor.getAddress(), 0, unpauseData)
      ).to.emit(emergencyMultisig, "TransactionSubmitted");

      await expect(emergencyMultisig.connect(voter1).confirmTransaction(1)).to.emit(
        emergencyMultisig,
        "TransactionConfirmed"
      );

      await expect(emergencyMultisig.connect(attester).executeTransaction(1)).to.emit(
        emergencyMultisig,
        "TransactionExecuted"
      );

      await expect(
        governor.connect(proposer).propose([await box.getAddress()], [0], [box.interface.encodeFunctionData("store", [7])], "Unpaused propose")
      ).to.emit(governor, "ProposalCreated");
    });

    it("blocks queue and execute while emergency pause is active", async function () {
      const proposal = await createTreasuryProposal(ethers.parseEther("0.2"), "Pause queue execute");
      await mine(VOTING_DELAY + 1);
      await governor.connect(proposer).castVote(proposal.proposalId, 1);
      await governor.connect(voter1).castVote(proposal.proposalId, 1);
      await mine(VOTING_PERIOD + 1);

      const pauseData = governor.interface.encodeFunctionData("triggerEmergencyPause");
      await emergencyMultisig.connect(pauser).submitTransaction(await governor.getAddress(), 0, pauseData);
      await emergencyMultisig.connect(attester).confirmTransaction(0);
      await emergencyMultisig.connect(pauser).executeTransaction(0);

      await expect(
        governor.queue(proposal.targets, proposal.values, proposal.calldatas, proposal.descriptionHash)
      ).to.be.revertedWithCustomError(governor, "EnforcedPause");

      await expect(
        governor.execute(proposal.targets, proposal.values, proposal.calldatas, proposal.descriptionHash)
      ).to.be.revertedWithCustomError(governor, "EnforcedPause");
    });

    it("stores off-chain attestation and allows lifecycle progression when attested as passed", async function () {
      const proposal = await createTreasuryProposal(ethers.parseEther("0.5"), "Offchain attested proposal");
      await mine(VOTING_DELAY + 1);

      const snapshotId = ethers.keccak256(ethers.toUtf8Bytes("snapshot-2026-02-28"));

      await expect(
        governor
          .connect(attester)
          .submitOffchainVoteResult(proposal.proposalId, snapshotId, true, 999999n, 222n, 111n)
      ).to.emit(governor, "OffchainVoteResultSubmitted");

      expect(await governor.state(proposal.proposalId)).to.equal(4n);

      await governor.queue(proposal.targets, proposal.values, proposal.calldatas, proposal.descriptionHash);
      await time.increase(MIN_DELAY + 1);
      await mine(1);

      await expect(
        governor.execute(proposal.targets, proposal.values, proposal.calldatas, proposal.descriptionHash)
      ).to.emit(governor, "ProposalExecuted");
    });

    it("rejects off-chain attestation from unauthorized account", async function () {
      const proposal = await createTreasuryProposal();
      await mine(VOTING_DELAY + 1);

      await expect(
        governor
          .connect(voter1)
          .submitOffchainVoteResult(proposal.proposalId, ethers.ZeroHash, true, 1n, 0n, 0n)
      ).to.be.revertedWithCustomError(governor, "AccessControlUnauthorizedAccount");
    });

    it("validates off-chain attestation inputs", async function () {
      const proposal = await createTreasuryProposal();
      await mine(VOTING_DELAY + 1);

      await expect(
        governor.connect(attester).submitOffchainVoteResult(proposal.proposalId, ethers.ZeroHash, true, 100n, 10n, 0n)
      ).to.be.revertedWith("Snapshot ID cannot be zero");

      await expect(
        governor.connect(attester).submitOffchainVoteResult(999999n, ethers.id("ghost"), true, 100n, 10n, 0n)
      ).to.be.revertedWith("Unknown proposal");

      await expect(
        governor.connect(attester).submitOffchainVoteResult(proposal.proposalId, ethers.id("bad-passed"), true, 10n, 10n, 0n)
      ).to.be.revertedWith("Invalid passed vote totals");
    });

    it("enforces timelock minimum delay", async function () {
      const proposal = await createTreasuryProposal(ethers.parseEther("0.3"), "Delay enforcement");
      await mine(VOTING_DELAY + 1);
      await governor.connect(proposer).castVote(proposal.proposalId, 1);
      await governor.connect(voter1).castVote(proposal.proposalId, 1);
      await mine(VOTING_PERIOD + 1);

      await governor.queue(proposal.targets, proposal.values, proposal.calldatas, proposal.descriptionHash);

      await expect(
        governor.execute(proposal.targets, proposal.values, proposal.calldatas, proposal.descriptionHash)
      ).to.be.reverted;
    });
  });
});
