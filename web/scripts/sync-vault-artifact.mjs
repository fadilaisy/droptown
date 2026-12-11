// Copies the vault's ABI and creation bytecode from the Foundry build into the web app,
// so an organizer can deploy a vault from the browser. CI runs it with --check after
// `forge build`, so the browser can never deploy bytecode that differs from the tested contract.
//   node scripts/sync-vault-artifact.mjs          write web/lib/vault-artifact.json
//   node scripts/sync-vault-artifact.mjs --check  fail if it is out of date
import fs from "node:fs";

const src = new URL("../../contracts/out/AirdropVault.sol/AirdropVault.json", import.meta.url);
const dst = new URL("../lib/vault-artifact.json", import.meta.url);
const art = JSON.parse(fs.readFileSync(src, "utf8"));
const want = JSON.stringify({ contract: "AirdropVault", abi: art.abi, bytecode: art.bytecode.object }) + "\n";

// solc ends the code with a CBOR metadata blob (source hash); its last 2 bytes give its length.
// Two machines can differ only there, so the check compares the ABI and the code without it.
const stripMeta = (hex) => hex.slice(0, hex.length - (parseInt(hex.slice(-4), 16) + 2) * 2);
const same = (a, b) => JSON.stringify(a.abi) === JSON.stringify(b.abi) && stripMeta(a.bytecode) === stripMeta(b.bytecode);

if (process.argv.includes("--check")) {
  const have = fs.existsSync(dst) ? JSON.parse(fs.readFileSync(dst, "utf8")) : null;
  if (!have || !same(have, JSON.parse(want))) {
    console.error("web/lib/vault-artifact.json is out of date: run node web/scripts/sync-vault-artifact.mjs");
    process.exit(1);
  }
  console.log("vault artifact matches the Foundry build");
} else {
  fs.writeFileSync(dst, want);
  console.log(`wrote ${dst.pathname} (${art.bytecode.object.length / 2 - 1} bytes of bytecode)`);
}
