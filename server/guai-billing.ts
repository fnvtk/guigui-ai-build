import { createHash } from "node:crypto";
import type { GuaiBillingBalance, GuaiBillingCatalog, GuaiBillingMembership, GuaiBillingPlan, GuaiCheckoutOrder, GuaiCheckoutStatus } from "../shared/guai-billing.ts";

export interface GuaiBillingConfig {
  provider?: "generic" | "karuo-ai" | "jeepay";
  sessionCookie?: string;
  apiUrl?: string;
  apiToken?: string;
  statusPath?: string;
  balancePath?: string;
  localModulePath?: string;
  localModuleError?: string;
  localModuleConnected?: boolean;
  referenceSource?: { file: string; url: string; checkedAt: string; scope: string };
  baseUrl?: string;
  appToken?: string;
  merchantNo?: string;
  appId?: string;
  appSecret?: string;
  wayCode?: string;
  currency?: string;
  notifyUrl?: string;
  returnUrl?: string;
  jeepayPaymentChannelsLiveVerified?: boolean;
  returnTargetId?: string;
  catalogPath?: string;
  orderPathTemplate?: string;
  plans?: GuaiBillingPlan[];
}

export interface GuaiBillingOrderRecord {
  customerId: string;
  idempotencyKey: string;
  requestHash: string;
  orderId: string;
  skuId: string;
  status: GuaiCheckoutStatus;
  checkoutUrl?: string;
}

/** The host must back this interface with an atomic, durable store before production use. */
export interface GuaiBillingOrderStore {
  get(customerId: string, orderId: string): Promise<GuaiBillingOrderRecord | null>;
  getByIdempotencyKey(customerId: string, key: string): Promise<GuaiBillingOrderRecord | null>;
  createIfAbsent(record: GuaiBillingOrderRecord): Promise<"created" | "exists">;
  update(record: GuaiBillingOrderRecord): Promise<void>;
  grantCredits?(order: GuaiBillingOrderRecord, credits: number): Promise<void>;
  credits?(customerId: string): Promise<number>;
  membership?(customerId: string, plans: GuaiBillingPlan[]): Promise<GuaiBillingMembership>;
}

export interface GuaiBillingDeps {
  config(): GuaiBillingConfig;
  orders: GuaiBillingOrderStore;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function guaiBillingApiUrl(config: GuaiBillingConfig): string | undefined { return config.apiUrl ?? config.baseUrl ?? (config.provider === "karuo-ai" ? "https://kr-ai.quwanzhi.com" : undefined); }
export function guaiBillingApiToken(config: GuaiBillingConfig): string | undefined {
  return config.provider === "karuo-ai" ? config.sessionCookie : config.provider === "jeepay" ? undefined : config.apiToken ?? config.appToken;
}
export function guaiBillingStatusPath(config: GuaiBillingConfig): string | undefined { return config.statusPath ?? config.orderPathTemplate; }

export class GuaiBillingError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const KEY_RE = /^[\x21-\x7e]{16,160}$/;
const SKU_RE = /^[\w.-]{1,120}$/;
const ORDER_RE = /^[\w.-]{1,200}$/;
const STATUSES = new Set<GuaiCheckoutStatus>(["created", "pending", "paid", "failed", "expired", "unknown"]);

function allowedBaseUrl(raw: string | undefined): URL | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.protocol === "https:") return url;
    if (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return url;
  } catch { return null; }
  return null;
}

export function isGuaiBillingUrlAllowed(raw: string): boolean { return allowedBaseUrl(raw) !== null; }
export function isGuaiBillingPathAllowed(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  try { return new URL(path, "https://billing.invalid").origin === "https://billing.invalid"; } catch { return false; }
}

function endpoint(base: URL, path: string): URL {
  if (!path.startsWith("/") || path.startsWith("//")) throw new GuaiBillingError(503, "支付服务接口路径配置无效");
  const url = new URL(path, base);
  if (url.origin !== base.origin) throw new GuaiBillingError(503, "支付服务接口路径配置无效");
  return url;
}

