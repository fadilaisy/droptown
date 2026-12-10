"use client";
// Organizer: start an airdrop from MetaMask. Fund + propose in one click, a second Mayor approves,
// then the page hands the list to the Courier. Claimers then claim gasless on /claim.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import TopBar from "../../components/TopBar";
import { isAddress } from "viem";
import { short, txUrl, addressUrl, wib } from "../../lib/aevum";
import { hasWallet, connect, switchToAevum, onWalletChange } from "../../lib/wallet";
import { ACTIONS, TUSD8, reader, parseList, buildList, fmt, vaultState, courierState, courierVault, send, deployVault, fund, publishList } from "../../lib/organizer";

const AEVUM = 44005;
const listKey = (vault) => `dropcity.list.${String(vault).toLowerCase()}`;

function KV({ k, v, testid }) {
  return <div className="kv"><span className="k">{k}</span><span className="v" data-testid={testid}>{v}</span></div>;
}

function TxLine({ s }) {
  return (
    <div className="step" data-done={String(!!s.hash)}>
      <span className="dot" data-done={String(!!s.hash)} />
      <span className="label">{s.label}</span>
      <span className="meta">{s.hash ? <a href={txUrl(s.hash)} target="_blank" rel="noreferrer">{short(s.hash, 6, 4)}</a> : s.note}</span>
    </div>
  );
}

