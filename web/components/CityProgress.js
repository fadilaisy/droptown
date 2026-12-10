"use client";
// Progressive city construction (decisions V8, O1): which stages the recorded events have reached.
// Built only from GET /city/evolution (agents/src/evolution.js); nothing here is inferred or invented.
// Stages describe activity, not trust: a bigger city is not a safer or fairer one.
import { STAGES } from "../lib/city";

export default function CityProgress({ evolution, sample }) {
  const reached = new Set(evolution.stages ?? []);
  const f = evolution.foundation ?? {};
  const t = evolution.totals ?? {};
  const mode = sample || evolution.simulated ? "Sample" : evolution.mode === "replay" ? `Replay of round ${evolution.round}` : "Live";
  return (
    <section className="ccard city-progress" aria-label="How the city has grown" data-testid="city-progress" data-stage={evolution.stage}>
      <h2 className="h2 row"><span>City growth</span><span className="ctag" data-testid="city-mode">{mode}</span></h2>
      <ol className="stages">
        {STAGES.map((s) => (
          <li key={s.id} data-reached={reached.has(s.id)} aria-current={evolution.stage === s.id ? "step" : undefined} data-testid={`stage-${s.id}`}>
            <span aria-hidden="true">{reached.has(s.id) ? "✓" : "·"}</span> {s.label}
            <span className="sr-only">{reached.has(s.id) ? " (reached)" : " (not yet)"}</span>
          </li>
        ))}
      </ol>
      <p className="text">{STAGES.find((s) => s.id === evolution.stage)?.text}</p>
      <ul className="facts">
        <li data-on={Boolean(f.vaultFunded)}>Vault {f.vaultFunded ? "funded" : "not funded yet"}</li>
        <li data-on={Boolean(f.courierAuthorized)}>Courier {f.courierRevoked ? "revoked" : f.courierAuthorized ? "authorized" : "not authorized yet"}</li>
        <li data-on={Boolean(f.rootApproved)}>{f.rootApproved ? `Round ${evolution.round} approved (2 of 3 Mayors)` : "No round approved yet"}</li>
        {f.paused && <li data-on="false">Vault paused</li>}
      </ul>
      {t.properties > 0 && (
        <p className="hint" data-testid="growth-totals">
          {t.properties} homes · {t.returning} returning · {t.newThisRound} new in round {evolution.round} · {t.claimedThisRound} lit by confirmed claims
        </p>
      )}
      {evolution.eligibilityPending && <p className="hint" role="note">This round's list is not recorded yet: {evolution.eligibilityPending}.</p>}
    </section>
  );
}