import type { Page, WebSocketRoute } from "@playwright/test";

export const testUser = {
  id: "11111111-1111-4111-8111-111111111111",
  aud: "authenticated",
  role: "authenticated",
  email: "operador@example.test",
  app_metadata: { provider: "email", providers: ["email"] },
  user_metadata: { name: "Operador de teste" },
  created_at: "2026-01-01T00:00:00Z",
};
export const testRestaurant = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Cozinha da Vila",
  address: "Rua das Flores, 120, São Paulo",
  phone: null,
  latitude: -23.55,
  longitude: -46.63,
};

/** Answer of a store RPC: the JSON body, or a PostgREST error. */
export type RpcReply = { status?: number; json: unknown } | "abort";
export type RpcHandler = (body: Record<string, unknown>) => RpcReply | Promise<RpcReply>;

/** Empty operations board: the store has nothing going on. */
export const emptyBoard = () => ({
  serverNow: new Date().toISOString(),
  restaurant: { defaultPromiseMinutes: 60, issueTimeoutMinutes: 10 },
  couriers: [], routes: [], orders: [], issues: [],
});

type StoreStatus = "PENDING" | "ACTIVE" | "SUSPENDED" | "REFUSED";

type Options = {
  /** Store RPCs by name (get_operations_board answers an empty board by default). */
  rpc?: Record<string, RpcHandler>;
  existing?: boolean;
  /** The store's situation (ACTIVE by default). A store created in the test starts PENDING. */
  storeStatus?: StoreStatus;
  /** The account administers the platform (/administracao). */
  admin?: boolean;
  /** The signed-in member's role in the store (OWNER by default). */
  role?: "OWNER" | "MANAGER" | "OPERATOR";
  invalidLogin?: boolean;
  queryError?: boolean;
  rpcError?: boolean;
  signupSession?: boolean;
  slow?: boolean;
  /** The Edge Function ifood-sync (by default the store is not linked to iFood). */
  ifood?: RpcHandler;
  /** The integrations' outbox functions (cardapio-web-outbox, ...): 404 by default (not deployed). */
  outbox?: RpcHandler;
  /** Other Edge Functions by name (cardapio-web-oauth, cardapio-web-drivers, ...). */
  functions?: Record<string, RpcHandler>;
};