function recordPayload(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function jeepaySign(fields: Record<string, unknown>, appSecret: string): string {
  const content = Object.entries(fields)
    .filter(([key, value]) => key.toLowerCase() !== "sign" && value !== undefined && value !== null && String(value) !== "")
    .sort(([left], [right]) => left.toLowerCase().localeCompare(right.toLowerCase()) || left.localeCompare(right))
    .map(([key, value]) => `${key}=${String(value)}`)
    .join("&");
  return createHash("md5").update(`${content}&key=${appSecret}`, "utf8").digest("hex").toUpperCase();
}

function jeepayCodeOk(value: unknown): boolean { return value === 0 || value === "0"; }

function jeepayStatus(state: unknown): GuaiCheckoutStatus {
  if (state === 0 || state === "0") return "created";
  if (state === 1 || state === "1") return "pending";
  if (state === 2 || state === "2") return "paid";
  if (state === 3 || state === "3" || state === 4 || state === "4") return "failed";
  if (state === 5 || state === "5" || state === 6 || state === "6") return "expired";
  return "unknown";
}

function jeepayPayDataUrl(value: unknown): string | undefined {
  const raw = typeof value === "string" ? value : null;
  if (!raw) return undefined;
  const candidates = [raw];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const data = parsed as Record<string, unknown>;
      for (const key of ["url", "payUrl", "qrCode", "qrCodeUrl"]) if (typeof data[key] === "string") candidates.push(data[key]);
    }
  } catch { /* payData is often a direct URL rather than JSON */ }
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate);
      if (url.protocol === "https:" && !url.username && !url.password) return url.toString();
      if (url.protocol === "weixin:" && url.hostname === "wxpay" && url.pathname === "/bizpayurl" && !url.username && !url.password && !url.port && !url.hash && [...url.searchParams.keys()].length === 1 && url.searchParams.has("pr") && url.searchParams.get("pr")?.trim()) return url.toString();
    } catch { /* invalid payData is returned without a checkout URL */ }
  }
  return undefined;
}

function jeepayOrder(value: unknown): { orderId: string; status: GuaiCheckoutStatus; checkoutUrl?: string } | null {
  const root = recordPayload(value);
  const data = recordPayload(root?.data);
  if (!root || !jeepayCodeOk(root.code) || !data) return null;
  const orderId = typeof data.payOrderId === "string" && ORDER_RE.test(data.payOrderId) ? data.payOrderId : typeof data.mchOrderNo === "string" && ORDER_RE.test(data.mchOrderNo) ? data.mchOrderNo : null;
  if (!orderId) return null;
  const checkoutUrl = jeepayPayDataUrl(data.payData);
  return { orderId, status: jeepayStatus(data.orderState), ...(checkoutUrl ? { checkoutUrl } : {}) };
}

function jeepayOrderStatus(value: unknown, orderId: string): { status: GuaiCheckoutStatus } | null {
  const root = recordPayload(value);
  const data = recordPayload(root?.data);
  if (!root || !jeepayCodeOk(root.code) || !data) return null;
  const returnedId = data.payOrderId ?? data.mchOrderNo;
  if (typeof returnedId !== "string" || returnedId !== orderId || typeof data.state !== "number" && typeof data.state !== "string") return null;
  return { status: jeepayStatus(data.state) };
}

function validPlan(value: unknown): value is GuaiBillingPlan {
  const plan = recordPayload(value);
  return !!plan && typeof plan.skuId === "string" && SKU_RE.test(plan.skuId) && typeof plan.name === "string" &&
    (plan.description === undefined || typeof plan.description === "string") &&
    (plan.displayPrice === undefined || typeof plan.displayPrice === "string") &&
    (plan.availability === undefined || plan.availability === "available" || plan.availability === "reference_only") &&
    (plan.checkoutEnabled === undefined || typeof plan.checkoutEnabled === "boolean");
}

