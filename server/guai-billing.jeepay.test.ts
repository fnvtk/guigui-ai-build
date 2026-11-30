import { describe, expect, it } from "vitest";

import { createGuaiBilling, jeepaySign, type GuaiBillingConfig, type GuaiBillingOrderRecord, type GuaiBillingOrderStore } from "./guai-billing.ts";

function store(): GuaiBillingOrderStore {
  const records = new Map<string, GuaiBillingOrderRecord>();
  return {
    async get(customerId, orderId) { return [...records.values()].find((record) => record.customerId === customerId && record.orderId === orderId) ?? null; },
    async getByIdempotencyKey(customerId, idempotencyKey) { return records.get(`${customerId}:${idempotencyKey}`) ?? null; },
    async createIfAbsent(record) {
      const key = `${record.customerId}:${record.idempotencyKey}`;
      if (records.has(key)) return "exists";
      records.set(key, record);
      return "created";
    },
    async update(record) { records.set(`${record.customerId}:${record.idempotencyKey}`, record); },
  };
}

const config: GuaiBillingConfig = {
  provider: "jeepay",
  apiUrl: "http://127.0.0.1:4523",
  merchantNo: "mch-test",
  appId: "app-test",
  appSecret: "secret-test",
  wayCode: "ALI_QR",
  jeepayPaymentChannelsLiveVerified: true,
  plans: [{ skuId: "pro-monthly", name: "专业版", amountMinor: 19800, availability: "available", checkoutEnabled: true }],
};

describe("Jeepay billing adapter", () => {
  it("signs and maps unified order and query responses", async () => {
    const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
    const billing = createGuaiBilling({
      config: () => config,
      orders: store(),
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        calls.push({ path: url.pathname, body });
        expect(body.sign).toBe(jeepaySign(body, config.appSecret!));
        if (url.pathname.endsWith("unifiedOrder")) {
          expect(body.amount).toBe(19800);
          return new Response(JSON.stringify({ code: 0, msg: "success", data: { payOrderId: "pay-1", mchOrderNo: body.mchOrderNo, orderState: 1, payDataType: "QR_CODE", payData: "https://pay.example.test/qr/1" } }), { status: 200 });
        }
        return new Response(JSON.stringify({ code: 0, msg: "success", data: { payOrderId: "pay-1", state: 2 } }), { status: 200 });
      },
    });

    const created = await billing.checkout("customer-1", "pro-monthly", "idempotency-key-1");
    expect(created).toMatchObject({ orderId: "pay-1", skuId: "pro-monthly", status: "pending", checkoutUrl: "https://pay.example.test/qr/1" });
    const paid = await billing.order("customer-1", "pay-1");
    expect(paid).toEqual({ orderId: "pay-1", skuId: "pro-monthly", status: "paid" });
    expect(calls.map((call) => call.path)).toEqual(["/api/pay/unifiedOrder", "/api/pay/query"]);
  });

  it("keeps checkout disabled until the channel is explicitly verified", async () => {
    const billing = createGuaiBilling({ config: () => ({ ...config, jeepayPaymentChannelsLiveVerified: false }), orders: store(), fetch: globalThis.fetch });
    const catalog = await billing.catalog();
    expect(catalog).toMatchObject({ catalogConnected: true, catalogStatus: "reference_only", paymentChannelsLiveVerified: false, checkoutReady: false });
  });

  it("preserves Jeepay native WeChat payData for the purchase attachment", async () => {
    const billing = createGuaiBilling({
      config: () => config,
      orders: store(),
      fetch: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (body.payOrderId) return new Response(JSON.stringify({ code: 0, data: { payOrderId: body.payOrderId, state: 1 } }));
        return new Response(JSON.stringify({ code: 0, data: { payOrderId: "pay-wechat", mchOrderNo: body.mchOrderNo, orderState: 1, payData: "weixin://wxpay/bizpayurl?pr=fixture" } }));
      },
    });
    await expect(billing.checkout("customer-1", "pro-monthly", "idempotency-wechat-123456")).resolves.toMatchObject({ checkoutUrl: "weixin://wxpay/bizpayurl?pr=fixture" });
  });
});