export default function OrganizePage() {
  const [me, setMe] = useState(null); // { address, chainId }
  const [vault, setVault] = useState(null);
  const [v, setV] = useState(null); // vault state
  const [cour, setCour] = useState(null); // courier state
  const [text, setText] = useState("");
  const [hours, setHours] = useState("1");
  const [busy, setBusy] = useState("");
  const [log, setLog] = useState([]);
  const [err, setErr] = useState("");
  const [published, setPublished] = useState(null);
  const [deploy, setDeploy] = useState({ m2: "", m3: "" });
  const [deployed, setDeployed] = useState(null);

  const refreshWallet = useCallback(async () => {
    if (!hasWallet()) return;
    const accounts = await window.ethereum.request({ method: "eth_accounts" });
    if (!accounts.length) return setMe(null);
    setMe({ address: accounts[0], chainId: Number(await window.ethereum.request({ method: "eth_chainId" })) });
  }, []);
  useEffect(() => { refreshWallet(); return onWalletChange(refreshWallet); }, [refreshWallet]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("vault");
    if (q) return setVault(q);
    courierVault().then(setVault).catch(() => setErr("Can't reach the Courier. Check NEXT_PUBLIC_COURIER_URL."));
  }, []);
  useEffect(() => { if (vault) setText(localStorage.getItem(listKey(vault)) ?? ""); }, [vault]);

  const load = useCallback(async () => {
    if (!vault) return;
    try {
      const st = await vaultState(vault, me?.address);
      setV(st);
      setCour(await courierState(vault).catch(() => null));
    } catch (e) {
      setErr(`Can't read the vault: ${e.shortMessage ?? e.message}`);
    }
  }, [vault, me]);
  useEffect(() => { load(); const id = setInterval(load, 8000); return () => clearInterval(id); }, [load]);

  const parsed = useMemo(() => parseList(text), [text]);
  const list = useMemo(() => buildList(parsed.entries), [parsed]);
  const live = v && list && v.round.root?.toLowerCase() === list.root.toLowerCase();

  // When the vault opens a round with this exact list, hand it to the Courier. A refusal (busy, rate limit)
  // is retried on the next refresh; the Courier keeps it only if it matches the on-chain root anyway.
  const publishing = useRef(false);
  useEffect(() => {
    if (!live || published === list.root || publishing.current) return;
    publishing.current = true;
    publishList(parsed.entries)
      .then(() => { setPublished(list.root); setErr(""); })
      .catch((e) => setErr(`Courier did not take the list yet (${e.message}). Trying again shortly.`))
      .finally(() => { publishing.current = false; });
  }, [live, list, parsed, published, v]);

  const add = (label, hash, note) => setLog((x) => [...x, { label, hash, note }]);
  async function run(name, fn) {
    setErr("");
    setBusy(name);
    try { await fn(); } catch (e) {
      const first = String(e.shortMessage ?? e.message).split("\n")[0].slice(0, 220);
      setErr(e.code === 4001 || /reject|denied/i.test(e.message) ? "You rejected it in the wallet. Nothing was sent." : first);
    } finally { setBusy(""); load(); }
  }

  async function onConnect() {
    if (!hasWallet()) return setErr("No wallet found. Install MetaMask, then reload.");
    try { setMe(await connect()); } catch (e) { setErr(e.shortMessage ?? e.message); }
  }

  const isMayor = v && v.mayorIndex >= 0;
  const need = v && list ? (list.total > v.balance ? list.total - v.balance : 0n) : 0n;
  const courierOk = cour && v && list && BigInt(cour.expiry) > v.now + BigInt(Math.round(Number(hours) * 3600)) && BigInt(cour.cap) - BigInt(cour.spent) >= list.total && BigInt(cour.perClaimCap) >= list.max;

  const start = () => run("start", async () => {
    localStorage.setItem(listKey(vault), text);
    setLog([]);
    const a = me.address;
    if (need > 0n) {
      add("Signed funding (no gas)", null, "signature");
      const f = await fund(a, vault, v.token, need);
      add(`Funded ${fmt(need)} tUSD8`, f.hash);
    }
    const now = (await reader().getBlock()).timestamp;
    const deadline = now + BigInt(Math.round(Number(hours) * 3600));
    const r = await send(a, vault, "proposeRound", [list.root, list.total, deadline]);
    add("Proposed the round (your approval: 1 of 2)", r.hash);
    if (!courierOk) {
      const c = await send(a, vault, "proposeCourier", [cour.address, list.total, list.max, deadline + 3600n]);
      add("Proposed the Courier (your approval: 1 of 2)", c.hash);
    }
  });

  const approveAll = () => run("approve", async () => {
    for (const p of v.proposals.filter((x) => !x.mine)) {
      const r = await send(me.address, vault, "approve", [p.id]);
      add(`Approved: ${ACTIONS[p.action] ?? "proposal"} #${p.id}`, r.hash);
    }
  });

  const onDeploy = () => run("deploy", async () => {
    const ms = [me.address, deploy.m2.trim(), deploy.m3.trim()];
    if (!ms.every((m) => isAddress(m, { strict: false }))) throw new Error("Enter two valid Mayor addresses.");
    if (new Set(ms.map((m) => m.toLowerCase())).size !== 3) throw new Error("The 3 Mayors must be 3 different wallets (you are Mayor 1).");
    const d = await deployVault(me.address, { token: TUSD8, treasury: me.address, mayors: ms });
    setDeployed(d);
    add("Deployed a new vault", d.hash);
  });

  const wrong = me && me.chainId !== AEVUM;
  const waiting = v?.proposals?.filter((p) => !p.mine) ?? [];

  return (
    <>
      <TopBar active="Organize" walletControl={false} />
      <main className="body claim-flow">
        <div>
          <h1 className="h1">Start an airdrop</h1>
          <p className="lede">Paste your list, fund it and open the round from your wallet. A second Mayor approves. Claimers pay no gas.</p>
        </div>

        <section className="card" aria-label="Wallet">
          <span className="tag">Your wallet</span>
          {!me && <button className="btn primary" onClick={onConnect}>Connect wallet</button>}
          {wrong && <>
            <p className="text">Your wallet is on another network.</p>
            <button className="btn primary" onClick={() => switchToAevum().then(refreshWallet).catch((e) => setErr(e.message))}>Switch to Aevum testnet</button>
          </>}
          {me && !wrong && <>
            <KV k="Wallet" v={short(me.address)} testid="org-wallet" />
            <KV k="Role" v={!v ? "…" : isMayor ? `Mayor ${v.mayorIndex + 1} of 3` : "Not a Mayor of this vault"} testid="org-role" />
          </>}
        </section>

        {v && <section className="card" aria-label="Vault">
          <span className="tag">Vault</span>
          <KV k="Address" v={<a href={addressUrl(vault)} target="_blank" rel="noreferrer">{short(vault)}</a>} testid="org-vault" />
          <KV k="Holds" v={`${fmt(v.balance)} tUSD8`} testid="org-balance" />
          <KV k="Round" v={v.currentRound === 0n ? "none yet" : `${v.currentRound} · ${v.open ? "open until" : "closed"} ${wib(v.round.deadline)}`} testid="org-round" />
          <KV k="Courier" v={cour ? `${short(cour.address)} · ${BigInt(cour.expiry) > v.now ? `until ${wib(cour.expiry)}` : "not allowed now"}` : "can't reach the Courier"} />
          {isMayor && <KV k="Your tUSD8" v={fmt(v.myTokens)} />}
        </section>}

        {v && <section className="card" aria-label="Step 1: Recipients">
          <span className="tag">Step 1 of 3</span>
          <h2 className="h2">Who gets tokens</h2>
          <p className="hint">One wallet per line: address, amount in tUSD8. A line with only an address gets 0.1.</p>
          <textarea className="field" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={"0x1234…abcd, 0.1\n0x5678…ef01, 0.25"} data-testid="org-list" aria-label="Recipients" />
          {list && <KV k="List" v={`${list.count} wallets · ${fmt(list.total)} tUSD8`} testid="org-total" />}
          {parsed.errors.map((e) => <p key={e} className="error">{e}</p>)}
          <label className="hint">Round length (hours) <input className="field small" value={hours} onChange={(e) => setHours(e.target.value)} inputMode="decimal" aria-label="Round length in hours" /></label>
        </section>}

        {v && <section className="card" aria-label="Step 2: Fund and propose">
          <span className="tag">Step 2 of 3</span>
          <h2 className="h2">Fund and propose</h2>
          <p className="text">{need > 0n ? `One signature moves ${fmt(need)} tUSD8 into the vault. Then two transactions propose the round and the Courier.` : "The vault holds enough. Two transactions propose the round and the Courier."}</p>
          {v.open && <p className="hint">Round {String(v.currentRound)} is still open. A new round can start after {wib(v.round.deadline)}.</p>}
          <button className="btn primary" data-testid="org-start" onClick={start} disabled={!isMayor || !list || parsed.errors.length > 0 || v.open || !!busy || live || !cour}>
            {busy === "start" ? "Check your wallet…" : "Start airdrop"}
          </button>
          {me && v && !isMayor && <p className="hint">Connect a wallet that is a Mayor of this vault.</p>}
        </section>}

        {v && <section className="card" aria-label="Step 3: Second Mayor approves">
          <span className="tag">Step 3 of 3</span>
          <h2 className="h2">Second Mayor approves</h2>
          {v.proposals.length === 0 && !live && <p className="text">Nothing waits for approval.</p>}
          {v.proposals.map((p) => (
            <KV key={String(p.id)} k={`${ACTIONS[p.action] ?? "Proposal"} #${p.id}`} v={`${p.count} of 2 approvals${p.mine ? " · you approved" : ""}`} testid={`org-proposal-${p.id}`} />
          ))}
          {v.proposals.length > 0 && waiting.length === 0 && <p className="hint">Switch MetaMask to another Mayor account to approve.</p>}
          {isMayor && waiting.length > 0 && <button className="btn primary" data-testid="org-approve" onClick={approveAll} disabled={!!busy}>
            {busy === "approve" ? "Check your wallet…" : `Approve ${waiting.length === 1 ? "it" : `all ${waiting.length}`}`}
          </button>}
          {live && <p className="text" data-testid="org-live">
            Round {String(v.currentRound)} is open with this list{published === list.root ? " and the Courier has it" : ". Sending it to the Courier…"}.
          </p>}
          {live && published === list.root && <div className="btns">
            <a className="btn primary" href="/claim">Open the claim page</a>
            <a className="btn secondary" href="/city">See the city</a>
          </div>}
        </section>}

        {log.length > 0 && <section className="card" aria-label="Transactions">
          <span className="tag">What happened</span>
          {log.map((s, i) => <TxLine key={i} s={s} />)}
        </section>}
        {err && <p className="error" role="alert">{err}</p>}

        {me && !wrong && <details className="card request">
          <summary>New organizer? Create your own vault</summary>
          <p className="hint">You become Mayor 1. Add two more Mayor wallets: any 2 of the 3 must approve each round.</p>
          <input className="field" placeholder="Mayor 2 address" value={deploy.m2} onChange={(e) => setDeploy({ ...deploy, m2: e.target.value })} aria-label="Mayor 2 address" />
          <input className="field" placeholder="Mayor 3 address" value={deploy.m3} onChange={(e) => setDeploy({ ...deploy, m3: e.target.value })} aria-label="Mayor 3 address" />
          <button className="btn secondary" data-testid="org-deploy" onClick={onDeploy} disabled={!!busy}>{busy === "deploy" ? "Check your wallet…" : "Deploy vault"}</button>
          {deployed && <p className="text" data-testid="org-deployed">
            Vault {short(deployed.address)} is live. Set <span className="mono">VAULT={deployed.address}</span> on the Courier, then open <a href={`/organize?vault=${deployed.address}`}>this page for it</a>.
          </p>}
        </details>}
      </main>
    </>
  );
}