function parseCatalog(value: unknown): { plans: GuaiBillingPlan[]; paymentChannelsLiveVerified: boolean } | null {
  const root = recordPayload(value);
  const data = recordPayload(root?.data) ?? root;
  const plans = data?.plans ?? data?.items ?? data?.catalog;
  if (!Array.isArray(plans) || !plans.every(validPlan)) return null;
  return {
    plans: plans.map((plan) => ({ ...plan,
      availability: data?.paymentChannelsLiveVerified === true && plan.referenceOnly !== true ? "available" : "reference_only",
      checkoutEnabled: data?.paymentChannelsLiveVerified === true && plan.referenceOnly !== true && plan.checkoutEnabled !== false,
    })),
    paymentChannelsLiveVerified: data?.paymentChannelsLiveVerified === true,
  };
}

function karuoOrder(value: unknown): { orderId: string; status: GuaiCheckoutStatus; checkoutUrl?: string } | null {
  const root = recordPayload(value); const payment = recordPayload(root?.payment);
  const orderId = root?.orderSn;
  if (root?.ok !== true || typeof orderId !== "string" || !ORDER_RE.test(orderId)) return null;
  const checkoutUrl = payment?.url ?? payment?.approveUrl ?? payment?.invoiceUrl;
  return { orderId, status: "created", ...(typeof checkoutUrl === "string" ? { checkoutUrl } : {}) };
}

function karuoOrderStatus(value: unknown, orderId: string): { status: GuaiCheckoutStatus } | null {
  const root = recordPayload(value); const orders = root?.orders;
  if (root?.ok !== true || !Array.isArray(orders)) return null;
  const item = orders.map(recordPayload).find((row) => row?.orderSn === orderId);
  if (!item || typeof item.status !== "string") return null;
  const status = item.status === "paid" ? "paid" : item.status === "failed" ? "failed" : item.status === "expired" ? "expired" : "pending";
  return { status };
}

function parseKaruoMembership(value: unknown): GuaiBillingMembership | null {
  const root = recordPayload(value); const subscription = recordPayload(root?.subscription);
  if (root?.ok !== true || !subscription || typeof subscription.planId !== "string" || typeof subscription.status !== "string") return null;
  return {
    active: subscription.status === "active" && subscription.planId !== "free",
    activeUntil: typeof subscription.renewAt === "string" ? subscription.renewAt : null,
    memberships: [],
  };
}

function parseKaruoCatalog(value: unknown): { plans: GuaiBillingPlan[]; paymentChannelsLiveVerified: boolean } | null {
  const root = recordPayload(value); const plans = root?.plans;
  const channels = recordPayload(root?.channelStatus);
  if (root?.ok !== true || !Array.isArray(plans) || !plans.every((plan) => {
    const item = recordPayload(plan); return !!item && typeof item.id === "string" && typeof item.name === "string";
  })) return null;
  const live = channels?.alipay === true;
  const paidPlans = plans.filter((plan) => {
    const item = plan as Record<string, unknown>;
    return typeof item.basePrice === "number" && item.basePrice > 0;
  });
  return { paymentChannelsLiveVerified: live, plans: paidPlans.map((plan) => { const item = plan as Record<string, unknown>; return {
    skuId: item.id as string, name: item.name as string, description: typeof item.description === "string" ? item.description : undefined,
    displayPrice: typeof item.basePrice === "number" ? `¥${item.basePrice}/月` : undefined,
    availability: live ? "available" : "reference_only", checkoutEnabled: live, referenceOnly: !live,
  }; }) };
}

function responseOrder(value: unknown): { orderId: string; status: GuaiCheckoutStatus; checkoutUrl?: string } | null {
  const root = recordPayload(value);
  const data = recordPayload(root?.data) ?? root;
  const orderId = data?.orderId ?? data?.id;
  const status = data?.status;
  const checkoutUrl = data?.checkoutUrl;
  if (root?.ok === false || typeof orderId !== "string" || !ORDER_RE.test(orderId) || typeof status !== "string" || !STATUSES.has(status as GuaiCheckoutStatus)) return null;
  if (checkoutUrl !== undefined) {
    if (typeof checkoutUrl !== "string") return null;
    let url: URL;
    try { url = new URL(checkoutUrl); } catch { return null; }
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) return null;
    return { orderId, status: status as GuaiCheckoutStatus, checkoutUrl: url.toString() };
  }
  return { orderId, status: status as GuaiCheckoutStatus };
}

