"""慧经营数据查询 MCP 服务（stdio 传输，独立部署）。

本服务为独立实现：查询引擎与配置均为本目录内的本地文件
（hjy_engine.py / api_configs.json / credentials.json），
不依赖 huijingying-data-query 技能目录。引擎逻辑与该技能一致。
提供两个标准 MCP 工具：
  - list_apis: 列出全部可用接口及字段
  - query_hjy_data: 调用指定接口查询数据（返回服务方原始 JSON）

运行：python server.py（默认 stdio 传输，供 MCP 客户端拉起）
"""
from mcp.server.mcpserver import MCPServer

# 独立查询引擎（本目录内，逻辑与 huijingying-data-query 技能一致）
from hjy_engine import list_apis, query

server = MCPServer(
    name="huijingying-data-query",
    title="慧经营数据查询",
    description="淘宝奇门平台慧经营（HJY）电商数据查询",
    instructions=(
        "通过淘宝奇门平台调用慧经营接口，查询对账、发货汇总/明细、账单、SKU 分摊等电商数据。"
        "query_hjy_data 返回服务方原始 JSON，不做包装；业务失败时响应通常含 error_response，调用方需自行判断。"
        "接口清单可通过 list_apis 获取，接口必填字段见 list_apis 返回的 fields.required。"
    ),
    version="1.0.0",
)


@server.tool(
    name="list_apis",
    title="列出可用接口",
    description="列出当前可用的全部慧经营查询接口（40 个），包含 method、字段及 required/serialize 属性。",
)
def list_apis_tool():
    return list_apis()


@server.tool(
    name="query_hjy_data",
    title="查询慧经营数据",
    description=(
        "调用指定慧经营接口查询数据。api_name 为接口名（用 list_apis 查看）；"
        "params 为业务参数字典（字段名 -> 值），缺少必填字段会报错；"
        "sid 可选，缺省使用 credentials.json 中的默认值。返回服务方原始 JSON。"
    ),
)
def query_hjy_data(api_name: str, params: dict[str, str], sid: str | None = None):
    return query(api_name, params, sid=sid)


if __name__ == "__main__":
    server.run(transport="stdio")
