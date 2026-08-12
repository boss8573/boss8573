# Huice SQL Runner (VS Code Extension)

A local VS Code extension for Huice web SQL querying. It keeps the existing email login, tenant switching, connection selection, SQL CodeLens, and bottom-panel result features, adds a DBCode-inspired data-grid workflow, and exposes an MCP server for VS Code Agent.

## Features

- Activity Bar sidebar for email login, connection selection, tenant switching, and query actions.
- Email verification login:
  - Send code: `POST /api/rest/sendEmil`, body `{ "userName": "name@huice.com" }`
  - Login: `POST /api/rest/loginNew`, body `{ "userName": "name@huice.com", "code": "..." }`
- Login API debug area with the actual URL, status, masked request body, and raw backend response.
- SQL editor CodeLens: `Execute` and `Select connection`.
- Selected SQL execution: select one read-only query and press `Ctrl+Enter` (`Cmd+Enter` on macOS), click the editor title-bar play button, or use the editor context menu. With no selection, the same action executes the statement under the cursor.
- Query results in the VS Code bottom panel `Huice SQL / Query Results`, with a DBCode-inspired grid toolbar and right-side detail/AI panel.
- Queries require login and only one read-only `SELECT` or `WITH` statement is allowed.
- Every query is checked locally as one read-only `SELECT` or `WITH` statement and sent without an additional outer `LIMIT`. Any row cap, pagination, or timeout enforced by the Huice backend still applies.

The SQL sent to the backend remains a normal query, for example:

```sql
SELECT * FROM orders WHERE tenant_id = 3234;
```

## Query result table

Results are rendered in the VS Code bottom panel as a real HTML table rather than plain JSON:

- Sticky header and row-number column with horizontal/vertical scrolling.
- Excel-like grid selection: click/drag to select a cell range and copy it as TSV with `Ctrl+C` / `Cmd+C` or `Copy selected`.
- Column sorting and full-row filtering without front-end pagination; all returned rows are displayed in one scrollable grid.
- `NULL`, `undefined`, empty strings, objects, and arrays are displayed distinctly.
- Drag a column border to resize the column; the width remains while sorting, filtering, and paging.
- Copy the complete filtered table as TSV, export the current view to CSV, copy executed SQL, or copy an individual cell.
- Click a cell to open a DBCode-style cell inspector with type, location, and full value.
- Run the previous query again from the result toolbar without returning to the editor.
- Executed SQL and raw backend JSON remain available below the table for debugging.
- Backend responses wrapped in a result-set envelope (`data[0].results`, where the first inner array is the column header and the rest are rows) are parsed into the same table automatically.


### Supported read-only statements

The local SQL guard allows single-statement read-only SQL only: `SELECT`, `WITH ... SELECT`, `DESC`, `DESCRIBE`, and `SHOW CREATE TABLE`. Other `SHOW` forms and all write/DDL statements remain blocked. For simple single-table `SELECT` queries, the extension automatically runs `DESC <table>` after the main query and shows matched column types in the result header.

## Optional AI result analysis

The result panel includes an `AI` side tab for asking questions about the current result set. No AI model is configured by default and the extension never calls any AI service until you add a model and click send.

Add custom OpenAI-compatible Chat Completions models through VS Code settings:

```jsonc
"huiceSql.aiModels": [
  {
    "id": "my-model",
    "label": "My Analysis Model",
    "baseUrl": "https://api.example.com/v1/chat/completions",
    "apiKey": "<your-api-key>",
    "model": "model-name",
    "headers": {}
  }
],
"huiceSql.aiRequestTimeoutMs": 120000
```

For each question, the extension sends only the current result context to the configured model: schema/columns, SQL dialect hint, executed SQL, current grid operations, and up to 200 filtered/sorted visible sample rows. Do not commit workspace settings that contain API keys.

## Data sources, databases, and tenants

- After login, real data sources and databases are loaded from the backend. MySQL source names are never generated locally.
- Data sources: `POST /api/huicha/getDataSource`.
- Databases: `POST /api/huicha/getDatabase`, body `{ "dataSource": "..." }`.
- Tenant name/ID input is resolved with the web application's tenant endpoints, then the extension switches to the tenant's data source and database.
- In the SQL editor, select a tenant name/ID or tenant text, then use the editor context menu command `Huice SQL: Resolve tenant from selection, switch connection, and run current statement` to switch connection and execute the SQL statement containing the selection.
- Before login or when metadata loading fails, the Doris fallback data sources are:

```text
doris_read, doris2_read, doris3_read, doris4_read,
doris5_read, doris6_read, doris7_read, doris8_read
```

