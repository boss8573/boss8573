# 接口与字段参考

本文件是 `SKILL.md` 的详细参考文档，供 AI 按需加载；接口清单与字段定义同样可从 `api_configs.json` 或 `list_apis()` 动态获取。

通用可选参数：`nextRequestId`（String，分页游标；开放平台文档定义，已内置到文档定义的 31 个接口配置，`serialize=false`），响应返回时原样传入即可获取下一页；其余接口如需翻页，需先在 `api_configs.json` 补充该字段。

目录：
- [配置文件说明](#配置文件说明)
- [当前可用接口（40 个）](#当前可用接口40-个)
- [各接口详细字段](#各接口详细字段)
- [扩展新接口](#扩展新接口)

## 配置文件说明

### api_configs.json — 接口配置

定义所有可调用的接口。每个接口包含 `method`（奇门方法名）和 `fields`（字段定义）。

**字段属性：**

| 属性 | 类型 | 说明 |
|------|------|------|
| `required` | bool | 是否为必需参数。`true` 时未提供会报错 |
| `serialize` | bool | 生成 hjySign 时是否序列化为 JSON 数组格式（如 `["值"]`）。实际请求始终发送原始值 |

**新增接口示例：**
```json
{
  "delivery_summary_main_detail": {
    "method": "wdt.hjy.recon.delivery.summary.main.detail.query",
    "fields": {
      "appId": {"required": true, "serialize": false},
      "sid": {"required": true, "serialize": false},
      "businessDate": {"required": true, "serialize": false},
      "summaryNo": {"required": true, "serialize": true}
    }
  },
  "new_api_example": {
    "method": "wdt.hjy.another.method",
    "fields": {
      "appId": {"required": true, "serialize": false},
      "orderNo": {"required": true, "serialize": true},
      "optionalField": {"required": false, "serialize": false}
    }
  }
}
```

### credentials.json — 凭证配置

存放 API 密钥，格式如下（需将占位符替换为实际值）：

```json
{
  "taobao_app_key": "淘宝奇门APP_KEY",
  "taobao_app_secret": "淘宝奇门APP_SECRET",
  "taobao_target_app_key": "淘宝奇门TARGET_APP_KEY",
  "hjy_app_id": "慧经营APP_ID",
  "hjy_app_key": "慧经营APP_KEY",
  "sid": "默认租户名称（如 hjytest41；调用 query 时未传 sid 则使用此值）"
}
```

## 当前可用接口（40个）

> 以下所有接口均自动注入 `appId`、`sid`、`hjySign` 公共字段，无需手动传入。
> `serialize=true` 的字段在生成 hjySign 时会序列化为 JSON 数组格式（如 `["值"]`），实际请求发送原始值。

### 一、对账汇总类

| 接口名 | Method | 说明 | 必填字段 |
|--------|--------|------|----------|
| `fhdz_summary` | wdt.hjy.recon.fhdz.summary.query | 发货对账汇总查询 | 无（均可选） |
| `delivery_summary` | wdt.hjy.recon.delivery.summary.query | 发货汇总查询 | businessDate |
| `delivery_summary_main_detail` | wdt.hjy.recon.delivery.summary.main.detail.query | 发货汇总主单明细查询 | businessDate |
| `shdz_summary` | wdt.hjy.recon.shdz.summary.query | 售后对账汇总查询 | 无（均可选） |
| `szth_summary` | wdt.hjy.recon.szth.summary.query | 收货退货汇总查询 | businessDate |
| `shth_summary` | wdt.hjy.recon.shth.summary.query | 售后退货汇总查询 | businessDate |
| `zdsk_summary` | wdt.hjy.recon.zdsk.summary.query | 账单收款汇总查询 | 无（均可选） |
| `dztk_summary` | wdt.hjy.recon.dztk.summary.query | 电子退款汇总查询 | 无（均可选） |
| `order_confirm_summary` | wdt.hjy.recon.order.confirm.summary.query | 订单确认汇总查询 | startDate, endDate |
| `refund_confirm_summary` | wdt.hjy.recon.refund.confirm.summary.query | 退款确认汇总查询 | startDate, endDate |
| `sktk_summary` | wdt.hjy.recon.sktk.summary.query | 收款退款汇总查询 | businessDate |
| `onsale_refund_month_summary` | wdt.hjy.recon.onsale.refund.month.summary.query | 售前退款月汇总查询 | businessMonth |
| `aftersale_refund_month_summary` | wdt.hjy.recon.aftersale.refund.month.summary.query | 售后退款月汇总查询 | businessMonth |
| `return_storage_summary` | wdt.hjy.recon.return.storage.summary.query | 退货入库汇总查询 | businessDate |
| `return_storage_month_summary` | wdt.hjy.recon.return.storage.month.summary.query | 退货入库月汇总查询 | businessMonth |
| `adjust_month_summary` | wdt.hjy.recon.adjust.month.summary.query | 调整月汇总查询 | adjustDate |
| `adjust_period_summary` | wdt.hjy.recon.adjust.period.summary.query | 调整期间汇总查询 | 无（均可选） |
| `adjust_period_classify_summary` | wdt.hjy.recon.adjust.period.classify.summary | 调整期间分类汇总 | 无（均可选） |

### 二、对账明细类

| 接口名 | Method | 说明 | 必填字段 |
|--------|--------|------|----------|
| `delivery_details` | wdt.hjy.recon.delivery.details.query | 发货对账明细查询 | 无（均可选） |
| `delivery_detail` | wdt.hjy.recon.delivery.detail.query | 发货明细查询 | startBusinessTime, endBusinessTime |
| `shtrecondetail` | wdt.hjy.recon.shtrecondetail.query | 售后对账明细查询 | 无（均可选） |
| `sztdetail` | wdt.hjy.recon.sztdetail.query | 收货退货明细查询 | startBusinessTime, endBusinessTime |
| `shtdetail` | wdt.hjy.recon.shtdetail.query | 售后退货明细查询 | startBusinessTime, endBusinessTime |
| `thrk_detail` | wdt.hjy.recon.thrk.detail.query | 退货入库明细查询 | startBusinessTime, endBusinessTime |
| `order_confirm_detail` | wdt.hjy.recon.order.confirm.detail.query | 订单确认明细查询 | startDate, endDate |
| `refund_confirm_detail` | wdt.hjy.recon.refund.confirm.detail.query | 退款确认明细查询 | startDate, endDate |

### 三、报表类

| 接口名 | Method | 说明 | 必填字段 |
|--------|--------|------|----------|
| `billsatndard` | wdt.hjy.bill.billsatndard.query | 账单标准查询 | businesstime |
| `zdfy_daily_summary` | wdt.hjy.report.zdfy.daily.summary.query | 账单费用日报查询 | businessDate |
| `zdfy_month_summary` | wdt.hjy.report.zdfy.month.summary.query | 账单费用月报查询 | billYear, billMonth |
| `zdsk_daily_summary` | wdt.hjy.report.zdsk.daily.summary.query | 账单收款日报查询 | businessDate |
| `zdsk_month_summary` | wdt.hjy.report.zdsk.month.summary.query | 账单收款月报查询 | billYear, billMonth |
| `zdtk_daily_summary` | wdt.hjy.report.zdtk.daily.summary.query | 账单退款日报查询 | businessDate |
| `zdtk_month_summary` | wdt.hjy.report.zdtk.month.summary.query | 账单退款月报查询 | billYear, billMonth |
| `yxzd_daily_summary` | wdt.hjy.report.yxzd.daily.summary.query | 营销支出日报查询 | businessDate |
| `yxzd_month_summary` | wdt.hjy.report.yxzd.month.summary.query | 营销支出月报查询 | billYear, billMonth |
| `adjust_detail` | wdt.hjy.report.adjust.detail.query | 调整明细查询 | startApprovalFinishTime, endApprovalFinishTime |

### 四、SKU/费用分摊类

| 接口名 | Method | 说明 | 必填字段 |
|--------|--------|------|----------|
| `sku_day_summary_main` | wdt.hjy.expense.sku.day.summary.main.query | SKU日汇总查询 | businessDate |
| `sku_share_month_summary_main` | wdt.hjy.expense.sku.share.month.summary.main.query | SKU分摊月汇总(主)查询 | businessMonth |
| `sku_share_month_summary` | wdt.hjy.expense.sku.share.month.summary.query | SKU分摊月汇总查询 | businessMonth |
| `sku_share_day_detail` | wdt.hjy.expense.sku.share.day.detail.query | SKU分摊日明细查询 | businessDate |

## 各接口详细字段

### fhdz_summary — 发货对账汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `periodMark` | 否 | 否 | 期间标记 |
| `startDate` | 否 | 否 | 开始日期 |
| `endDate` | 否 | 否 | 结束日期 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `recoStatus` | 否 | 是 | 对账状态 |
| `salesmanName` | 否 | 否 | 业务员姓名 |

### delivery_details — 发货对账明细查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `periodMark` | 否 | 否 | 期间标记 |
| `startDate` | 否 | 否 | 开始日期 |
| `endDate` | 否 | 否 | 结束日期 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `recoStatus` | 否 | 是 | 对账状态 |
| `platOrderNo` | 否 | 是 | 平台订单号 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `startBusinessTime` | 否 | 否 | 开始业务时间 |
| `endBusinessTime` | 否 | 否 | 结束业务时间 |

### shdz_summary — 售后对账汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `periodMark` | 否 | 否 | 期间标记 |
| `startDate` | 否 | 否 | 开始日期 |
| `endDate` | 否 | 否 | 结束日期 |
| `returnDate` | 否 | 否 | 退货日期 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `refundType` | 否 | 是 | 退款类型 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `recoStatus` | 否 | 是 | 对账状态 |

### shtrecondetail — 售后对账明细查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `periodMark` | 否 | 否 | 期间标记 |
| `startDate` | 否 | 否 | 开始日期 |
| `endDate` | 否 | 否 | 结束日期 |
| `refundType` | 否 | 是 | 退款类型 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `recoStatus` | 否 | 是 | 对账状态 |
| `platOrderNo` | 否 | 是 | 平台订单号 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `sysOrderNo` | 否 | 是 | 系统订单号 |

### szth_summary — 收货退货汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessDate` | 是 | 否 | 业务日期 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `refundType` | 否 | 是 | 退款类型 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `goodsBatchNo` | 否 | 否 | 商品批次号 |

### sztdetail — 收货退货明细查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `startBusinessTime` | 是 | 否 | 开始业务时间 |
| `endBusinessTime` | 是 | 否 | 结束业务时间 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `refundType` | 否 | 是 | 退款类型 |
| `platRefundNo` | 否 | 是 | 平台退款单号 |
| `platOrderNo` | 否 | 是 | 平台订单号 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `goodsBatchNo` | 否 | 否 | 商品批次号 |

### shth_summary — 售后退货汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessDate` | 是 | 否 | 业务日期 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `refundType` | 否 | 是 | 退款类型 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `goodsBatchNo` | 否 | 否 | 商品批次号 |

### shtdetail — 售后退货明细查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `startBusinessTime` | 是 | 否 | 开始业务时间 |
| `endBusinessTime` | 是 | 否 | 结束业务时间 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `refundType` | 否 | 是 | 退款类型 |
| `platRefundNo` | 否 | 是 | 平台退款单号 |
| `platOrderNo` | 否 | 是 | 平台订单号 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `goodsBatchNo` | 否 | 否 | 商品批次号 |

### delivery_summary — 发货汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessDate` | 是 | 否 | 业务日期 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `authorName` | 否 | 否 | 审核人姓名 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `provinceNames` | 否 | 是 | 省份名称 |
| `cityNames` | 否 | 是 | 城市名称 |
| `districtNames` | 否 | 是 | 区县名称 |

### delivery_detail — 发货明细查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `startBusinessTime` | 是 | 否 | 开始业务时间 |
| `endBusinessTime` | 是 | 否 | 结束业务时间 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `omsStockoutNo` | 否 | 是 | OMS出库单号 |
| `provinceNames` | 否 | 是 | 省份名称 |
| `cityNames` | 否 | 是 | 城市名称 |
| `districtNames` | 否 | 是 | 区县名称 |
| `platOrderNo` | 否 | 是 | 平台订单号 |
| `authorName` | 否 | 否 | 审核人姓名 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `omsOrderNo` | 否 | 是 | OMS订单号 |

### return_storage_summary — 退货入库汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessDate` | 是 | 否 | 业务日期 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `refundStage` | 否 | 否 | 退款阶段 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `authorName` | 否 | 否 | 审核人姓名 |
| `goodsBatchNo` | 否 | 否 | 商品批次号 |

### thrk_detail — 退货入库明细查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `startBusinessTime` | 是 | 否 | 开始业务时间 |
| `endBusinessTime` | 是 | 否 | 结束业务时间 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `omsOrderNo` | 否 | 是 | OMS订单号 |
| `omsStockinNo` | 否 | 是 | OMS入库单号 |
| `omsRefundNo` | 否 | 是 | OMS退款单号 |
| `refundStage` | 否 | 否 | 退款阶段 |
| `platOrderNo` | 否 | 是 | 平台订单号 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `authorName` | 否 | 否 | 审核人姓名 |
| `goodsBatchNo` | 否 | 否 | 商品批次号 |
| `provinceNames` | 否 | 是 | 省份名称 |
| `cityNames` | 否 | 是 | 城市名称 |
| `districtNames` | 否 | 是 | 区县名称 |

### zdsk_summary — 账单收款汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `periodMark` | 否 | 否 | 期间标记 |
| `startDate` | 否 | 否 | 开始日期 |
| `endDate` | 否 | 否 | 结束日期 |
| `shopNos` | 否 | 是 | 店铺编号 |

### dztk_summary — 电子退款汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `periodMark` | 否 | 否 | 期间标记 |
| `startDate` | 否 | 否 | 开始日期 |
| `endDate` | 否 | 否 | 结束日期 |
| `refundTypes` | 否 | 是 | 退款类型 |
| `shopNos` | 否 | 是 | 店铺编号 |

### order_confirm_detail — 订单确认明细查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `startDate` | 是 | 否 | 开始日期 |
| `endDate` | 是 | 否 | 结束日期 |
| `shopName` | 否 | 是 | 店铺名称 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `platOrderNo` | 否 | 是 | 平台订单号 |

### order_confirm_summary — 订单确认汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `startDate` | 是 | 否 | 开始日期 |
| `endDate` | 是 | 否 | 结束日期 |
| `shopName` | 否 | 是 | 店铺名称 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |

### refund_confirm_detail — 退款确认明细查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `startDate` | 是 | 否 | 开始日期 |
| `endDate` | 是 | 否 | 结束日期 |
| `refundType` | 否 | 是 | 退款类型 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `shopName` | 否 | 是 | 店铺名称 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `platOrderNo` | 否 | 是 | 平台订单号 |
| `sysOrderNo` | 否 | 是 | 系统订单号 |

### refund_confirm_summary — 退款确认汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `startDate` | 是 | 否 | 开始日期 |
| `endDate` | 是 | 否 | 结束日期 |
| `refundType` | 否 | 是 | 退款类型 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `shopName` | 否 | 是 | 店铺名称 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |

### billsatndard — 账单标准查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businesstime` | 是 | 否 | 业务时间（注意：小写） |
| `shopNo` | 否 | 是 | 店铺编号 |

### zdfy_daily_summary — 账单费用日报查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessDate` | 是 | 否 | 业务日期 |
| `platName` | 否 | 否 | 平台名称 |
| `expenseItemName` | 否 | 是 | 费用项名称 |
| `shopNo` | 否 | 是 | 店铺编号 |

### zdfy_month_summary — 账单费用月报查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `billYear` | 是 | 否 | 账单年份 |
| `billMonth` | 是 | 否 | 账单月份 |
| `platName` | 否 | 否 | 平台名称 |
| `expenseItemName` | 否 | 是 | 费用项名称 |
| `shopNo` | 否 | 是 | 店铺编号 |

### zdsk_daily_summary — 账单收款日报查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessDate` | 是 | 否 | 业务日期 |
| `platName` | 否 | 否 | 平台名称 |
| `expenseItemName` | 否 | 是 | 费用项名称 |
| `shopNo` | 否 | 是 | 店铺编号 |

### zdsk_month_summary — 账单收款月报查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `billYear` | 是 | 否 | 账单年份 |
| `billMonth` | 是 | 否 | 账单月份 |
| `platName` | 否 | 否 | 平台名称 |
| `expenseItemName` | 否 | 是 | 费用项名称 |
| `shopNo` | 否 | 是 | 店铺编号 |

### zdtk_daily_summary — 账单退款日报查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessDate` | 是 | 否 | 业务日期 |
| `platName` | 否 | 否 | 平台名称 |
| `expenseItemName` | 否 | 是 | 费用项名称 |
| `shopNo` | 否 | 是 | 店铺编号 |

### zdtk_month_summary — 账单退款月报查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `billYear` | 是 | 否 | 账单年份 |
| `billMonth` | 是 | 否 | 账单月份 |
| `platName` | 否 | 否 | 平台名称 |
| `expenseItemName` | 否 | 是 | 费用项名称 |
| `shopNo` | 否 | 是 | 店铺编号 |

### yxzd_daily_summary — 营销支出日报查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessDate` | 是 | 否 | 业务日期 |
| `platName` | 否 | 否 | 平台名称 |
| `expenseItemName` | 否 | 是 | 费用项名称 |
| `shopNo` | 否 | 是 | 店铺编号 |

### yxzd_month_summary — 营销支出月报查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `billYear` | 是 | 否 | 账单年份 |
| `billMonth` | 是 | 否 | 账单月份 |
| `platName` | 否 | 否 | 平台名称 |
| `expenseItemName` | 否 | 是 | 费用项名称 |
| `shopNo` | 否 | 是 | 店铺编号 |

### sktk_summary — 收款退款汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessDate` | 是 | 否 | 业务日期 |
| `platName` | 否 | 否 | 平台名称 |
| `businessType` | 否 | 是 | 业务类型 |
| `expenseItemName` | 否 | 是 | 费用项名称 |
| `shopNo` | 否 | 是 | 店铺编号 |

### onsale_refund_month_summary — 售前退款月汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessMonth` | 是 | 否 | 业务月份 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `refundType` | 否 | 是 | 退款类型 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `goodsBatchNo` | 否 | 否 | 商品批次号 |

### aftersale_refund_month_summary — 售后退款月汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessMonth` | 是 | 否 | 业务月份 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `refundType` | 否 | 是 | 退款类型 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `goodsBatchNo` | 否 | 否 | 商品批次号 |

### return_storage_month_summary — 退货入库月汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessMonth` | 是 | 否 | 业务月份 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `specNo` | 否 | 是 | 规格编号 |
| `refundStage` | 否 | 否 | 退款阶段 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `authorName` | 否 | 否 | 审核人姓名 |
| `goodsBatchNo` | 否 | 否 | 商品批次号 |

### adjust_month_summary — 调整月汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `adjustDate` | 是 | 否 | 调整日期 |
| `shopNos` | 否 | 是 | 店铺编号 |
| `adjustType` | 否 | 否 | 调整类型 |
| `adjustCode` | 否 | 否 | 调整编码 |
| `standByTwo` | 否 | 否 | 备用字段 |

### adjust_period_summary — 调整期间汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `periodMark` | 否 | 否 | 期间标记 |
| `startDate` | 否 | 否 | 开始日期 |
| `endDate` | 否 | 否 | 结束日期 |
| `refundTypes` | 否 | 是 | 退款类型 |
| `specNo` | 否 | 是 | 规格编号 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `recoStatus` | 否 | 否 | 对账状态 |
| `adjustType` | 否 | 是 | 调整类型 |

### adjust_period_classify_summary — 调整期间分类汇总

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `periodMark` | 否 | 否 | 期间标记 |
| `startDate` | 否 | 否 | 开始日期 |
| `endDate` | 否 | 否 | 结束日期 |
| `shopNos` | 否 | 是 | 店铺编号 |
| `adjustType` | 否 | 是 | 调整类型 |

### adjust_detail — 调整明细查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `shopNo` | 否 | 是 | 店铺编号 |
| `startApprovalFinishTime` | 是 | 否 | 开始审批完成时间 |
| `endApprovalFinishTime` | 是 | 否 | 结束审批完成时间 |

### delivery_summary_main_detail — 发货汇总主单明细查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessDate` | 是 | 否 | 业务日期 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `warehouseNo` | 否 | 是 | 仓库编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `authorName` | 否 | 否 | 审核人姓名 |
| `salesmanName` | 否 | 否 | 业务员姓名 |
| `provinceNames` | 否 | 是 | 省份名称 |
| `cityNames` | 否 | 是 | 城市名称 |
| `districtNames` | 否 | 是 | 区县名称 |

### sku_day_summary_main — SKU日汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessDate` | 是 | 否 | 业务日期 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `expenseItemName` | 否 | 是 | 费用项名称 |

### sku_share_month_summary_main — SKU分摊月汇总(主)查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessMonth` | 是 | 否 | 业务月份 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `expenseItemName` | 否 | 是 | 费用项名称 |

### sku_share_month_summary — SKU分摊月汇总查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessMonth` | 是 | 否 | 业务月份 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `specNo` | 否 | 是 | 规格编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |
| `expenseItemName` | 否 | 是 | 费用项名称 |

### sku_share_day_detail — SKU分摊日明细查询

| 字段 | 必需 | serialize | 说明 |
|------|------|-----------|------|
| `businessDate` | 是 | 否 | 业务日期 |
| `shopNo` | 否 | 是 | 店铺编号 |
| `summaryNo` | 否 | 是 | 汇总单号 |

## 扩展新接口

只需在 `api_configs.json` 中添加新的接口配置即可，无需修改代码。添加后通过 `query("新接口名", {参数})` 直接调用。

---