export async function mockSupabase(page: Page, options: Options = {}) {
  let existing = options.existing ?? false;
  const sockets: WebSocketRoute[] = [];
  const calls: {
    rpc: unknown[];
    unexpected: string[];
    /** Change it to approve or suspend the store in the middle of a test. */
    store: { status: StoreStatus };
    /** How many times the page asked to notify the platform's administrator. */
    adminAlerts: number;
    realtime: { joined: string[]; signal(topic: string): void };
  } = {
    rpc: [],
    unexpected: [],
    store: { status: options.storeStatus ?? "ACTIVE" },
    adminAlerts: 0,
    realtime: {
      joined: [],
      signal: topic => sockets.forEach(socket => socket.send(JSON.stringify(
        [null, null, `realtime:${topic}`, "broadcast", { type: "broadcast", event: "changed", payload: {} }]))),
    },
  };
  const accessToken = [
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
    Buffer.from(
      JSON.stringify({
        sub: testUser.id,
        exp: Math.floor(Date.now() / 1000) + 3600,
        role: "authenticated",
      }),
    ).toString("base64url"),
    "fake-test-signature",
  ].join(".");
  const session = {
    access_token: accessToken,
    refresh_token: "fake-test-refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    user: testUser,
  };
  // The routes' ways along the streets: none known unless the test answers (its own route comes later and wins).
  await page.route("**/api/routing/paths", route => route.fulfill({ json: { fetched: 0, partial: true,
    legs: Array((route.request().postDataJSON() as { points: unknown[] }).points.length - 1).fill(null) } }));
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const reply = (json: unknown, status = 200) =>
      route.fulfill({
        status,
        json,
        headers: {
          "access-control-allow-origin": "*",
          "x-supabase-api-version": "2024-01-01",
          "access-control-expose-headers": "x-supabase-api-version",
        },
      });
    if (route.request().method() === "OPTIONS") {
      await reply({});
      return;
    }
    if (options.slow && path.startsWith("/auth/v1/token"))
      await new Promise((resolve) => setTimeout(resolve, 600));
    if (path === "/auth/v1/token") {
      await reply(
        options.invalidLogin
          ? { code: "invalid_credentials", msg: "Invalid login credentials" }
          : session,
        options.invalidLogin ? 400 : 200,
      );
    } else if (path === "/auth/v1/signup") {
      await reply(
        options.signupSession ? session : { ...testUser, identities: [] },
      );
    } else if (path === "/auth/v1/user") {
      await reply(testUser);
    } else if (path === "/auth/v1/logout") {
      await reply({});
    } else if (path === "/rest/v1/restaurant_members") {
      await reply(
        options.queryError
          ? { message: "test failure", code: "XX000" }
          : existing
            ? [{ restaurant_id: testRestaurant.id, role: options.role ?? "OWNER" }]
            : [],
        options.queryError ? 500 : 200,
      );
    } else if (path === "/rest/v1/restaurants") {
      await reply(testRestaurant);
    } else if (path.startsWith("/rest/v1/rpc/") && path !== "/rest/v1/rpc/create_restaurant") {
      const name = path.slice("/rest/v1/rpc/".length);
      const handler = options.rpc?.[name]
        ?? (name === "get_my_access" ? (): RpcReply => options.queryError
          ? { status: 500, json: { message: "test failure", code: "XX000" } }
          : { json: { admin: options.admin ?? false, store: existing ? { id: testRestaurant.id, name: testRestaurant.name,
            address: testRestaurant.address, phone: testRestaurant.phone, status: calls.store.status, createdAt: "2026-12-22T14:20:00Z" } : null } } : undefined)
        ?? (name === "get_operations_board" ? (): RpcReply => ({ json: emptyBoard() }) : undefined)
        // The store's route suggestion limits (Dados da loja, "Sugerir rotas"): the defaults.
        ?? (name === "get_route_settings" ? (): RpcReply => ({ json: { maxStops: 8, maxDetourMinutes: 7, neighborMeters: 1500, autoDispatch: false, autoDispatchHoldMinutes: 5, deliveryCodeRequired: false,
          dayClose: { on: false, time: "23:30", nextAt: null }, canEdit: (options.role ?? "OWNER") !== "OPERATOR" } }) : undefined)
        // Relatórios, "Dias fechados": none yet.
        ?? (name === "get_closed_days" ? (): RpcReply => ({ json: [] }) : undefined)
        // A WhatsApp typed in a new order: nobody ordered from it before.
        ?? (name === "find_customer" ? (): RpcReply => ({ json: null }) : undefined)
        // "Sugerir rotas": no bairro history yet.
        ?? (name === "get_neighborhood_centers" ? (): RpcReply => ({ json: [] }) : undefined)
        // Integrações: no link yet, iFood not linked.
        ?? (name === "get_store_integrations" ? (): RpcReply => ({ json: { canManage: (options.role ?? "OWNER") !== "OPERATOR",
          integrations: [], attention: [], ifood: null } }) : undefined)
        // "WhatsApp da loja": no number linked.
        ?? (name === "get_store_whatsapp" ? (): RpcReply => ({ json: { canManage: (options.role ?? "OWNER") !== "OPERATOR", link: null } }) : undefined);
      if (!handler) {
        calls.unexpected.push(path);
        await reply({ message: "Unexpected mock endpoint" }, 500);
        return;
      }
      const answer = await handler(route.request().postDataJSON() ?? {});
      if (answer === "abort") await route.abort("internetdisconnected");
      else await reply(answer.json, answer.status ?? 200);
    } else if (path === "/functions/v1/ifood-sync") {
      const handler = options.ifood ?? ((): RpcReply => ({ json: { linked: false } }));
      const answer = await handler(route.request().postDataJSON() ?? {});
      if (answer === "abort") await route.abort("internetdisconnected");
      else await reply(answer.json, answer.status ?? 200);
    } else if (path.startsWith("/functions/v1/") && options.functions?.[path.slice("/functions/v1/".length)]) {
      const answer = await options.functions[path.slice("/functions/v1/".length)](route.request().postDataJSON() ?? {});
      if (answer === "abort") await route.abort("internetdisconnected");
      else await reply(answer.json, answer.status ?? 200);
    } else if (path === "/functions/v1/admin-alerts") {
      calls.adminAlerts += 1;
      await reply({ sent: 0, retry: 0, failed: 0 });
    } else if (/^\/functions\/v1\/[a-z-]+-outbox$/.test(path)) {
      const handler = options.outbox ?? ((): RpcReply => ({ status: 404, json: { error: "NOT_FOUND" } }));
      const answer = await handler(route.request().postDataJSON() ?? {});
      if (answer === "abort") await route.abort("internetdisconnected");
      else await reply(answer.json, answer.status ?? 200);
    } else if (path === "/rest/v1/rpc/create_restaurant") {
      calls.rpc.push(route.request().postDataJSON());
      if (!options.rpcError) { existing = true; calls.store.status = options.storeStatus ?? "PENDING"; }
      await reply(
        options.rpcError
          ? { message: "test failure", code: "XX000" }
          : testRestaurant.id,
        options.rpcError ? 500 : 200,
      );
    } else {
      calls.unexpected.push(path);
      await reply({ message: "Unexpected mock endpoint" }, 500);
    }
  });
  // Realtime (the panel's live signal): every join is accepted; signal() is the database's "changed".
  await page.routeWebSocket(/127\.0\.0\.1:54321\/realtime\/v1\/websocket/, socket => {
    sockets.push(socket);
    socket.onMessage(message => {
      let frame: unknown;
      try { frame = JSON.parse(String(message)); } catch { return; }
      if (!Array.isArray(frame)) return;
      const [joinRef, ref, topic, event] = frame as [string | null, string | null, string, string];
      if (event === "phx_join") calls.realtime.joined.push(topic);
      if (["phx_join", "heartbeat", "access_token", "phx_leave"].includes(event))
        socket.send(JSON.stringify([joinRef, ref, topic, "phx_reply", { status: "ok", response: { postgres_changes: [] } }]));
    });
  });
  return calls;
}