The backend-provided MySQL database list is used as-is. The fallback databases are `hjy_dw` / `hjy` for Doris-like sources and `hjy` for MySQL.

## MCP server

After activation, the extension starts a local **Streamable HTTP MCP server** and also keeps the VS Code native MCP definition/legacy stdio fallback. The HTTP server listens on `127.0.0.1` and is the recommended connection method for Trae, Cursor, Windsurf, JetBrains and other MCP clients that support HTTP. The extension must remain running while another tool uses the server.

The MCP server has **no login tool or login API**. Complete email verification login in the Huice SQL sidebar first. Before login, MCP tool calls return `NOT_LOGGED_IN`.

### Exposed tools

1. `huice_resolve_tenant`
   - Input: tenant name, tenant ID, or web-page tenant text.
   - Output: tenant ID, tenant information, data source, and database.
2. `huice_set_connection`
   - Input: data source, database, `runTimeOut`, and `sqlCheck`.
   - Saves the selected connection. Values are checked against backend metadata.
3. `huice_query_sql`
   - Input: a read-only SQL query; connection fields can optionally override the current connection.
   - Output: actual SQL sent, connection, columns, rows, row count, and raw backend response.
   - The same local read-only guard is always applied; the extension does not add an outer `LIMIT` or expose a client-side row-limit parameter.

### Connection buttons

The sidebar provides:

- `Copy HTTP MCP config`: generic `mcpServers` configuration for Trae/Cursor/other HTTP MCP clients.
- `Copy VS Code HTTP mcp.json`: `.vscode/mcp.json` configuration using `type: "http"`.
- `Copy legacy stdio config`: old process-based fallback for clients that do not support HTTP.
- `Show MCP connection guide`: opens the current endpoint, token, all configuration shapes, and troubleshooting notes.

The copied HTTP config looks like this:

```jsonc
// Generic HTTP MCP clients
{
  "mcpServers": {
    "huice-sql-runner": {
      "url": "http://127.0.0.1:<port>/mcp",
      "headers": {
        "Authorization": "Bearer <persistent-token>"
      }
    }
  }
}
```

For VS Code `.vscode/mcp.json`:

```jsonc
{
  "servers": {
    "huice-sql-runner": {
      "type": "http",
      "url": "http://127.0.0.1:<port>/mcp",
      "headers": {
        "Authorization": "Bearer <persistent-token>"
      }
    }
  }
}
```

The endpoint is generated by the extension and the bearer token is persistent. By default the extension generates a random token once and stores it in VS Code SecretStorage, so the copied token remains valid across restarts. To pin your own fixed token, set the `huiceSql.mcpAuthToken` setting:

```jsonc
// Optional fixed token; leave empty or omit to use the stored auto-generated token
"huiceSql.mcpAuthToken": "replace-with-a-long-random-token"
```

Keep the token private and do not commit workspace settings containing it. The server is loopback-only by default and does not call the Huice backend directly from the MCP client; all backend requests continue through the extension host and existing `HuiceApiClient`. Set `huiceSql.mcpHttpPort` to a fixed port if you also want the URL port to stay unchanged across restarts.

### Trae connection

In Trae, import the JSON from `Copy HTTP MCP config` instead of the old `command` configuration. The old configuration attempted to start `D:\Trae CN\Trae CN.exe` as a child process; the space in that executable path caused the error:

```text
'D:\Trae' is not recognized as an internal or external command
```

The new HTTP configuration has no executable command and therefore avoids Windows command-line path parsing. Keep VS Code and the extension running, log in through the sidebar, then import the HTTP configuration into Trae once. The bearer token stays valid across restarts; set a fixed `huiceSql.mcpHttpPort` if you also want the URL port to stay unchanged.

### Authentication behavior

- The HTTP endpoint can complete MCP initialization while the extension is not logged in, so clients can display the server normally.
- Every tool call is gated by the extension login state and returns `NOT_LOGGED_IN` until email login succeeds.
- Logout immediately affects later HTTP/stdio tool calls and notifies VS Code's native MCP provider.

## Install local VSIX

```powershell
code --install-extension .\huice-sql-runner-1.2.0.vsix --force
```

Reload VS Code and open the `Huice SQL` Activity Bar item.

## Development and verification

```powershell
npm run check
npm test
npx --yes @vscode/vsce package
```

## Email troubleshooting

1. Open the `Huice SQL` sidebar.
2. Enter the company email and click `Send verification email`.
3. Inspect the login debug area for URL, status, request body, and raw backend response.
4. If the HTTP request succeeds but no email arrives, continue troubleshooting with the backend response and the company's mail system; the extension never fakes a successful login.

