import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chatButtonLabel, chatLines, chatRefusal, parseChatSummary, parseTrackingChat, settleOutgoing, type TrackingChat,
} from "../../lib/tracking/chat.ts";

const message = (id: string, from: "COURIER" | "CUSTOMER", readAt: string | null = null) =>
  ({ id, clientId: `c-${id}`, from, body: `msg ${id}`, sentAt: "2026-12-20T22:40:00Z", readAt });
const chat: TrackingChat = {
  deliveryId: "d1", courierName: "João", storeName: "Pizzaria Boa", open: true, unread: 1,
  messages: [message("1", "CUSTOMER", "2026-12-20T22:41:00Z"), message("2", "CUSTOMER"), message("3", "COURIER")],
};

test("resumo do chat no get_tracking: só passa bem formado", () => {
  assert.deepEqual(parseChatSummary({ open: true, unread: 2, courierName: "João" }), { open: true, unread: 2, courierName: "João" });
  assert.deepEqual(parseChatSummary({ open: false, unread: 0, courierName: "" }), { open: false, unread: 0, courierName: "Entregador" });
  for (const bad of [null, "x", [], { open: "sim", unread: 0 }, { open: true, unread: -1 }, { open: true, unread: 1.5 }])
    assert.equal(parseChatSummary(bad), null);
});

test("conversa: validada, com relógio, ✓ e ✓✓ só nas minhas", () => {
  assert.deepEqual(parseTrackingChat(chat), chat);
  assert.equal(parseTrackingChat({ ...chat, messages: [{ ...message("1", "CUSTOMER"), from: "STORE" }] }), null);
  assert.equal(parseTrackingChat({ ...chat, deliveryId: "" }), null);
  const waiting = [{ clientId: "c-2", body: "msg 2", createdAt: 1 }, { clientId: "new", body: "Já estou descendo", createdAt: 2 },
    { clientId: "bad", body: "x", createdAt: 3, failed: "Mensagem vazia ou longa demais." }];
  assert.deepEqual(settleOutgoing(waiting, chat).map(m => m.clientId), ["new", "bad"]);
  const lines = chatLines(chat, waiting);
  assert.deepEqual(lines.map(l => [l.key, l.mine, l.tick]), [
    ["c-1", true, "read"], ["c-2", true, "sent"], ["c-3", false, null], ["new", true, "pending"], ["bad", true, "failed"],
  ]);
});

test("recusas do servidor dizem o motivo; sem resposta, fica o relógio", () => {
  assert.equal(chatRefusal(undefined), null);
  assert.equal(chatRefusal("Failed to fetch"), null);
  assert.equal(chatRefusal("55000"), "A entrega terminou. A mensagem não foi enviada.");
  assert.equal(chatRefusal("54000", "RPM_CHAT_TOO_FAST"), "Muitas mensagens seguidas. Espere um pouco e tente de novo.");
  assert.equal(chatRefusal("54000", "RPM_CHAT_LIMIT"), "Limite de mensagens desta entrega. Fale com a loja se precisar.");
  assert.equal(chatRefusal("P0002"), "Este link expirou. Fale com a loja.");
});

test("botão diz com quem e o que há de novo", () => {
  assert.equal(chatButtonLabel("João", 0), "Conversar com João, o entregador");
  assert.equal(chatButtonLabel("João", 1), "Conversar com João, o entregador, 1 mensagem nova");
  assert.equal(chatButtonLabel("Entregador", 3), "Conversar com o entregador, 3 mensagens novas");
});
