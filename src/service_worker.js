const queue = [];
const queuedPostIds = new Set();
const pendingDownloads = new Map();
let processing = false;

function getStorage(keys) {
  return chrome.storage.local.get(keys);
}

function setStorage(values) {
  return chrome.storage.local.set(values);
}

function safeComponent(value, fallback = '未命名') {
  const cleaned = String(value || fallback)
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .trimStart()
    .slice(0, 80)
    .replace(/[\uD800-\uDBFF]$/, '')
    .replace(/[.\s]+$/, '');
  return cleaned || fallback;
}

function notify(tabId, payload) {
  if (!tabId) return;
  chrome.tabs.sendMessage(tabId, payload).catch(() => {});
}

function downloadOnce(url, filename) {
  return new Promise((resolve, reject) => {
    if (!url) {
      reject(new Error('媒体地址为空'));
      return;
    }

    chrome.downloads.download({
      url,
      filename,
      saveAs: false,
      conflictAction: 'overwrite'
    }, (downloadId) => {
      const lastError = chrome.runtime.lastError;
      if (lastError) {
        reject(new Error(lastError.message));
        return;
      }

      pendingDownloads.set(downloadId, { resolve, reject });
      setTimeout(() => {
        const pending = pendingDownloads.get(downloadId);
        if (pending) {
          pendingDownloads.delete(downloadId);
          pending.reject(new Error('下载等待超时'));
        }
      }, 10 * 60 * 1000);
    });
  });
}

chrome.downloads.onChanged.addListener((delta) => {
  const pending = pendingDownloads.get(delta.id);
  if (!pending || !delta.state) return;

  if (delta.state.current === 'complete') {
    pendingDownloads.delete(delta.id);
    pending.resolve(delta.id);
  } else if (delta.state.current === 'interrupted') {
    pendingDownloads.delete(delta.id);
    pending.reject(new Error(delta.error?.current || '浏览器下载中断'));
  }
});

async function downloadMetadata(post) {
  const state = await getStorage({ metadataDone: {} });
  const key = String(post.favoriteId || post.postId);
  if (state.metadataDone[key]) return;

  const json = JSON.stringify(post, null, 2);
  const url = 'data:application/json;charset=utf-8,' + encodeURIComponent(json);
  const filename = `微博收藏归档/metadata/${safeComponent(key)}.json`;
  await downloadOnce(url, filename);

  state.metadataDone[key] = Date.now();
  await setStorage({ metadataDone: state.metadataDone });
}

async function processPost(item) {
  const { post, tabId } = item;
  const postKey = String(post.favoriteId || post.postId);
  const state = await getStorage({ mediaDone: {} });
  const mediaDone = state.mediaDone || {};
  const author = safeComponent(post.author || '未知作者');
  const date = safeComponent(post.dateStamp || '未知日期');
  const folder = `微博收藏归档/媒体/${author}/${date}_${safeComponent(postKey)}`;

  let success = 0;
  let failed = 0;
  for (const media of post.media || []) {
    const mediaKey = `${postKey}|${media.key}`;
    if (mediaDone[mediaKey]) {
      success += 1;
      continue;
    }

    const ext = safeComponent(media.ext || (media.type === 'video' ? 'mp4' : 'jpg'));
    const filename = `${folder}/${String(media.index).padStart(2, '0')}.${ext}`;
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        await downloadOnce(media.url, filename);
        mediaDone[mediaKey] = { filename, url: media.url, time: Date.now() };
        await setStorage({ mediaDone });
        success += 1;
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        await new Promise(resolve => setTimeout(resolve, attempt * 1200));
      }
    }
    if (lastError) {
      failed += 1;
      notify(tabId, {
        type: 'download-progress',
        postKey,
        status: 'media-failed',
        message: `${post.author || ''} ${postKey} 第${media.index}项失败：${lastError.message}`
      });
    }
  }

  if (failed === 0 && success === (post.media || []).length) {
    try {
      await downloadMetadata(post);
    } catch (error) {
      failed += 1;
      notify(tabId, {
        type: 'download-progress',
        postKey,
        status: 'metadata-failed',
        message: `${postKey} 元数据保存失败：${error.message}`
      });
    }
  }

  notify(tabId, {
    type: 'download-progress',
    postKey,
    status: failed ? 'failed' : 'complete',
    success,
    failed
  });
}

async function processQueue() {
  if (processing) return;
  processing = true;
  try {
    while (queue.length) {
      const item = queue.shift();
      queuedPostIds.delete(String(item.post.favoriteId || item.post.postId));
      await processPost(item);
    }
  } finally {
    processing = false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'enqueue-post' && message.post) {
    const postKey = String(message.post.favoriteId || message.post.postId);
    if (!queuedPostIds.has(postKey)) {
      queuedPostIds.add(postKey);
      queue.push({ post: message.post, tabId: sender.tab?.id });
      processQueue();
    }
    sendResponse({ accepted: true, postKey });
    return true;
  }

  if (message?.type === 'clear-download-state') {
    chrome.storage.local.clear().then(() => sendResponse({ cleared: true }));
    return true;
  }

  if (message?.type === 'get-download-summary') {
    Promise.all([
      getStorage({ mediaDone: {} }),
      getStorage({ metadataDone: {} })
    ]).then(([media, metadata]) => sendResponse({
      mediaDone: Object.keys(media.mediaDone || {}).length,
      metadataDone: Object.keys(metadata.metadataDone || {}).length,
      queue: queue.length,
      processing
    }));
    return true;
  }

  return false;
});

chrome.action.onClicked.addListener((tab) => {
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: 'start-scan' }).catch(() => {});
  }
});
