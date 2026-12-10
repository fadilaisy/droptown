# Live DropTown on Vercel, without Railway

The web and Courier are independent Vercel projects from the same repo. Keep
the separate practice project unchanged. The hosted Courier is a Node Vercel
Function; it does not run `npm run courier` or store anything on the function
filesystem.

## 1. Configure a real Aevum campaign

Follow [Round 1](TESTNET_TWO_ROUNDS.md#3-round-1) through the Scout report. For a
usable live link, use 168 hours for the round and 192 for the grant; leave an
eligible wallet unclaimed if the helper has already claimed for its signer.
Keep the vault address, its actual deployment block, the approved claim list
and matching Scout report. Never commit keys or the private Scout report.

Create a **private Postgres** database available to the Courier project. On the
operator's machine, set `DATABASE_URL` and `VAULT` in the local environment.
From `agents/`, run:

```sh
npm ci
node scripts/seed-vercel-courier.js out/round1/claims.json out/round1/scout-report.json
```

The seed refuses a different chain, a stale root or a mismatched report. A new
round updates the active bundle and preserves the campaign's stored history.
Keep the connection string secret. Use a dedicated database or restrict its
runtime role to SELECT/UPDATE on the Courier table after seeding.

## 2. Deploy Courier

Set Vercel project root to `agents/`, framework **Other**, with these server-side
variables in the appropriate deployment environment. Do not use
`NEXT_PUBLIC_` with any secret:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Private TLS-enabled Postgres connection string |
| `AEVUM_RPC_URL` | `https://rpc-test.qday.info` |
| `VAULT` | Real Aevum vault address |
| `VAULT_FROM_BLOCK` | Its actual deploy block, decimal |
| `COURIER_KEY` | Dedicated, scoped, funded **testnet** Courier signer only; add directly as a sensitive Vercel variable |

Keep the deployer, Mayors and claimer keys out of Vercel. Verify the backend
preview first, then promote only a working deployment. The production Courier
API must be reachable by the frontend rewrite without an interactive Vercel
sign-in. Do not remove deployment protection from unrelated projects or
previews.

Verify `/health`, `/view-context` (44005, expected vault and round), and
`/city/evolution` (claimListCurrent true) against the [Aevum explorer](https://explorer-test.qday.info).
For a real browser transaction verify a 0.1 tUSD8 transfer from the vault,
submitted by the Courier. Do not confuse an HTTP success or a local Anvil
receipt with an Aevum payout.

## 3. Deploy the frontend

Vercel root `web/`, framework **Next.js**:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_LIVE_ONLY` | `1` |
| `COURIER_ORIGIN` | Stable production Courier HTTPS origin under `vercel.app` |
| `NEXT_PUBLIC_RPC_URL` | `https://rpc-test.qday.info` |

Remove an old `NEXT_PUBLIC_COURIER_URL` on this project. Live builds expose
only the relative `/api/courier` paths. The rewrite targets only known routes;
there is no user-supplied upstream. This does not make the public Courier
hostname a secret. Sign-in protection, wallet signatures, and the on-chain
root check are separate controls. With a signed-out browser verify `/city`
and `/city?sample=1` display the real round, and `/claim` uses only the connected
wallet. Leave the existing demo on its existing deployment.
