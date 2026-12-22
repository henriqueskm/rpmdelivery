import assert from "node:assert/strict";

/** Fakes the store's RPCs at the Supabase URL; anything else fails the test. */
export async function withSupabase(rpc: (name: string, body: unknown) => Response, run: () => Promise<void>) {
  const originalFetch = globalThis.fetch;
  const keys = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"];
  const previous = keys.map(key => process.env[key]);
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://supabase.invalid";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "public-test-placeholder";
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    assert.ok(path.startsWith("/rest/v1/rpc/"), `only the store's RPCs are called directly: ${path}`);
    return rpc(path.slice("/rest/v1/rpc/".length), JSON.parse(String(init?.body ?? "null")));
  };
  try { await run(); } finally {
    globalThis.fetch = originalFetch;
    keys.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; });
  }
}
