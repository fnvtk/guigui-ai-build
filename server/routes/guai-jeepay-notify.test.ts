import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { jeepaySign, type GuaiBillingConfig, type GuaiBillingOrderRecord } from "../guai-billing.ts";
import { createGuaiJeepayNotifyHandler } from "./guai-jeepay-notify.ts";

const servers: Server[] = [];
afterEach(async () => Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done)))));

const config: GuaiBillingConfig = { merchantNo: "mch", appId: "app", appSecret: "secret", plans: [{ skuId: "pro", amountMinor: 1980, name: "Pro" }] };
function record(status: GuaiBillingOrderRecord["status"] = "pending"): GuaiBillingOrderRecord { return { customerId: "customer-1", idempotencyKey: "key-123456789012", requestHash: "hash", orderId: "order-1", skuId: "pro", status }; }
function signed(payload: Record<string, unknown>): Record<string, unknown> { return { ...payload, sign: jeepaySign(payload, config.appSecret!) }; }

async function serve(options: { fulfill?: (order: GuaiBillingOrderRecord) => Promise<void> } = {}) {
  let stored = record();
  const handler = createGuaiJeepayNotifyHandler({ config: () => config, findOrder: async (id) => id === stored.orderId ? stored : null, updateOrder: async (value) => { stored = value; }, plans: () => config.plans!, fulfill: options.fulfill ? async (order) => options.fulfill!(order) : undefined });
  const server = createServer(async (req, res) => { const body = async () => { const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk); return JSON.parse(Buffer.concat(chunks).toString("utf8")); }; if (!await handler(req, res, body)) { res.writeHead(404); res.end(); } });
  servers.push(server); await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, getStored: () => stored };
}

describe("Jeepay public notification", () => {
  it("validates signature, order identity, amount and refuses acknowledgement without fulfillment", async () => {
    const { url } = await serve();
    const body = signed({ mchNo: "mch", appId: "app", mchOrderNo: "order-1", paidAmount: 1980, state: 2 });
    expect((await fetch(url, { method: "POST", body: JSON.stringify({ ...body, sign: "BAD" }) })).status).toBe(401);
    expect((await fetch(url, { method: "POST", body: JSON.stringify(signed({ ...body, sign: undefined, paidAmount: 1 })) })).status).toBe(409);
    expect((await fetch(url, { method: "POST", body: JSON.stringify(body) })).status).toBe(503);
  });

  it("fulfills once and acknowledges repeated notifications without repeating the grant", async () => {
    let grants = 0;
    const { url, getStored } = await serve({ fulfill: async () => { grants += 1; } });
    const body = signed({ mchNo: "mch", appId: "app", mchOrderNo: "order-1", paidAmount: 1980, state: 2 });
    expect((await fetch(url, { method: "POST", body: JSON.stringify(body) })).status).toBe(200);
    expect((await fetch(url, { method: "POST", body: JSON.stringify(body) })).status).toBe(200);
    expect(grants).toBe(1); expect(getStored().status).toBe("paid");
  });

  it("passes the configured plan credit grant to fulfillment", async () => {
    let credits = 0;
    const { url } = await serve({ fulfill: async (order) => { credits += config.plans!.find((plan) => plan.skuId === order.skuId)!.amountMinor!; } });
    const body = signed({ mchNo: "mch", appId: "app", mchOrderNo: "order-1", paidAmount: 1980, state: 2 });
    expect((await fetch(url, { method: "POST", body: JSON.stringify(body) })).status).toBe(200);
    expect(credits).toBe(1980);
  });
});
