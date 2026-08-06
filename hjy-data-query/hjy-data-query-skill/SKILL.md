---
name: hjy-data-query-skill
description: 调用淘宝奇门平台慧经营（HJY）接口，查询对账、发货汇总/明细、账单、SKU 分摊等电商数据。当用户提到慧经营、对账、发货汇总、发货明细、奇门接口、淘宝电商数据查询、店铺对账、ERP 对账、账单查询、费用报表、SKU 分摊等需求时使用此技能。
---

# 慧经营数据查询

通过淘宝奇门平台调用慧经营（HJY）接口，支持配置化的多接口调用。接口定义和凭证均通过外部 JSON 文件管理，新增接口只需修改配置，无需改动代码。

## 环境与依赖

- 运行环境：Python 3，依赖 `requests`。在本目录执行 `pip install -r requirements.txt` 安装。
- 使用前必须在 `credentials.json` 中填写实际凭证值；当前文件内为测试用值，禁止用于生产。
- 测试：`python -m unittest discover -s tests -v`（离线，不调用真实接口）。

## 文件结构

```
hjy-data-query-skill/
├── SKILL.md            # 本文件 - 技能说明（触发与使用契约）
├── main.py             # 核心代码 - 通用查询引擎
├── api_configs.json    # 接口配置 - 40 个接口及字段定义
├── credentials.json    # 凭证配置（测试用）
├── requirements.txt    # 依赖声明
├── references/
│   └── api_fields.md   # 40 个接口的完整字段文档
└── tests/
    └── test_main.py    # 离线单元测试
```

## 使用方式

### 通用查询（推荐）

```python
from main import query

result = query(
    api_name="delivery_summary_main_detail",
    params={
        "businessDate": "2026-04-01",
        "summaryNo": "FHSM1005314795492527",
    },
    sid="hjytest41",
)
```

### 查看可用接口

```python
from main import list_apis

for api in list_apis():
    print(api["api_name"], api["method"])
```

命令行：`python main.py` 列出全部接口及字段；`python main.py <api_name> [param_key param_value ...]` 直接查询。

### 便捷函数（向后兼容）

```python
from main import query_delivery_summary_detail

result = query_delivery_summary_detail(
    business_date="2026-04-01",
    summary_no="FHSM1005314795492527",
    sid="hjytest41",
)
```

## 行为契约（AI 调用前必读）

1. **返回原始结果**：`query()` 直接返回服务方原始 JSON，不做包装或字段转换。业务失败时服务方通常以 HTTP 200 + `error_response` 返回，调用方必须自行检查并判定失败；HTTP >= 400 时引擎抛异常。
2. **自动注入公共字段**：`appId`、`sid`、`hjySign` 自动注入，无需手动传入；`sid` 不传时使用 `credentials.json` 中的默认值。
3. **serialize 规则**：配置中 `serialize=true` 的字段在生成 `hjySign` 时序列化为 JSON 数组（如 `["值"]`），实际请求发送原始值；多值字段可传逗号分隔字符串或 list。
4. **分页**：接口默认分页，`nextRequestId` 已按开放平台文档加入**其中 31 个接口**的配置（可选，String，`serialize=false`）。响应返回 `nextRequestId` 时，将其原样放入下一次 `query()` 的 `params` 即可获取下一页，循环直到响应不再返回 `nextRequestId`。注意：另有 9 个接口（`adjust_*`、`sku_*`、`delivery_summary_main_detail`）配置中暂无该字段，传参会被静默忽略；如遇这些接口需翻页，先用 `list_apis()` 确认，再在 `api_configs.json` 补充该字段。
5. **参数校验**：未知接口名或缺少必填字段会抛 `ValueError`；配置外的未知参数名会被忽略，传参前先用 `list_apis()` 确认字段名。

## 接口清单（40 个）

> 完整字段定义见 [references/api_fields.md](references/api_fields.md)；机器可读定义见 `api_configs.json`。新增接口：在 `api_configs.json` 中添加配置即可，无需改代码。

### 一、对账汇总类

