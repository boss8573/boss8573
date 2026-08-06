"""MCP stdio 冒烟测试客户端。

用法：
  python test_client.py --offline   # 仅测试 list_apis（离线）
  python test_client.py             # 追加一次真实查询 delivery_summary
"""
import argparse
import asyncio
import json
import sys
from pathlib import Path

from mcp.client.session import ClientSession
from mcp.client.stdio import StdioServerParameters, stdio_client

SERVER = Path(__file__).resolve().parent / "server.py"


def result_json(result):
    """把 MCP 工具返回解析为 JSON 对象。

    mcp 2.x 会把列表结果拆成多个 text 内容块，这里逐块解析后合并。
    """
    structured = getattr(result, "structured_content", None)
    if structured is not None:
        return structured
    blocks = []
    for block in getattr(result, "content", None) or []:
        if getattr(block, "type", None) == "text":
            blocks.append(block.text)
    parsed = [json.loads(b) for b in blocks]
    if len(parsed) == 1:
        return parsed[0]
    return parsed


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true", help="仅测试 list_apis，不发起真实查询")
    args = parser.parse_args()

    params = StdioServerParameters(command=sys.executable, args=[str(SERVER)])
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = await session.list_tools()
            print("MCP 工具列表:", [t.name for t in tools.tools])

            res = await session.call_tool("list_apis", {})
            data = result_json(res)
            print("list_apis 返回接口数:", len(data) if isinstance(data, list) else data)

            if args.offline:
                return

            res2 = await session.call_tool(
                "query_hjy_data",
                {"api_name": "delivery_summary", "params": {"businessDate": "2026-04-01"}},
            )
            obj = result_json(res2)
            resp = obj.get("response", obj)
            rows = len(resp.get("data") or []) if isinstance(resp, dict) else "-"
            print(
                "query_hjy_data(delivery_summary):",
                "resultCode =", resp.get("resultCode"),
                "| message =", resp.get("message"),
                "| rows =", rows,
            )


if __name__ == "__main__":
    asyncio.run(main())
