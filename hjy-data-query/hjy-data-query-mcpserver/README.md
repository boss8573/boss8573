# 慧经营数据查询 MCP 服务（独立部署）

## 功能

标准 stdio 传输，提供两个工具：

| 工具 | 说明 |
|------|------|
| `list_apis` | 列出全部 40 个慧经营接口（method、字段、required/serialize） |
| `query_hjy_data` | 调用指定接口查询数据；参数 `api_name`、`params`（字段名->字符串值）、可选 `sid`；返回服务方原始 JSON |

## 安装与运行

```powershell
cd hjy-data-query-mcpserver
pip install -r requirements.txt
python server.py
```

默认通过 stdio 传输供 MCP 客户端拉起，不监听网络端口。目录结构：

```
hjy-data-query-mcpserver/
├── server.py          # MCP 服务入口
├── hjy_engine.py      # 查询引擎（逻辑与技能 main.py 一致，独立副本）
├── api_configs.json   # 40 个接口配置
├── credentials.json   # 凭证配置（测试用）
├── requirements.txt
├── references/
│   └── api_fields.md   # 40 个接口的完整字段文档
└── test_client.py     # 冒烟测试客户端
```

## 冒烟测试

```powershell
python test_client.py --offline   # 仅测试 list_apis
python test_client.py             # 追加一次真实查询 delivery_summary
```

## 客户端配置示例

Claude Code：

```bash
claude mcp add hjy-data-query -- python Path/hjy-data-query-mcpserver/server.py
```

VS Code（.vscode/mcp.json）：

```json
{
  "servers": {
    "hjy-data-query": {
      "type": "stdio",
      "command": "python",
      "args": ["Path/hjy-data-query-mcpserver/server.py"]
    }
  }
}
```

## 接口清单（40 个）

> 完整字段定义见 [references/api_fields.md](references/api_fields.md)；机器可读定义见 `api_configs.json`。新增接口：在 `api_configs.json` 中添加配置即可，无需改代码。

## 注意事项

- `credentials.json` 为请求用凭据，明文存放，禁止泄露。
- 业务失败时服务方通常以 HTTP 200 + `error_response` 返回，工具原样返回，调用方需自行判断。
- 接口默认分页（响应含 `nextRequestId`），该参数已按文档加入 `api_configs.json`；传入上一页的 `nextRequestId` 即可获取下一页。
- `params` 中的值按字符串处理；配置外的未知参数会被忽略，缺少必填字段时工具返回错误（`is_error=true`）。
- 真实冒烟测试（不带 `--offline`）需要网络与测试凭据。
