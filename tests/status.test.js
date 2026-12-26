const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { setImmediate } = require('node:timers/promises');

const source = fs.readFileSync(require.resolve('../src/content_script.js'), 'utf8');

function page(ids, submit = async () => {}) {
  let receive;
  let panel;
  const location = { href: 'https://example.invalid/fav' };
  const window = { scrollTo() {} };
  const reads = [];
  const document = {
    body: { scrollHeight: 100 },
    documentElement: { appendChild(element) { panel = element; } },
    createElement: () => ({
      style: {},
      setAttribute() {},
      append(summary, details) { Object.assign(this, { summary, details }); }
    }),
    querySelectorAll: selector => selector === 'article' ? ids.map(id => ({ getAttribute: () => id })) : []
  };
  const runtime = {
    onMessage: { addListener(listener) { receive = listener; } },
    sendMessage: ({ type, post }) => submit(type, post.favoriteId)
  };
  vm.runInNewContext(source, {
    chrome: { runtime }, document, location, URL, window, setTimeout: queueMicrotask,
    fetch: async url => {
      reads.push(url);
      return {
        ok: !url.endsWith('=unreadable'), status: 503,
        json: async () => url.endsWith('=empty') ? {} : { pic_infos: [{ url: 'https://example.invalid/a.jpg' }] }
      };
    }
  });
  return {
    document, window, location, reads,
    get panel() { return panel; },
    get text() { return panel.summary.textContent + '\n' + panel.details.textContent; },
    start() { receive({ type: 'start-scan' }); },
    progress(postKey, status, message) { receive({ type: 'download-progress', postKey, status, message }); }
  };
}

test('late enqueue responses and item failures cannot replace post results', async () => {
  const sent = [];
  const p = page(['a', 'a', 'b', 'empty'], async (type, id) => {
    sent.push([type, id]);
    if (id === 'a') p.progress('a', 'complete');
  });
  p.start();
  p.start();
  await setImmediate();
  assert.deepEqual(sent, [['enqueue-post', 'a'], ['enqueue-post', 'b']]);
  assert.match(p.text, /扫描结束 · 后台待确认 1/);
  assert.match(p.text, /发现 3 · 已提交 2 · 失败 0/);
  p.panel.open = false;
  p.progress('b', 'media-failed', '下载中断');
  assert.match(p.text, /成功 1 · 失败 0 · 待确认 1/);
  p.progress('b', 'failed');
  p.progress('b', 'failed');
  assert.equal(p.panel.open, false);
  assert.match(p.text, /成功 1 · 失败 1 · 待确认 0/);
  assert.match(p.text, /下载中断/);
  assert.match(p.text, /重试/);
  p.start();
  await setImmediate();
  p.progress('b', 'complete');
  assert.match(p.text, /成功 2 · 失败 0 · 待确认 0/);
  assert.doesNotMatch(p.text, /下载中断|重试/);
});

test('scan errors, metadata errors and interrupted scans stay distinct', async () => {
  const p = page(['unreadable', 'rejected', 'ok'], async (type, id) => {
    if (id === 'rejected') throw Error('无法提交');
  });
  p.start();
  await setImmediate();
  p.progress('ok', 'metadata-failed', '写入失败');
  p.progress('ok', 'failed');
  assert.match(p.text, /发现 3 · 已提交 1 · 失败 2/);
  assert.match(p.text, /成功 0 · 失败 1 · 待确认 0/);
  assert.match(p.text, /无法提交/);
  assert.match(p.text, /写入失败/);
  p.document.querySelectorAll = () => { throw Error('页面不可用'); };
  p.start();
  assert.match(p.text, /扫描中断：页面不可用/);
  assert.match(p.text, /发现 0 · 已提交 0 · 失败 0/);
  assert.match(p.text, /后台失败 1/);
});

test('overlapping submissions stay uncertain after the first reply', async () => {
  const sent = [];
  const p = page(['a'], async (type, id) => sent.push(id));
  p.start();
  await setImmediate();
  p.start();
  await setImmediate();
  assert.deepEqual(sent, ['a', 'a']);
  p.progress('a', 'complete');
  assert.match(p.text, /成功 0 · 失败 0 · 待确认 1/);
  assert.match(p.text, /后台可能合并/);
  p.progress('a', 'media-failed', '下载中断');
  assert.match(p.text, /后台待确认 1/);
  p.progress('a', 'failed');
  assert.match(p.text, /成功 0 · 失败 1 · 待确认 0/);
  assert.doesNotMatch(p.text, /后台可能合并/);
});

test('leaving favorites during a read or between rounds stops the scan', async () => {
  const ids = ['a', 'b'];
  const sent = [];
  const p = page(ids, async (type, id) => sent.push(id));
  p.start();
  p.location.href = 'https://example.invalid/home';
  await setImmediate();
  assert.equal(p.reads.length, 1);
  assert.deepEqual(sent, []);
  assert.match(p.text, /扫描中断：已离开我的收藏/);

  ids.pop();
  p.location.href = 'https://example.invalid/fav';
  p.window.scrollTo = () => {
    ids[0] = 'outside';
    p.location.href = 'https://example.invalid/home';
  };
  p.start();
  await setImmediate();
  assert.deepEqual(sent, ['a']);
  assert.equal(p.reads.length, 2);
  p.progress('a', 'complete');
  assert.match(p.text, /扫描中断 · 后台成功 1/);
  p.start();
  assert.match(p.text, /请打开我的收藏/);
  assert.match(p.text, /发现 0 · 已提交 0/);
});
