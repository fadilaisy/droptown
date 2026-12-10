# Hosting the demo: one link for organizers and claimers

Two parts go online. Both are free or cheap. Neither needs a key in the repo.

| Part | What it is | Where | Needs |
|---|---|---|---|
| Web app | `web/` (Next.js) | Vercel | `NEXT_PUBLIC_COURIER_URL` |
| Courier | `agents/` (Node HTTP server) | Railway, Render or Fly (any Docker host with a volume) | `COURIER_KEY` secret, `VAULT`, a volume at `/data` |

After this, an organizer opens `https://<site>/organize`, connects MetaMask and starts a round. A claimer opens `https://<site>/claim`, connects MetaMask and claims with 0 tQDAY. No terminal.

## 1. One-time: the vault and the Courier wallet

1. Make a fresh MetaMask account for the Courier. Fund it with about 0.01 tQDAY. It pays claim gas only. Never use a wallet that holds real funds.
2. Pick three Mayor wallets (for example your own MetaMask accounts). Any 2 of 3 approve each round.
3. Open the deployed site at `/organize`, connect Mayor 1, open "New organizer? Create your own vault", enter Mayors 2 and 3, and press **Deploy vault**. Copy the vault address it shows.
   You can also deploy before the Courier is online: run the web app locally with `npm run dev` in `web/`.

## 2. Courier on Railway (example)

1. New project, "Deploy from GitHub repo", pick `fadilaisy/droptown`, set the root directory to `agents`. Railway finds `agents/Dockerfile`.
2. Add a volume mounted at `/data`.
3. Variables:
   - `COURIER_KEY`: the Courier wallet's private key, added as a secret in Railway. Never in chat, git or a screenshot.
   - `VAULT`: the vault address from step 1.
   - `VAULT_FROM_BLOCK`: the vault's deploy block (on the explorer), so the city feed does not scan the whole chain.
4. Generate a public domain. Check `https://<courier>/health` answers with the Courier address.

Render or Fly work the same way: Docker from `agents/`, a disk at `/data`, the same three variables.

## 3. Web app on Vercel

1. Import `fadilaisy/droptown`, root directory `web`.
2. Set `NEXT_PUBLIC_COURIER_URL=https://<courier>` and redeploy.
3. Open `/organize`. The page reads the vault from the Courier.

## 4. First payout

1. `/organize` as Mayor 1: paste wallets and amounts, set the round length (1 hour for a demo), press **Start airdrop**. MetaMask asks for one free signature (funding) and two transactions (propose round, propose Courier).
2. Switch MetaMask to Mayor 2 and press **Approve**. The round opens on-chain and the page hands the list to the Courier.
3. A listed wallet opens `/claim`, connects and signs. The Courier pays the gas and the page links the transaction on the explorer.

## Safety

- The Courier accepts a claim list only when it rebuilds to the root that 2 of 3 Mayors opened on-chain. A wrong or forged list is refused.
- The Courier can only spend within the cap, per-claim cap and expiry the Mayors granted, and any one Mayor can revoke it.
- To undo a hosting mistake: revoke the Courier from any Mayor wallet (`revokeCourier`) and delete the host's secret.