export function createGuaiBilling(deps: GuaiBillingDeps) {
  const doFetch = deps.fetch ?? fetch;
  const readiness = (config: GuaiBillingConfig) => {
    const base = allowedBaseUrl(guaiBillingApiUrl(config));
    const token = typeof guaiBillingApiToken(config) === "string" && guaiBillingApiToken(config)!.trim().length > 0;
    const jeepayReady = config.provider === "jeepay" && !!base && !!config.merchantNo && !!config.appId && !!config.appSecret && !!config.wayCode;
    const checkoutReady = config.provider === "karuo-ai"
      ? !!base && token
      : config.provider === "jeepay"
        ? jeepayReady
        : !!base && token && typeof config.returnTargetId === "string" && config.returnTargetId.length > 0;
    return { base, checkoutReady, configured: !!base || token || !!config.returnTargetId || jeepayReady };
  };
  const request = async (url: URL, token: string, init: RequestInit = {}, configForRequest?: GuaiBillingConfig): Promise<unknown> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 8_000);
    try {
      const authHeaders = configForRequest?.provider === "karuo-ai" ? (token ? { cookie: token } : {}) : configForRequest?.provider === "jeepay" ? {} : token ? { authorization: `Bearer ${token}` } : {};
      const response = await doFetch(url, { ...init, headers: { ...authHeaders, accept: "application/json", ...init.headers }, redirect: "error", signal: controller.signal });
      const text = await response.text();
      let body: unknown = null;
      try { body = text ? JSON.parse(text) : null; } catch { throw new GuaiBillingError(502, "支付服务返回了无法识别的数据"); }
      if (!response.ok) {
        const root = recordPayload(body);
        const code = typeof root?.errorCode === "string" ? root.errorCode : "";
        throw new GuaiBillingError(response.status >= 400 && response.status <= 599 ? response.status : 502, code ? `支付服务拒绝请求（${code}）` : "支付服务暂不可用");
      }
      return body;
    } catch (error) {
      if (error instanceof GuaiBillingError) throw error;
      throw new GuaiBillingError(503, error instanceof Error && error.name === "AbortError" ? "支付服务请求超时" : "支付服务暂不可用");
    } finally { clearTimeout(timer); }
  };
  const providerCatalog = async (config: GuaiBillingConfig, base: URL, token: string): Promise<{ plans: GuaiBillingPlan[]; paymentChannelsLiveVerified: boolean } | null> => {
    if (config.provider === "jeepay") {
      const live = config.jeepayPaymentChannelsLiveVerified === true;
      const plans = (config.plans ?? []).filter(validPlan).map((plan) => {
        const purchasable = live && typeof plan.amountMinor === "number" && Number.isInteger(plan.amountMinor) && plan.amountMinor > 0 && plan.referenceOnly !== true && plan.checkoutEnabled !== false;
        return { ...plan, availability: purchasable ? "available" as const : "reference_only" as const, checkoutEnabled: purchasable };
      });
      return plans.length ? { plans, paymentChannelsLiveVerified: live } : null;
    }
    if (!config.catalogPath && config.provider !== "karuo-ai") return null;
    const catalogPath = config.provider === "karuo-ai" ? "/api/billing/plans" : config.catalogPath;
    if (!catalogPath) return null;
    const body = await request(endpoint(base, catalogPath), token, {}, config);
    const catalog = config.provider === "karuo-ai" ? parseKaruoCatalog(body) : parseCatalog(body);
    if (!catalog) throw new GuaiBillingError(502, "支付服务套餐目录格式无效");
    return catalog;
  };

  return {
    async catalog(): Promise<GuaiBillingCatalog> {
      const config = deps.config();
      const state = readiness(config);
      const token = guaiBillingApiToken(config);
      const message = !state.base ? "乖乖AI支付接口未配置" : config.provider === "karuo-ai" && !token ? "乖乖AI支付接口未授权；当前仅展示套餐，暂不能购买" : config.provider === "jeepay" && (!config.merchantNo || !config.appId || !config.appSecret || !config.wayCode) ? "乖乖AI支付商户配置未完成；当前仅展示套餐" : config.provider !== "karuo-ai" && config.provider !== "jeepay" && !token ? "乖乖AI支付接口未授权" : config.provider !== "karuo-ai" && config.provider !== "jeepay" && !config.returnTargetId ? "乖乖AI支付返回地址未配置" : undefined;
      if (state.base && (token || config.provider === "karuo-ai" || config.provider === "jeepay") && (config.catalogPath || config.provider === "karuo-ai" || config.provider === "jeepay")) {
        const catalog = await providerCatalog(config, state.base, token ?? "");
        if (!catalog) throw new GuaiBillingError(502, "支付服务套餐目录格式无效");
        const referenceOnly = !catalog.paymentChannelsLiveVerified || catalog.plans.some((plan) => plan.referenceOnly === true);
        return { configured: state.configured, catalogConnected: true, catalogStatus: referenceOnly ? "reference_only" : "connected", paymentChannelsLiveVerified: catalog.paymentChannelsLiveVerified, checkoutReady: state.checkoutReady && catalog.paymentChannelsLiveVerified && !referenceOnly, ...(referenceOnly && config.referenceSource ? { referenceSource: config.referenceSource } : {}), ...(message ? { message } : {}), plans: catalog.plans };
      }
      return {
        configured: state.configured,
        catalogConnected: false,
        catalogStatus: (config.plans ?? []).some((plan) => plan.availability === "reference_only") ? "reference_only" : "not_configured",
        paymentChannelsLiveVerified: false,
        checkoutReady: false,
        message: message ?? (config.catalogPath || config.provider === "karuo-ai" ? "支付目录暂不可用" : "套餐目录未接入；尚无受信套餐目录接口配置"),
        plans: (config.plans ?? []).filter(validPlan),
      };
    },
    async checkout(customerId: string | null, skuId: unknown, idempotencyKey: unknown): Promise<GuaiCheckoutOrder> {
      if (!customerId) throw new GuaiBillingError(401, "当前账号缺少可信客户身份");
      if (typeof skuId !== "string" || !SKU_RE.test(skuId)) throw new GuaiBillingError(400, "套餐编号无效");
      if (typeof idempotencyKey !== "string" || !KEY_RE.test(idempotencyKey)) throw new GuaiBillingError(400, "幂等键需为16至160个可见ASCII字符");
      const config = deps.config();
      const state = readiness(config);
      const token = guaiBillingApiToken(config);
      if (!state.checkoutReady || !state.base || (config.provider !== "jeepay" && !token)) throw new GuaiBillingError(503, "支付服务未配置完整");
      const requestHash = `${customerId}\n${skuId}`;
      const existing = await deps.orders.getByIdempotencyKey(customerId, idempotencyKey);
      if (existing) {
        if (existing.requestHash !== requestHash) throw new GuaiBillingError(409, "幂等键已用于其他套餐");
        if (!existing.orderId.startsWith("pending-")) return { orderId: existing.orderId, skuId: existing.skuId, status: existing.status, ...(existing.checkoutUrl ? { checkoutUrl: existing.checkoutUrl } : {}) };
      }
      const catalog = await providerCatalog(config, state.base, token ?? "");
      if (!catalog) throw new GuaiBillingError(503, "本地收费模块目录未接入，暂不能创建订单");
      if (!catalog.paymentChannelsLiveVerified) {
        throw new GuaiBillingError(503, config.provider === "karuo-ai" ? "卡若AI支付宝渠道尚未验证，暂不能创建订单" : "本地支付渠道尚未验证，暂不能创建订单");
      }
      const plan = catalog.plans.find((item) => item.skuId === skuId && item.availability === "available" && item.checkoutEnabled !== false);
      if (!plan) throw new GuaiBillingError(409, "套餐不在支付服务的可购买目录中");
      let reservation = existing;
      if (!reservation) {
        const provisional: GuaiBillingOrderRecord = { customerId, idempotencyKey, requestHash, orderId: `pending-${crypto.randomUUID()}`, skuId, status: "pending" };
        if (await deps.orders.createIfAbsent(provisional) === "created") {
          reservation = provisional;
        } else {
          reservation = await deps.orders.getByIdempotencyKey(customerId, idempotencyKey);
          if (!reservation) throw new GuaiBillingError(503, "订单状态暂不可读，请使用原幂等键重试");
          if (reservation.requestHash !== requestHash) throw new GuaiBillingError(409, "幂等键已用于其他套餐");
          if (!reservation.orderId.startsWith("pending-")) return { orderId: reservation.orderId, skuId: reservation.skuId, status: reservation.status, ...(reservation.checkoutUrl ? { checkoutUrl: reservation.checkoutUrl } : {}) };
        }
      }
      if (!reservation) throw new GuaiBillingError(503, "订单预留状态暂不可读，请使用原幂等键重试");
      if (config.provider === "jeepay" && (!Number.isInteger(plan.amountMinor) || plan.amountMinor! <= 0)) {
        throw new GuaiBillingError(409, "Jeepay 套餐缺少有效的分金额");
      }
      try {
        const jeepayPayload = config.provider === "jeepay" ? {
          mchNo: config.merchantNo!, appId: config.appId!, version: "1.0", signType: "MD5", reqTime: String(Date.now()),
          mchOrderNo: reservation.orderId, wayCode: config.wayCode!, amount: plan.amountMinor!, currency: config.currency ?? "cny",
          subject: plan.name, body: plan.description ?? plan.name, ...(config.notifyUrl ? { notifyUrl: config.notifyUrl } : {}),
          ...(config.returnUrl ? { returnUrl: config.returnUrl } : {}),
        } : null;
        const body = await request(endpoint(state.base, config.provider === "karuo-ai" ? "/api/billing/create-order" : config.provider === "jeepay" ? "/api/pay/unifiedOrder" : "/v1/checkout-sessions"), token ?? "", {
          method: "POST",
          headers: { "content-type": "application/json", ...(config.provider === "generic" ? { "Idempotency-Key": idempotencyKey } : {}) },
          body: JSON.stringify(config.provider === "karuo-ai"
            ? { kind: "subscription", planId: skuId, cycle: "once", provider: "alipay" }
            : config.provider === "jeepay"
              ? { ...jeepayPayload, sign: jeepaySign(jeepayPayload!, config.appSecret!) }
              : { customerId, skuId, returnTargetId: config.returnTargetId }),
        }, config);
        const result = config.provider === "karuo-ai" ? karuoOrder(body) : config.provider === "jeepay" ? jeepayOrder(body) : responseOrder(body);
        if (!result && config.provider === "jeepay") {
          const root = recordPayload(body);
          const message = typeof root?.msg === "string" && root.msg.trim() ? root.msg : "Jeepay 未返回有效订单";
          throw new GuaiBillingError(502, message);
        }
        if (!result) throw new GuaiBillingError(502, "支付服务未返回有效订单");
        const record = { ...reservation, orderId: result.orderId, status: result.status, ...(result.checkoutUrl ? { checkoutUrl: result.checkoutUrl } : {}) };
        await deps.orders.update(record);
        return { orderId: record.orderId, skuId, status: record.status, ...(record.checkoutUrl ? { checkoutUrl: record.checkoutUrl } : {}) };
      } catch (error) {
        if (error instanceof GuaiBillingError && error.status < 500) await deps.orders.update({ ...reservation, status: "failed" });
        throw error;
      }
    },
    async order(customerId: string | null, orderId: string): Promise<GuaiCheckoutOrder> {
      if (!customerId) throw new GuaiBillingError(401, "当前账号缺少可信客户身份");
      if (!ORDER_RE.test(orderId)) throw new GuaiBillingError(400, "订单编号无效");
      const config = deps.config();
      const state = readiness(config);
      const token = guaiBillingApiToken(config);
      const orderReady = config.provider === "jeepay" ? state.checkoutReady : !!state.base && !!token;
      if (!orderReady || !state.base) throw new GuaiBillingError(503, "支付服务未配置完整");
      const order = await deps.orders.get(customerId, orderId);
      if (!order) throw new GuaiBillingError(404, "订单不存在");
      if (config.provider === "karuo-ai") {
        const body = await request(endpoint(state.base, "/api/billing/orders"), token ?? "", {}, config);
        const result = karuoOrderStatus(body, orderId);
        if (!result) throw new GuaiBillingError(502, "支付服务未返回有效订单状态");
        const updated = { ...order, status: result.status };
        await deps.orders.update(updated);
        return { orderId, skuId: order.skuId, status: result.status };
      }
      if (config.provider === "jeepay") {
        const payload = { mchNo: config.merchantNo!, appId: config.appId!, version: "1.0", signType: "MD5", reqTime: String(Date.now()), payOrderId: orderId };
        const body = await request(endpoint(state.base, "/api/pay/query"), "", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...payload, sign: jeepaySign(payload, config.appSecret!) }),
        }, config);
        const result = jeepayOrderStatus(body, orderId);
        if (!result) {
          const root = recordPayload(body);
          const message = typeof root?.msg === "string" && root.msg.trim() ? root.msg : "Jeepay 未返回有效订单状态";
          throw new GuaiBillingError(502, message);
        }
        const updated = { ...order, status: result.status };
        await deps.orders.update(updated);
        return { orderId, skuId: order.skuId, status: result.status };
      }
      const path = (guaiBillingStatusPath(config) ?? "/v1/orders/{orderId}").replace("{orderId}", encodeURIComponent(orderId));
      const body = await request(endpoint(state.base, path), token ?? "", {}, config);
      const result = responseOrder(body);
      if (!result || result.orderId !== orderId) throw new GuaiBillingError(502, "支付服务未返回有效订单状态");
      const updated = { ...order, status: result.status, ...(result.checkoutUrl ? { checkoutUrl: result.checkoutUrl } : {}) };
      await deps.orders.update(updated);
      return { orderId, skuId: order.skuId, status: result.status, ...(result.checkoutUrl ? { checkoutUrl: result.checkoutUrl } : {}) };
    },
    async membership(customerId: string | null): Promise<GuaiBillingMembership> {
      if (!customerId) throw new GuaiBillingError(401, "当前账号缺少可信客户身份");
      const config = deps.config();
      if (config.provider === "jeepay" && deps.orders.membership) return deps.orders.membership(customerId, config.plans ?? []);
      const state = readiness(config);
      if (config.provider !== "karuo-ai" || !state.base) throw new GuaiBillingError(503, "卡若AI支付服务未配置");
      const body = await request(endpoint(state.base, "/api/billing/subscription"), guaiBillingApiToken(config) ?? "", {}, config);
      const membership = parseKaruoMembership(body);
      if (!membership) throw new GuaiBillingError(502, "卡若AI会员状态响应格式无效");
      return membership;
    },
    async balance(customerId: string | null): Promise<GuaiBillingBalance> {
      if (!customerId) throw new GuaiBillingError(401, "当前账号缺少可信客户身份");
      const config = deps.config();
      if (config.provider === "jeepay" && deps.orders.credits) return { availableCredits: await deps.orders.credits(customerId), reservedCredits: 0 };
      const state = readiness(config);
      const token = guaiBillingApiToken(config);
      if (!state.base || !token) throw new GuaiBillingError(503, "本地收费模块未连接");
      const path = config.balancePath ?? "/v1/accounts/{customerId}/balance";
      const url = endpoint(state.base, path.replace("{customerId}", encodeURIComponent(customerId)));
      const root = recordPayload(await request(url, token, {}, config));
      const data = recordPayload(root?.data);
      if (root?.ok !== true || typeof data?.availableCredits !== "number" || typeof data.reservedCredits !== "number") throw new GuaiBillingError(502, "本地收费模块余额响应格式无效");
      return { availableCredits: data.availableCredits, reservedCredits: data.reservedCredits };
    },
  };
}