| 接口名 | 说明 | 必填字段 |
|--------|------|----------|
| `fhdz_summary` | 发货对账汇总查询 | 无 |
| `delivery_summary` | 发货汇总查询 | businessDate |
| `delivery_summary_main_detail` | 发货汇总主单明细查询 | businessDate |
| `shdz_summary` | 售后对账汇总查询 | 无 |
| `szth_summary` | 收货退货汇总查询 | businessDate |
| `shth_summary` | 售后退货汇总查询 | businessDate |
| `zdsk_summary` | 账单收款汇总查询 | 无 |
| `dztk_summary` | 电子退款汇总查询 | 无 |
| `order_confirm_summary` | 订单确认汇总查询 | startDate, endDate |
| `refund_confirm_summary` | 退款确认汇总查询 | startDate, endDate |
| `sktk_summary` | 收款退款汇总查询 | businessDate |
| `onsale_refund_month_summary` | 售前退款月汇总查询 | businessMonth |
| `aftersale_refund_month_summary` | 售后退款月汇总查询 | businessMonth |
| `return_storage_summary` | 退货入库汇总查询 | businessDate |
| `return_storage_month_summary` | 退货入库月汇总查询 | businessMonth |
| `adjust_month_summary` | 调整月汇总查询 | adjustDate |
| `adjust_period_summary` | 调整期间汇总查询 | 无 |
| `adjust_period_classify_summary` | 调整期间分类汇总 | 无 |

### 二、对账明细类

| 接口名 | 说明 | 必填字段 |
|--------|------|----------|
| `delivery_details` | 发货对账明细查询 | 无 |
| `delivery_detail` | 发货明细查询 | startBusinessTime, endBusinessTime |
| `shtrecondetail` | 售后对账明细查询 | 无 |
| `sztdetail` | 收货退货明细查询 | startBusinessTime, endBusinessTime |
| `shtdetail` | 售后退货明细查询 | startBusinessTime, endBusinessTime |
| `thrk_detail` | 退货入库明细查询 | startBusinessTime, endBusinessTime |
| `order_confirm_detail` | 订单确认明细查询 | startDate, endDate |
| `refund_confirm_detail` | 退款确认明细查询 | startDate, endDate |

### 三、报表类

| 接口名 | 说明 | 必填字段 |
|--------|------|----------|
| `billsatndard` | 账单标准查询 | businesstime |
| `zdfy_daily_summary` | 账单费用日报查询 | businessDate |
| `zdfy_month_summary` | 账单费用月报查询 | billYear, billMonth |
| `zdsk_daily_summary` | 账单收款日报查询 | businessDate |
| `zdsk_month_summary` | 账单收款月报查询 | billYear, billMonth |
| `zdtk_daily_summary` | 账单退款日报查询 | businessDate |
| `zdtk_month_summary` | 账单退款月报查询 | billYear, billMonth |
| `yxzd_daily_summary` | 营销支出日报查询 | businessDate |
| `yxzd_month_summary` | 营销支出月报查询 | billYear, billMonth |
| `adjust_detail` | 调整明细查询 | startApprovalFinishTime, endApprovalFinishTime |

### 四、SKU/费用分摊类

| 接口名 | 说明 | 必填字段 |
|--------|------|----------|
| `sku_day_summary_main` | SKU 日汇总查询 | businessDate |
| `sku_share_month_summary_main` | SKU 分摊月汇总(主)查询 | businessMonth |
| `sku_share_month_summary` | SKU 分摊月汇总查询 | businessMonth |
| `sku_share_day_detail` | SKU 分摊日明细查询 | businessDate |

## 跨 AI 平台适配

- 本技能采用 `SKILL.md` + YAML frontmatter（`name`/`description`）的标准结构，遵循该约定的工具（如 Claude Code、Codex 等）可将本目录整体放入其技能目录后自动识别。
- 其他平台可读取 `SKILL.md` 与 `references/api_fields.md` 作为技能/指令定义，或按平台规则转换导入。

## 维护同步说明

本技能存在三个独立副本，内容不会自动同步：
1. 本目录（工作区源）；
2. `hjy-mcp-server/`（独立 MCP 服务，含 `hjy_engine.py` 与 `api_configs.json` 副本）；
3. 已安装副本 `~/.codex/skills/hjy-data-query-skill`（Codex 实际加载的版本）。

修改 `main.py`、`api_configs.json`、`SKILL.md`、`references/` 或 `tests/` 后，需同步到另外两份，避免各副本行为不一致。

## 安全说明

- `credentials.json` 为请求用凭据，明文存放，禁止泄露。

---
