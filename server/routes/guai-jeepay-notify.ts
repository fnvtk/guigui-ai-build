import type { ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import type { GuaiBillingConfig, GuaiBillingOrderRecord } from "../guai-billing.ts";
import { jeepaySign } from "../guai-billing.ts";
import type { GuaiBillingPlan } from "../../shared/guai-billing.ts";

export interface GuaiJeepayNotifyResult {
  fulfilled: boolean;
  duplicate?: boolean;
}

export interface GuaiJeepayNotifyDeps {
  config: () => GuaiBillingConfig;
  findOrder: (orderId: string) => Promise<GuaiBillingOrderRecord | null>;
  updateOrder: (order: GuaiBillingOrderRecord) => Promise<void>;
  plans: () => GuaiBillingPlan[];
  fulfill: ((order: GuaiBillingOrderRecord, payload: Record<string, unknown>) => Promise<void>) | undefined;
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function send(res: ServerResponse, status: number, value: Record<string, unknown>): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
}

function verify(payload: Record<string, unknown>, config: GuaiBillingConfig): boolean {
  if (!config.appSecret || !payload.sign || (config.merchantNo && payload.mchNo !== config.merchantNo) || (config.appId && payload.appId !== config.appId)) return false;
  const expected = jeepaySign(payload, config.appSecret);
  const actual = String(payload.sign).toUpperCase();
  return expected.length === actual.length && timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

function amountMinor(value: unknown): number | null {
  const amount = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

export function createGuaiJeepayNotifyHandler(deps: GuaiJeepayNotifyDeps) {
  const locks = new Map<string, Promise<void>>();
  return async (req: { method?: string }, res: ServerResponse, readBody: () => Promise<unknown>): Promise<boolean> => {
    if (req.method !== "POST") return false;
    let body: unknown;
    try { body = await readBody(); } catch { send(res, 400, { error: "INVALID_JSON" }); return true; }
    const payload = objectValue(body);
    const config = deps.config();
    if (!payload || !verify(payload, config)) { send(res, 401, { error: "SIGNATURE_INVALID" }); return true; }
    const orderId = typeof payload.mchOrderNo === "string" ? payload.mchOrderNo : "";
    const paidAmount = amountMinor(payload.paidAmount ?? payload.amount);
    if (!orderId || paidAmount === null || payload.state !== 2 && payload.state !== "2") { send(res, 400, { error: "ORDER_FIELDS_INVALID" }); return true; }
    const current = await deps.findOrder(orderId);
    if (!current) { send(res, 404, { error: "ORDER_NOT_FOUND" }); return true; }
    const plan = deps.plans().find((item) => item.skuId === current.skuId);
    if (!plan || plan.amountMinor !== paidAmount) { send(res, 409, { error: "AMOUNT_OR_SKU_MISMATCH" }); return true; }
    const previous = locks.get(orderId) ?? Promise.resolve();
    const work = previous.catch(() => undefined).then(async () => {
      const latest = await deps.findOrder(orderId);
      if (!latest) { send(res, 404, { error: "ORDER_NOT_FOUND" }); return; }
      if (latest.status === "paid") { send(res, 200, { code: 0, duplicate: true }); return; }
      if (!deps.fulfill) { send(res, 503, { error: "FULFILLMENT_NOT_CONFIGURED" }); return; }
      const paid = { ...latest, status: "paid" as const };
      await deps.fulfill(paid, payload);
      await deps.updateOrder(paid);
      send(res, 200, { code: 0, fulfilled: true });
    });
    locks.set(orderId, work);
    try { await work; } finally { if (locks.get(orderId) === work) locks.delete(orderId); }
    return true;
  };
}
