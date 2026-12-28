import { readFileSync, readdirSync } from "node:fs";

// Disposable in-memory PGlite: synthetic roles and identities only.
export async function checkDeliveryCore(PGlite) {
  const db = new PGlite();
  try {
    await db.exec(readFileSync("tests/sql/privileges/bootstrap.sql", "utf8"));
    for (const file of readdirSync("supabase/migrations").sort()) {
      if (!file.endsWith(".sql")) continue;
      await db.exec(readFileSync(`supabase/migrations/${file}`, "utf8")
        .replace("create extension if not exists pgcrypto with schema extensions;", ""));
    }
    await db.exec(readFileSync("tests/sql/delivery-core/fixtures.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/route-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/execution-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/tracking-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/privacy-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/notification-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/board-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/home-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/earnings-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/distance-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/outcome-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/order-edit-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/push-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/store-contact-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/account-deletion-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/courier-card-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/route-legs-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/route-paths-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/find-customer-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/neighborhood-centers-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/order-import-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/default-promise-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/auto-arrival-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/payment-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/day-close-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/shift-ended-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/queue-arrival-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/ifood-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/ifood-status-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/ifood-code-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/ifood-route-steps-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/arrival-position-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/live-signals-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/report-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/chat-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/delivery-chat-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/store-skips-courier-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/order-items-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/missing-items-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/integrations-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/cardapio-web-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/open-delivery-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/location-off-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/store-delivery-code-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/anota-ai-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/platform-admin-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/store-whatsapp-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/board-light-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/whatsapp-arrived-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/auto-day-close-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/retry-now-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/returned-order-contracts.sql", "utf8"));
    await db.exec(readFileSync("tests/sql/delivery-core/cancelled-route-waits-contracts.sql", "utf8"));
    console.log("PASS: delivery core orders, shifts, route composition, route execution, public tracking, courier area and web push, courier privacy, notification outbox and store board commands, courier home, courier earnings, store data and distance checks, per-route outcomes, courier card and photo, route legs and limits, returning customers, bairro centers, order import, default promise, arrival by GPS, payment at the door, day close, shift ended by the store, line by arrival, iFood intake, status, delivery code and webhook, live signals, reports, store-courier chat, courier-customer chat, store skipping the courier's steps, order items at the door, missing items as an occurrence, integrations base (links, events, progress outbox), Open Delivery (Saipos, Suitable), Cardápio Web (connection attempts, courier↔driver), courier location off on the board, store delivery code outside iFood, Anota AI (partner token, backstop read turn), platform admin (store approval, suspension, billing, reports, alerts), the store's own WhatsApp, light board read (numbers, 12 h of conversations), WhatsApp at the arrival, automatic day close, a retried delivery made early, a returned order edited or cancelled, cancelled routes out of the automatic dispatch, roles, idempotency and privileges");
  } finally { await db.close(); }
}
