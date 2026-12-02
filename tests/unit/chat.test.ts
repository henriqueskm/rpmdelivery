import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chatLines, chatRefusal, chatTime, conversations, isBoardChat, parseChatMessage, parseChatView, settleOutgoing, totalUnread,
  type BoardChat, type ChatView,
} from "../../features/operations/live/chat.ts";
import { parseBoard } from "../../features/operations/live/board.ts";

const message = (n: number, from: "STORE" | "COURIER", readAt: string | null = null) => ({
  id: `m${n}`, clientId: `c${n}`, from, body: `msg ${n}`, sentAt: `2026-12-02T17:0${n}:00Z`, readAt,
});
const view = (): ChatView => ({
  shiftId: "s1", side: "STORE", courierName: "Bruno Alves", storeName: "Cozinha da Vila", open: true, unread: 1,
  messages: [message(1, "STORE", "2026-12-02T17:02:00Z"), message(2, "STORE"), message(3, "COURIER")],
});
const chat = (shiftId: string, unread: number, lastAt: string, name = "X"): BoardChat => ({
  shiftId, courierName: name, open: true, unread, lastAt, lastFrom: "COURIER", lastBody: "oi",
});

test("the conversation is read as sent; anything off is refused", () => {
  assert.equal(parseChatView(view())?.messages.length, 3);
  assert.equal(parseChatView({ ...view(), side: "ADMIN" }), null);
  assert.equal(parseChatView({ ...view(), messages: [{ ...message(1, "STORE"), sentAt: "ontem" }] }), null);
  assert.equal(parseChatView(null), null);
  assert.equal(parseChatMessage(message(4, "STORE"))?.id, "m4");
  assert.equal(parseChatMessage({ id: "x" }), null);
});

test("ticks: seen is two, sent is one, waiting is the clock, refused says why", () => {
  const lines = chatLines(view(), [
    { clientId: "c9", body: "sem internet", createdAt: 1 },
    { clientId: "c10", body: "recusada", createdAt: 2, failed: "O turno terminou. A mensagem não foi enviada." },
  ], "STORE");
  assert.deepEqual(lines.map(l => [l.body, l.mine, l.tick]), [
    ["msg 1", true, "read"], ["msg 2", true, "sent"], ["msg 3", false, null],
    ["sem internet", true, "pending"], ["recusada", true, "failed"],
  ]);
  assert.equal(lines[4].failed, "O turno terminou. A mensagem não foi enviada.");
});

test("a waiting message the server already has shows once, and stops waiting", () => {
  const outgoing = [{ clientId: "c2", body: "msg 2", createdAt: 1 }, { clientId: "c9", body: "nova", createdAt: 2 }];
  assert.equal(chatLines(view(), outgoing, "STORE").length, 4);
  assert.deepEqual(settleOutgoing(outgoing, view()).map(o => o.clientId), ["c9"]);
  assert.equal(settleOutgoing(outgoing, null).length, 2);
});

test("no answer keeps the clock; a refusal from the server says why", () => {
  assert.equal(chatRefusal(undefined), null);
  assert.equal(chatRefusal(""), null);
  assert.equal(chatRefusal("PGRST301"), null);
  assert.equal(chatRefusal("55000"), "O turno terminou. A mensagem não foi enviada.");
  assert.equal(chatRefusal("54000"), "Muitas mensagens seguidas. Espere um pouco e tente de novo.");
  assert.equal(chatRefusal("22023"), "Mensagem vazia ou longa demais.");
  assert.equal(chatRefusal("P0001"), "Não foi possível enviar.");
});

test("the list: couriers on shift first (unread on top), then ended shifts of the day", () => {
  const chats = [chat("s2", 0, "2026-12-02T17:05:00Z", "Dani"), chat("s9", 2, "2026-12-02T16:00:00Z", "Ex-turno")];
  chats[1].open = false;
  const list = conversations([{ id: "s1", name: "Ana" }, { id: "s2", name: "Dani" }, { id: "s3", name: "Caio" }], chats);
  assert.deepEqual(list.map(c => [c.name, c.open, c.unread]), [
    ["Ex-turno", false, 2], ["Dani", true, 0], ["Ana", true, 0], ["Caio", true, 0],
  ]);
  assert.equal(list[1].last?.body, "oi");
  assert.equal(list[2].last, undefined);
  assert.equal(totalUnread(chats), 2);
  assert.equal(totalUnread(undefined), 0);
});

test("the board takes the conversations, and an odd entry makes it unreadable", () => {
  assert.equal(isBoardChat(chat("s1", 1, "2026-12-02T17:00:00Z")), true);
  assert.equal(isBoardChat({ ...chat("s1", 1, "2026-12-02T17:00:00Z"), unread: -1 }), false);
  const board = {
    serverNow: "2026-12-02T17:00:00Z", restaurant: { defaultPromiseMinutes: 45, issueTimeoutMinutes: 10 }, couriers: [], routes: [], orders: [], issues: [],
  };
  assert.notEqual(parseBoard({ ...board, chats: [chat("s1", 1, "2026-12-02T17:00:00Z")] }), null);
  assert.equal(parseBoard({ ...board, chats: [{ shiftId: "s1" }] }), null);
});

test("times are São Paulo's", () => {
  assert.equal(chatTime("2026-12-02T17:05:00Z"), "14:05");
});
