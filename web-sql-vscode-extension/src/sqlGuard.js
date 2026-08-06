"use strict";

const READ_ONLY_STARTS = new Set(["SELECT", "WITH", "DESC", "DESCRIBE", "SHOW"]);
const DISALLOWED_MAIN_STATEMENTS = new Set([
  "INSERT", "UPDATE", "DELETE", "MERGE", "TRUNCATE", "CREATE", "ALTER", "DROP",
  "GRANT", "REVOKE", "CALL", "SET", "USE", "EXPLAIN", "VALUES"
]);

class SqlValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "SqlValidationError";
  }
}

function stripSqlComments(sql) {
  let output = "";
  let state = "normal";
  for (let index = 0; index < sql.length; index += 1) {
    const current = sql[index];
    const next = sql[index + 1];
    if (state === "lineComment") {
      if (current === "\n" || current === "\r") {
        output += current;
        state = "normal";
      } else {
        output += " ";
      }
      continue;
    }
    if (state === "blockComment") {
      if (current === "*" && next === "/") {
        output += "  ";
        index += 1;
        state = "normal";
      } else {
        output += current === "\n" || current === "\r" ? current : " ";
      }
      continue;
    }
    if (state === "singleQuote" || state === "doubleQuote" || state === "backtick") {
      const quote = state === "singleQuote" ? "'" : state === "doubleQuote" ? '"' : "`";
      output += current;
      if (current === "\\") {
        if (next !== undefined) {
          output += next;
          index += 1;
        }
        continue;
      }
      if (current === quote) {
        if (next === current) {
          output += next;
          index += 1;
        } else {
          state = "normal";
        }
      }
      continue;
    }
    if (current === "-" && next === "-") {
      output += "  ";
      index += 1;
      state = "lineComment";
      continue;
    }
    if (current === "/" && next === "*") {
      output += "  ";
      index += 1;
      state = "blockComment";
      continue;
    }
    if (current === "'") state = "singleQuote";
    else if (current === '"') state = "doubleQuote";
    else if (current === "`") state = "backtick";
    output += current;
  }
  if (state === "blockComment") throw new SqlValidationError("SQL 包含未结束的块注释。 ");
  if (state === "singleQuote" || state === "doubleQuote" || state === "backtick") {
    throw new SqlValidationError("SQL 包含未结束的字符串或标识符引号。 ");
  }
  return output;
}

function tokenizeSql(sql) {
  const tokens = [];
  let index = 0;
  let depth = 0;
  while (index < sql.length) {
    const current = sql[index];
    if (/\s/.test(current)) {
      index += 1;
      continue;
    }
    if (current === "'") {
      index += 1;
      while (index < sql.length) {
        if (sql[index] === "\\") {
          index += 2;
          continue;
        }
        if (sql[index] === "'") {
          if (sql[index + 1] === "'") index += 2;
          else { index += 1; break; }
        } else index += 1;
      }
      continue;
    }
    if (current === '"' || current === "`") {
      const quote = current;
      index += 1;
      while (index < sql.length) {
        if (sql[index] === "\\") {
          index += 2;
          continue;
        }
        if (sql[index] === quote) {
          if (sql[index + 1] === quote) index += 2;
          else { index += 1; break; }
        } else index += 1;
      }
      continue;
    }
    if (current === "(") {
      tokens.push({ type: "paren", value: "(", depth });
      depth += 1;
      index += 1;
      continue;
    }
    if (current === ")") {
      depth -= 1;
      if (depth < 0) throw new SqlValidationError("SQL 的括号不匹配。 ");
      tokens.push({ type: "paren", value: ")", depth });
      index += 1;
      continue;
    }
    if (current === ";") {
      tokens.push({ type: "semicolon", value: ";", depth });
      index += 1;
      continue;
    }
    if (current === ",") {
      tokens.push({ type: "comma", value: ",", depth });
      index += 1;
      continue;
    }
    if (/[A-Za-z_]/.test(current)) {
      const start = index;
      index += 1;
      while (index < sql.length && /[A-Za-z0-9_$]/.test(sql[index])) index += 1;
      tokens.push({ type: "word", value: sql.slice(start, index).toUpperCase(), depth });
      continue;
    }
    index += 1;
  }
  if (depth !== 0) throw new SqlValidationError("SQL 的括号不匹配。 ");
  return tokens;
}

