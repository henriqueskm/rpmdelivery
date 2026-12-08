// Connecting a store to Cardápio Web (CW App Store, OAuth 2.0 with PKCE). Deployed without the
// Supabase JWT check, because Cardápio Web sends the owner's browser back here without one; the
// POST checks the JWT itself.
//
//   POST { restaurantId } with the member's JWT (the Integrações page, "Conectar"): only the store's
//     owner or manager. Keeps an opaque state and the PKCE verifier (10 min, used once) and answers
//     { url }: Cardápio Web's authorization page, where the store's owner there picks the store.
//   GET ?code&state (Cardápio Web's redirect): trades the code for the tokens, reads which Cardápio
//     Web store authorized (identity/context) and keeps both with the attempt, then sends the browser
//     to /integracoes?cardapio-web=confirmar&conexao=… (or =erro&motivo=…). GET ?error&state: the
//     owner said no, or is not the owner there.
//   POST { confirm } with the member's JWT (the Integrações page, at once on that return): links the
//     store (integration_connect: an account belongs to one store), only for the user who started.
//     So an authorization link someone else started never ties the owner's Cardápio Web store to
//     another RpmDelivery store.
// No token, code or verifier is logged or put in a URL of ours.
import {
  authorizeLink, callbackError, codeChallenge, codeExchange, identityUrl, landing, parseIdentity,
  parseTokenAnswer, randomToken, readCwConfig, tokenUrl,
} from "../_shared/cardapio-web/api.ts";
import { CORS, env, reply, runtime, serviceCall, signedInUser, UUID } from "../_shared/cardapio-web/runtime.ts";

const redirect = (location: string) => new Response(null, { status: 303, headers: { location, "cache-control": "no-store" } });

runtime.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  const baseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const config = readCwConfig(env);
  if (!baseUrl || !serviceKey || !config) return reply(503, { error: "CARDAPIO_WEB_NOT_CONFIGURED" });
  const service = serviceCall(baseUrl, serviceKey);

  if (request.method === "POST") {
    const userId = await signedInUser(request, baseUrl, serviceKey);
    if (!userId) return reply(401, { error: "RPM_AUTH_REQUIRED" });
    const input = await request.json().catch(() => null);
    if (typeof input?.confirm === "string") {
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(input.confirm)) return reply(400, { error: "RPM_CONNECT_EXPIRED" });
      const linked = await service("cardapio_web_oauth_confirm", { p_user_id: userId, p_confirm_token: input.confirm });
      if (linked.ok) { console.log("cardapio-web-oauth: connected"); return reply(200, { ok: true }); }
      const message = (linked.payload as { message?: unknown } | null)?.message;
      const known = ["RPM_CONNECT_EXPIRED", "RPM_CONNECT_OTHER_USER", "RPM_INTEGRATION_TAKEN", "RPM_MANAGER_REQUIRED"];
      return typeof message === "string" && known.includes(message)
        ? reply(message === "RPM_CONNECT_EXPIRED" ? 410 : 409, { error: message })
        : reply(500, { error: "RPM_CONNECT_FAILED" });
    }
    const restaurantId = input?.restaurantId;
    if (typeof restaurantId !== "string" || !UUID.test(restaurantId)) return reply(400, { error: "RPM_STORE_FIELDS" });
    const state = randomToken(32);
    const verifier = randomToken(48);
    const begun = await service("cardapio_web_oauth_begin",
      { p_user_id: userId, p_restaurant_id: restaurantId, p_state: state, p_verifier: verifier });
    if (!begun.ok) {
      const manager = (begun.payload as { message?: unknown } | null)?.message === "RPM_MANAGER_REQUIRED";
      return reply(manager ? 403 : 500, { error: manager ? "RPM_MANAGER_REQUIRED" : "RPM_CONNECT_FAILED" });
    }
    return reply(200, { url: authorizeLink(config, state, await codeChallenge(verifier)) });
  }

  if (request.method !== "GET") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const query = new URL(request.url).searchParams;
  const state = query.get("state") ?? "";
  const taken = /^[A-Za-z0-9_-]{32,128}$/.test(state) ? await service("cardapio_web_oauth_take", { p_state: state }) : null;
  const attempt = taken?.ok ? taken.payload as { restaurantId?: string; userId?: string; verifier?: string } | null : null;
  // Unknown, expired or already used: start again from the Integrações page.
  if (!attempt?.restaurantId || !attempt.userId || !attempt.verifier) return redirect(landing(config, "erro", "EXPIRADO"));
  const code = query.get("code");
  if (!code || query.get("error")) return redirect(landing(config, "erro", callbackError(query.get("error"))));

  try {
    const exchanged = await fetch(tokenUrl(config), { ...codeExchange(config, code, attempt.verifier), signal: AbortSignal.timeout(10_000) });
    const secret = exchanged.ok ? parseTokenAnswer(await exchanged.json().catch(() => null), Date.now()) : null;
    if (!exchanged.ok) await exchanged.body?.cancel();
    if (!secret) {
      console.warn("cardapio-web-oauth: token exchange refused", exchanged.status);
      return redirect(landing(config, "erro", "AUTORIZACAO"));
    }
    const who = await fetch(identityUrl(config), {
      headers: { authorization: `Bearer ${secret.accessToken}`, accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    const identity = who.ok ? parseIdentity(await who.json().catch(() => null)) : null;
    if (!who.ok) await who.body?.cancel();
    if (!identity) {
      console.warn("cardapio-web-oauth: identity not read", who.status);
      return redirect(landing(config, "erro", "LOJA"));
    }
    const confirm = randomToken(32);
    const kept = await service("cardapio_web_oauth_finish", { p_state: state, p_confirm_token: confirm,
      p_account_id: identity.companyId, p_account_name: identity.companyName, p_secret: secret });
    if (!kept.ok || kept.payload !== true) return redirect(landing(config, "erro", "SALVAR"));
    return redirect(landing(config, "confirmar", confirm));
  } catch {
    return redirect(landing(config, "erro", "INDISPONIVEL"));
  }
});
