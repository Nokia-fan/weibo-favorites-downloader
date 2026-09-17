(() => {
  const state = {
    running: false,
    seenPostIds: new Set(),
    enqueued: 0,
    completed: 0,
    failed: 0,
    panel: null,
    label: null
  };

  const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

  function showPanel(text) {
    if (!state.panel) {
      const panel = document.createElement('div');
      panel.id = 'weibo-favorites-downloader-status';
      panel.style.cssText = [
        'position:fixed', 'right:18px', 'bottom:18px', 'z-index:2147483647',
        'padding:10px 14px', 'border-radius:8px', 'background:#222',
        'color:#fff', 'font:13px/1.4 sans-serif', 'box-shadow:0 2px 12px #0006',
        'max-width:420px', 'white-space:pre-wrap'
      ].join(';');
      document.documentElement.appendChild(panel);
      state.panel = panel;
    }
    state.panel.textContent = text;
  }

  function isLikelyFavoritesPage() {
    const url = location.href.toLowerCase();
    return url.includes('fav') || url.includes('favorite') || url.includes('收藏');
  }

  function extractPostIdFromHref(href) {
    try {
      const url = new URL(href, location.href);
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && /^\d+$/.test(parts[0])) {
        return parts[parts.length - 1];
      }
      const detailIndex = parts.indexOf('detail');
      if (detailIndex >= 0 && parts[detailIndex + 1]) {
        return parts[detailIndex + 1];
      }
      if (parts.length >= 3 && parts[0] === 'u' && /^\d+$/.test(parts[1])) {
        return parts[2];
      }
    } catch (_) {
      // Ignore malformed links from the page.
    }
    return '';
  }

  function findPostId(card) {
    for (const attr of ['mid', 'data-mid', 'data-id', 'data-mblogid']) {
      const value = card.getAttribute?.(attr);
      if (value) return value;
    }

    const preferred = card.querySelectorAll('a[class*="time"], a[class*="Time"], header a[href]');
    for (const link of preferred) {
      const id = extractPostIdFromHref(link.href);
      if (id) return id;
    }

    for (const link of card.querySelectorAll('a[href]')) {
      const id = extractPostIdFromHref(link.href);
      if (id) return id;
    }
    return '';
  }

  function collectPostIds() {
    const cards = [
      ...document.querySelectorAll('article'),
      ...document.querySelectorAll('[mid], [data-mid], [data-mblogid]')
    ];
    const ids = [];
    const seen = new Set();
    for (const card of cards) {
      const id = findPostId(card);
      if (id && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    return ids;
  }

  function mediaExtension(url, type) {
    try {
      const path = new URL(url).pathname;
      const match = path.match(/\.([a-z0-9]{2,5})$/i);
      if (match) return match[1].toLowerCase();
    } catch (_) {
      // Fall through to a safe default.
    }
    return type === 'video' ? 'mp4' : 'jpg';
  }

  function addMedia(list, seenUrls, url, type, source) {
    if (!url || typeof url !== 'string' || seenUrls.has(url)) return;
    seenUrls.add(url);
    list.push({
      key: `${source || type}-${list.length + 1}`,
      url,
      type,
      ext: mediaExtension(url, type),
      index: list.length + 1
    });
  }

  function largestPicture(pic) {
    return pic?.original?.url || pic?.largest?.url || pic?.large?.url ||
      pic?.pic_big?.url || pic?.url || '';
  }

  function bestVideo(mediaInfo) {
    if (!mediaInfo) return '';
    const choices = [];
    const playbackList = Array.isArray(mediaInfo.playback_list)
      ? mediaInfo.playback_list
      : Object.values(mediaInfo.playback_list || {});
    for (const item of playbackList) {
      const info = item?.play_info || item;
      if (info?.url) {
        choices.push({
          url: info.url,
          score: Number(info.bitrate || 0) + Number(info.width || 0) * Number(info.height || 0)
        });
      }
    }
    if (mediaInfo.stream_url) choices.push({ url: mediaInfo.stream_url, score: 0 });
    choices.sort((a, b) => b.score - a.score);
    return choices[0]?.url || '';
  }

  function extractMedia(statuses) {
    const media = [];
    const seenUrls = new Set();
    for (const status of statuses) {
      for (const pic of Object.values(status?.pic_infos || {})) {
        addMedia(media, seenUrls, largestPicture(pic), 'image', 'pic');
        if (pic?.video) addMedia(media, seenUrls, pic.video, 'video', 'pic-video');
      }

      const mixedItems = status?.mix_media_info?.items;
      const items = Array.isArray(mixedItems)
        ? mixedItems
        : Object.values(mixedItems || {});
      for (const item of items) {
        if (item.type === 'pic') {
          addMedia(media, seenUrls, largestPicture(item.data), 'image', 'mix-pic');
        } else if (item.type === 'video') {
          addMedia(media, seenUrls, bestVideo(item.data?.media_info), 'video', 'mix-video');
        }
      }

      if (status?.page_info?.media_info) {
        addMedia(media, seenUrls, bestVideo(status.page_info.media_info), 'video', 'page-video');
        addMedia(media, seenUrls, largestPicture(status.page_info.media_info.pic_info), 'image', 'page-cover');
      }
    }
    return media.map((item, index) => ({ ...item, index: index + 1 }));
  }

  async function fetchStatus(id) {
    const response = await fetch(`/ajax/statuses/show?id=${encodeURIComponent(id)}`, {
      credentials: 'include',
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) throw new Error(`状态接口返回 ${response.status}`);
    return response.json();
  }

  function dateStamp(value) {
    const date = new Date(value || '');
    if (Number.isNaN(date.getTime())) return '未知日期';
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}${m}${d}`;
  }

  function normalizePost(response, fallbackId) {
    const original = response?.retweeted_status;
    const primary = original || response;
    const statuses = original ? [response, original] : [response];
    const postId = response?.mblogid || response?.mid || fallbackId;
    const user = primary?.user || response?.user || {};
    const media = extractMedia(statuses);
    return {
      favoriteId: String(postId),
      postId: String(primary?.mblogid || primary?.mid || postId),
      author: user.screen_name || user.name || '未知作者',
      authorId: user.idstr || user.id || '',
      createdAt: primary?.created_at || response?.created_at || '',
      dateStamp: dateStamp(primary?.created_at || response?.created_at),
      text: primary?.text_raw || response?.text_raw || '',
      tags: primary?.topic_struct || [],
      sourceUrl: `https://weibo.com/${user.idstr || user.id || ''}/${primary?.mblogid || primary?.mid || postId}`,
      media,
      capturedAt: new Date().toISOString()
    };
  }

  async function enqueuePost(id) {
    let response;
    try {
      response = await fetchStatus(id);
    } catch (error) {
      state.failed += 1;
      showPanel(`读取微博 ${id} 失败：${error.message}`);
      return;
    }

    const post = normalizePost(response, id);
    if (!post.media.length) return;
    try {
      await chrome.runtime.sendMessage({ type: 'enqueue-post', post });
    } catch (error) {
      state.failed += 1;
      showPanel(`微博 ${id} 加入下载队列失败：${error.message}`);
      return;
    }
    state.enqueued += 1;
    showPanel(`已加入下载队列：${state.enqueued} 条微博\n当前页面继续扫描中…`);
  }

  async function startScan() {
    if (state.running) return;
    if (!isLikelyFavoritesPage()) {
      showPanel('请先在当前标签页打开微博“我的收藏”，再点击扩展按钮。');
      return;
    }

    state.running = true;
    state.seenPostIds.clear();
    state.enqueued = 0;
    state.failed = 0;
    showPanel('开始扫描微博收藏夹…');

    let idleRounds = 0;
    try {
      for (let round = 0; round < 240 && state.running; round += 1) {
        const ids = collectPostIds();
        let newCount = 0;
        for (const id of ids) {
          if (state.seenPostIds.has(id)) continue;
          state.seenPostIds.add(id);
          newCount += 1;
          await enqueuePost(id);
        }

        if (newCount === 0) idleRounds += 1;
        else idleRounds = 0;
        if (idleRounds >= 6) break;

        window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        await sleep(1200);
      }
      showPanel(`收藏夹扫描完成。\n发现 ${state.seenPostIds.size} 条微博，加入 ${state.enqueued} 条媒体微博。\n下载队列会在后台继续执行。`);
    } finally {
      state.running = false;
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'start-scan') startScan();
    if (message?.type === 'download-progress') {
      if (message.status === 'complete') state.completed += 1;
      if (message.status === 'failed' || message.status === 'media-failed' || message.status === 'metadata-failed') state.failed += 1;
      if (message.status === 'complete') {
        showPanel(`后台下载完成：${state.completed} 条微博\n失败或待重试：${state.failed} 条`);
      }
    }
  });
})();
