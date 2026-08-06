const fs = require('fs');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

function loadResultsHtml() {
  const source = fs.readFileSync(require.resolve('../src/extension.js'), 'utf8');
  const start = source.indexOf('function getResultsHtml');
  const end = source.indexOf('\nfunction ', start + 10);
  assert.ok(start >= 0 && end > start, 'getResultsHtml must remain a standalone function');
  const sandbox = { createNonce: () => 'test-nonce', JSON, String, Math, Date, URL };
  vm.runInNewContext(`${source.slice(start, end)}; globalThis.getResultsHtml = getResultsHtml;`, sandbox);
  return sandbox.getResultsHtml({
    type: 'queryResult',
    columns: ['id', 'name'],
    rows: [[1, 'Alice']],
    rowCount: 1,
    executedSql: 'SELECT 1'
  });
}

test('results webview emits a parseable interactive table', () => {
  const html = loadResultsHtml();
  const match = html.match(/<script[^>]*>([\s\S]*)<\/script>/i);
  assert.ok(match, 'results webview script should be present');
  assert.doesNotThrow(() => new vm.Script(match[1], { filename: 'results-webview.js' }));
  assert.match(html, /id="result"/);
  assert.match(html, /id="filter"/);
  assert.doesNotMatch(html, /id="pageSize"/);
  assert.doesNotMatch(html, /side-panel|side-tabs|aiQuestion|sendAi/);
  assert.match(html, /id="copySelected"/);
  assert.match(match[1], /createElement\('table'\)/);
  assert.doesNotMatch(match[1], /queryLimit/);
  assert.match(html, /column-resizer/);
  assert.match(match[1], /startResize/);
  assert.match(match[1], /pointerdown/);
  assert.match(match[1], /data-column-index/);
  assert.ok(match[1].includes("join('\\t')"));
  assert.match(match[1], /selectedTsv/);
  assert.match(match[1], /selected-cell/);
  assert.match(match[1], /function updateSelectionStyles/);
  assert.match(match[1], /function updateRectangleDifference/);
  assert.match(match[1], /requestAnimationFrame/);
  assert.match(match[1], /table\.addEventListener\('pointerover'/);
  assert.doesNotMatch(match[1], /td\.addEventListener\('pointerover'/);

});