const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const listener = { addListener() {} };
const context = {
  chrome: {
    downloads: { onChanged: listener },
    runtime: { onMessage: listener },
    action: { onClicked: listener }
  }
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/service_worker.js'), 'utf8'), context);

test('safeComponent removes trailing dots and spaces exposed by truncation', () => {
  const prefix = '字'.repeat(78);
  assert.equal(context.safeComponent(prefix + '. 更多'), prefix);
  assert.equal(context.safeComponent('.'.repeat(80) + '更多'), '未命名');
});

test('safeComponent keeps complete emoji within the 80-unit limit', () => {
  const prefix = '字'.repeat(79);
  assert.equal(context.safeComponent(prefix + '🌸'), prefix);
  assert.equal(context.safeComponent('🌸'.repeat(40)), '🌸'.repeat(40));
});
