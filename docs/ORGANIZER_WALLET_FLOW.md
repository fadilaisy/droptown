# Organizer setup with MetaMask

Open **/organize** on the live-testnet frontend. Use dedicated testnet accounts, never private keys or a recovery phrase. The configured organizer is the first approver. Add one required co-approver by **public address** (a backup is optional) and enter the explicitly approved recipient list (one address and tUSD8 amount per line).

The organizer chooses a roster first, then sees one field at a time. They can import a CSV (address, amount) or optionally remember their Mayor team in this browser. A private demo link can carry `#demo=coApprover,recipient,amount` in its URL fragment. To include a backup, use `#demo=coApprover,backup,recipient,amount`. The page validates the preset and shows a collapsed review before any transaction. The fragment is not sent to the server; treat the invitation link as private.

If the service wallet has no gas, the first organizer can send 0.01 testnet tQDAY from MetaMask. No signer export is needed.

1. Create the vault. MetaMask shows a testnet deployment transaction.
2. Fund it. MetaMask shows a limited EIP-3009 signature and then a funding transaction.
3. Propose the round and bounded Courier grant. MetaMask shows both transactions separately.
4. Send the two approval links to your co-approver or backup. They can review the amounts, root, vault and expiry, and approve from their own device. Both proposals need two distinct approvals, including yours. Without a backup, only the two configured wallets can approve.
5. Sign a publish message. Courier verifies the organizer signature, deployment receipt and bytecode, chain, approved root and scoped grant, then stores the first-round bundle in private Postgres. Share **/claim**. Claimers connect and sign one claim; the hosted Courier submits it and pays gas.

The wizard shows confirmed hashes and keeps a pending hash so a timeout does not prompt a duplicate transaction. Keep the setup open in the same browser until published. Only the operator sees private Scout evidence; the organizer's on-chain recipient list controls initial eligibility. A wallet lookup or case review isn't presented as deciding who received the first round.

## One-time hosting configuration

Use the server-only **ORGANIZER_ADDRESS** (the intended organizer's public EVM address) on the Courier deployment along with its existing **DATABASE_URL**, **WALLET_FLOW_COURIER_KEY** (generated and stored as a hosted secret for this wizard, not a customer wallet; legacy deployments continue to use COURIER_KEY), and official Aevum RPC. Leave **VAULT** and **VAULT_FROM_BLOCK** unset on a fresh wallet-managed deployment. An explicitly configured legacy vault disables the wizard API rather than overwriting that vault. Do not publish a new project over an existing campaign.

This is a single-organizer, first-round workflow, not multi-tenant hosting, account recovery across browsers, or replacement of a running campaign. Services still need normal deployment and monitoring. Browser-only clients should not see the legacy terminal launcher.

The compiled AirdropVault artifact uses the tracked Foundry Solidity 0.8.24/Shanghai configuration. If the contract changes, regenerate both checked-in organizer artifacts from the same successful Foundry build, retain the legacy bytecode for existing vaults, and run the equality check in agents/test/organizer.test.js.
