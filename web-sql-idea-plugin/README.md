# Huice SQL Runner (IntelliJ IDEA Plugin)

JetBrains IntelliJ IDEA plugin version of `web-sql-vscode-extension`. It keeps the same backend integration, read-only SQL guard, result parsing, and MCP server behavior, with a simple tool window UI.

## Features

- Email verification login:
  - Send code: `POST /api/rest/sendEmil`, body `{ "userName": "name@huice.com" }`
  - Login: `POST /api/rest/loginNew`, body `{ "userName": "name@huice.com", "code": "..." }`
- Read-only SQL validation before every request: only one `SELECT`, `WITH ... SELECT`, `DESC`, `DESCRIBE`, or `SHOW CREATE TABLE` statement is allowed.
- Tool window: `Huice SQL` on the right side, with login, connection, SQL editor, tenant details, result table, and MCP connection controls.
- Bottom results tool window: `Huice SQL Results` at the bottom shows the same query output as the right-side panel, including row count, elapsed time, data source/database, executed SQL, rerun, and copy SQL.
- Editor context actions: run the selection or the statement under the caret, run only the selected SQL, or resolve a tenant from the selected text, switch the connection, and run the current statement.
- The selected data source and database are preserved across metadata refreshes; the plugin does not silently reset the connection when the backend list changes.
- Result parsing reuses the same normalization rules as the VS Code extension (array-with-header, object rows, `data[0].results` envelope, etc.).
- Local Streamable HTTP MCP server with a persistent bearer token. The token is either the configured fixed token or an auto-generated token persisted in the plugin state file `huiceSql.xml`.

## MCP

The plugin starts the MCP HTTP server when a project is opened. The endpoint is `http://127.0.0.1:<port>/mcp` and every request must include:

```http
Authorization: Bearer <persistent-token>
```

The copied MCP config looks like:

```jsonc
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

Set `huiceSql.mcpAuthToken` in the plugin state file `huiceSql.xml` for a fixed token, or leave it empty to use the persisted auto-generated token. Set `huiceSql.mcpHttpPort` to a fixed port to keep the URL stable across restarts. The token is stored as plaintext in `huiceSql.xml`, so keep that IDE options file access-protected.

Exposed tools:

1. `huice_resolve_tenant`
2. `huice_set_connection`
3. `huice_query_sql`

MCP does not provide login. Log in through the tool window first.

## Build

```powershell
gradle buildPlugin
```

The installable zip is written to `build/distributions/huice-sql-runner-idea-1.2.2.zip`.

## Limitations

- This is an initial IDEA port, not a direct conversion of the VSIX package. The CodeLens, webview result grid, and AI analysis panel from the VS Code extension are not yet ported.
- The MCP token is stored as plaintext in the IDE options file `huiceSql.xml`; there is no OS keychain integration.
