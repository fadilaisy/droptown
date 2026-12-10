#!/usr/bin/env node
// Mayor review of wallets Scout put in the 30-59 band. Env: MAYOR_KEY (decide), COURIER_URL, REVIEW_FILE.
//   node src/review-cli.js <report> --approve <wallet> <note...>   sign "approve" and send it to the Courier
//   node src/review-cli.js <report> --reject  <wallet> <note...>   sign "reject" (the note becomes the reason)
//   node src/review-cli.js <report>                                list the wallets waiting for a decision
//   node src/review-cli.js apply <report>                          rewrite the report with the stored decisions
// One Mayor's signature decides a wallet. The Merkle root still needs 2 of 3 Mayors on-chain.
import fs from "node:fs";
import { getAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { applyReviewDecisions, createReviewStore, reportRound, reviewFilePath, reviewTypedData } from "./review.js";

const args = process.argv.slice(2);
const usage = () => {
  console.log("usage:\n  review-cli.js <report> [--approve|--reject] <wallet> <note>\n  review-cli.js <report>          (list)\n  review-cli.js apply <report>");
  process.exit(1);
};
const readReport = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

if (args[0] === "apply") {
  if (!args[1]) usage();
  const report = readReport(args[1]);
  const store = createReviewStore(reviewFilePath());
  const next = applyReviewDecisions(report, store.all());
  fs.writeFileSync(args[1], JSON.stringify(next, null, 2));
  console.log(
    `Review: ${next.clean.length - report.clean.length} approved -> clean, ${next.sybil.length - report.sybil.length} rejected -> sybil, ${next.review.length} still waiting -> ${args[1]}`,
  );
} else {
  const [file, flag, wallet, ...noteParts] = args;
  if (!file) usage();
  const report = readReport(file);
  const round = reportRound(report);
  if (!flag) {
    const store = createReviewStore(reviewFilePath());
    for (const r of report.review ?? []) {
      const d = store.find(r.address, round);
      console.log(`${(d?.decision ?? "waiting").padEnd(8)} round ${round} ${r.address} score ${r.score}\n  ${r.reason}${d ? `\n  Mayor: ${d.note}` : ""}`);
    }
    if (!(report.review ?? []).length) console.log("Nothing in the review band.");
  } else {
    if (!["--approve", "--reject"].includes(flag) || !wallet) usage();
    const decision = flag === "--approve" ? "approve" : "reject";
    const note = noteParts.join(" ");
    const account = privateKeyToAccount(process.env.MAYOR_KEY);
    const signature = await account.signTypedData(reviewTypedData({ wallet: getAddress(wallet), round, decision, note }));
    const res = await fetch(`${process.env.COURIER_URL ?? "http://localhost:8787"}/review/decision`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet, round, decision, note, mayor: account.address, signature }),
    });
    console.log(res.status, await res.json());
  }
}
