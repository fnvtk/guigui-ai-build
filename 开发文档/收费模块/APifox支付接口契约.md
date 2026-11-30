# APifox 支付接口契约

来源：Apifox 项目 `9072746`，项目名“支付接口”。本文件只记录接口形状，不保存访问令牌、商户密钥或真实订单号。

## 已核接口

- `POST /api/pay/unifiedOrder`：统一下单。
- `POST /api/pay/query`：查询支付订单。

两条接口均使用 JSON，请求字段包含 `mchNo`、`appId`、`version=1.0`、`signType=MD5`、`reqTime` 和 `sign`。签名规则是删除 `sign` 后将非空字段按 key 不区分大小写排序，拼接 `key=value&`，末尾追加 `key=<APP_SECRET>`，MD5 后转大写。

统一下单的金额 `amount` 使用整数分，返回 `data.payOrderId`、`data.mchOrderNo`、`data.orderState` 和 `data.payData`。查询接口支持 `payOrderId` 或 `mchOrderNo`，返回 `data.state`；`2` 表示支付成功，`1` 表示支付中，`3/4` 表示失败或撤销，`5` 表示退款，`6` 表示关闭。

## 本地映射

`server/guai-billing.ts` 的 Jeepay 适配器已使用上述两个路径、签名和状态映射。生产启用前仍需在受控环境配置 `GUAI_BILLING_PROVIDER=jeepay`、API 地址、商户号、应用 ID、支付方式、回调地址及密钥，并由真实支付渠道回读确认；参考目录或本地额度核心不能被当作已收款。
