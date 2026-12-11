import postgres from "postgres";

let client;
export function db() {
  if (!process.env.DATABASE_URL) throw Error("DATABASE_URL required");
  return client ??= postgres(process.env.DATABASE_URL, { max: 3, prepare: false, connect_timeout: 5, idle_timeout: 20 });
}

export async function withCampaign(sql, campaign, fn) {
  return sql.begin(async (tx) => {
    await tx`SET LOCAL lock_timeout = '4s'`;
    await tx`SET LOCAL idle_in_transaction_session_timeout = '115s'`;
    const [record] = await tx`SELECT bundle, state FROM droptown_courier WHERE campaign = ${campaign} FOR UPDATE`;
    if (!record) throw Error("No active campaign data configured");
    const { result, state, bundle } = await fn(record);
    if (state) await tx`UPDATE droptown_courier SET state = ${tx.json(state)} WHERE campaign = ${campaign}`;
    // A new claim list from POST /claims. The Courier only returns one after the on-chain root check.
    if (bundle) await tx`UPDATE droptown_courier SET bundle = ${tx.json(bundle)} WHERE campaign = ${campaign}`;
    return result;
  });
}