function removeTrailingSemicolon(sql, tokens) {
  const semicolons = tokens.filter((token) => token.type === "semicolon");
  if (semicolons.length > 1) throw new SqlValidationError("只支持单条查询语句，不允许执行多条 SQL。 ");
  if (semicolons.length === 0) return sql.trim();
  const trimmed = sql.trimEnd();
  if (!trimmed.endsWith(";")) throw new SqlValidationError("SQL 中的分号只能出现在语句末尾。 ");
  return trimmed.slice(0, -1).trim();
}

function validateReadOnlySql(sql) {
  if (typeof sql !== "string" || sql.trim() === "") throw new SqlValidationError("请输入要执行的 SQL 查询。 ");
  const withoutComments = stripSqlComments(sql).trim();
  if (!withoutComments) throw new SqlValidationError("SQL 为空，无法执行。 ");
  const tokens = tokenizeSql(withoutComments);
  const cleaned = removeTrailingSemicolon(withoutComments, tokens);
  const cleanedTokens = tokenizeSql(cleaned);
  const firstWord = cleanedTokens.find((token) => token.type === "word" && token.depth === 0)?.value;
  if (!READ_ONLY_STARTS.has(firstWord)) {
    throw new SqlValidationError("Only SELECT, WITH, DESC, DESCRIBE, and SHOW CREATE TABLE statements are allowed.");
  }
  if (firstWord === "SHOW") {
    const topWords = cleanedTokens.filter((token) => token.type === "word" && token.depth === 0).map((token) => token.value);
    if (!(topWords[0] === "SHOW" && topWords[1] === "CREATE" && topWords[2] === "TABLE" && topWords.length >= 4)) {
      throw new SqlValidationError("Only SHOW CREATE TABLE is supported for SHOW statements.");
    }
  }
  if (firstWord === "DESC" || firstWord === "DESCRIBE") {
    const rest = cleaned.replace(/^(DESC|DESCRIBE)\b/i, "").trim();
    if (!rest) throw new SqlValidationError("DESC requires a table name.");
  }
  if (firstWord === "WITH") {
    const mainStatement = cleanedTokens.find(
      (token) => token.type === "word" && token.depth === 0 && (READ_ONLY_STARTS.has(token.value) || DISALLOWED_MAIN_STATEMENTS.has(token.value)) && token.value !== "WITH"
    );
    if (!mainStatement) throw new SqlValidationError("WITH query must end with a SELECT statement.");
    if (mainStatement.value !== "SELECT") {
      throw new SqlValidationError(`WITH main statement ${mainStatement.value} is not allowed; only SELECT is supported.`);
    }
    const cteWrite = cleanedTokens.find(
      (token) => token.type === "word" && token.depth > 0 && DISALLOWED_MAIN_STATEMENTS.has(token.value)
    );
    if (cteWrite) {
      throw new SqlValidationError(`Unsafe statement ${cteWrite.value} inside WITH is not allowed; only SELECT is supported.`);
    }
  }
  return cleaned;
}

function buildQuery(sql) {
  const cleaned = validateReadOnlySql(sql);
  return `${cleaned};`;
}

function buildQueryPayload(sql, options = {}) {
  const extraPayload = options.extraPayload && typeof options.extraPayload === "object" ? options.extraPayload : {};
  return {
    ...extraPayload,
    dataSource: String(options.dataSource || "doris7_read"),
    database: String(options.database || "hjy_dw"),
    sql: buildQuery(sql),
    runTimeOut: String(options.runTimeOut ?? 60),
    sqlCheck: options.sqlCheck ?? false
  };
}

module.exports = {
  SqlValidationError,
  stripSqlComments,
  tokenizeSql,
  validateReadOnlySql,
  buildQuery,
  buildQueryPayload
};
