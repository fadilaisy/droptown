# Live-only DropTown on Vercel

Deploy the `web/` directory as a Next.js project, separately from the Vercel practice demo.
Configure these **before** building, because Next.js inlines the browser settings:

| Vercel variable | Production value |
| --- | --- |
| `NEXT_PUBLIC_LIVE_ONLY` | `1` |
| `NEXT_PUBLIC_COURIER_URL` | The public HTTPS base URL of the real Courier, with no credentials or query string |
| `NEXT_PUBLIC_RPC_URL` | `https://rpc-test.qday.info` |

The production build stops if live-only mode is enabled and the Courier URL
is missing or invalid. Live-only `/city` ignores `?sample=1` and doesn't
link to the simulation on an outage. Leave the flag unset on the separate
practice project. Never add wallet private keys or the Courier key to the
frontend project. No claimer address is set in Vercel; Claim uses the account
connected by the visitor and the Courier checks the approved list.

## Before promoting production

1. Run [Round 1 and start the real Courier](TESTNET_TWO_ROUNDS.md#3-round-1)
   against the Aevum vault. Use the approved claim file and store backend
   secrets only in the Courier's own runtime.
2. From outside the Courier host, verify `GET /health` and `GET /view-context`
   over HTTPS. Compare chain ID **44005**, the vault and the current round
   with the Aevum deployment evidence; verify the vault has deployed bytecode.
   URL validation during the build is not a health check.
3. Check `/city` without a wallet and `/city?sample=1`; both must show only
   the real round or an unavailable state. Open `/claim` in MetaMask and
   verify it uses the connected account and shows the right eligibility.
4. Record one confirmed testnet tUSD8 payout in the explorer. A successful
   Vercel deploy, local tests, or wallet connection alone is not a payout.
