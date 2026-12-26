(() => {
  const state = {
    running: false,
    seenPostIds: new Set(),
    enqueued: 0,
    scanFailed: 0,
    phase: '尚未扫描',
    scanError: '',
    results: new Map(),
    overlaps: 0,
    completed: 0,
    failed: 0,
    downloadError: null,
    panel: null
  };

  const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

  function renderPanel() {
    if (!state.panel) {
      const panel = document.createElement('details');
      panel.id = 'weibo-favorites-downloader-status';
      panel.open = true;
      panel.style.cssText = [
        'position:fixed', 'right:12px', 'bottom:12px', 'z-index:2147483647',
        'padding:10px 14px', 'border-radius:8px', 'background:#222',
        'color:#fff', 'font:13px/1.6 sans-serif', 'box-shadow:0 2px 12px #0006',
        'box-sizing:border-box', 'max-width:min(420px, 100vw - 24px)',
        'max-height:calc(100vh - 24px)', 'overflow:auto', 'overflow-wrap:anywhere'
      ].join(';');
      const summary = document.createElement('summary');
      summary.style.cssText = 'cursor:pointer;font-weight:bold';
      summary.title = '点击收起或展开详情';
      const details = document.createElement('div');
      details.style.cssText = 'white-space:pre-wrap;margin-top:6px;border-top:1px solid #ffffff40;padding-top:6px';
      details.setAttribute('role', 'status');
      panel.append(summary, details);
      document.documentElement.appendChild(panel);
      state.panel = { summary, details };
    }

    const pending = state.results.size - state.completed - state.failed;
    const settled = state.results.size ? `后台成功 ${state.completed}` : '暂无下载';
    state.panel.summary.textContent = [
      state.phase,
      state.scanFailed && `扫描失败 ${state.scanFailed}`,
      pending ? `后台待确认 ${pending}` : settled,
      state.failed && `后台失败 ${state.failed}`
    ].filter(Boolean).join(' · ');
    state.panel.details.textContent = [
      `本轮扫描　发现 ${state.seenPostIds.size} · 已提交 ${state.enqueued} · 失败 ${state.scanFailed}`,
      `本页后台　成功 ${state.completed} · 失败 ${state.failed} · 待确认 ${pending}`,
      pending && '后台可继续处理，请保持页面开启。',
      state.overlaps && `其中 ${state.overlaps} 条重复提交，后台可能合并任务，无法确认是否全部结束。`,
      state.scanError,
      state.downloadError?.text,
      (state.scanFailed || state.failed || state.phase === '扫描中断') && !state.running &&
        '点击扩展图标可重试，已完成的文件会跳过。'
    ].filter(Boolean).join('\n');
  }

  function setResult(key, result) {
    const previous = state.results.get(key);
    if (previous?.overlap) state.overlaps -= 1;
    if (previous?.status === 'complete') state.completed -= 1;
    if (previous?.status === 'failed') state.failed -= 1;
    if (!result) {
      state.results.delete(key);
      return;
    }
    if (result.overlap) state.overlaps += 1;
    if (result.status === 'complete') state.completed += 1;
    if (result.status === 'failed') state.failed += 1;
    state.results.set(key, result);
  }

  function recordReply(key, status) {
    const remaining = (state.results.get(key)?.pending || 0) - 1;
    // The worker may merge queued duplicates without reporting which ones it merged.
    setResult(key, remaining > 0 ? { pending: remaining, overlap: true, last: status } : { status });
  }

  function requireFavoritesPage() {
    if (!isLikelyFavoritesPage()) throw new Error('已离开我的收藏，停止扫描。');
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
      state.scanFailed += 1;
      state.scanError = `读取微博 ${id} 失败：${error.message}`;
      renderPanel();
      return;
    }

    requireFavoritesPage();
    const post = normalizePost(response, id);
    if (!post.media.length) return;
    const previous = state.results.get(post.favoriteId);
    // Track the submission before awaiting the reply so an early result cannot be overwritten.
    const submission = { pending: (previous?.pending || 0) + 1, overlap: Boolean(previous?.pending) };
    setResult(post.favoriteId, submission);
    renderPanel();
    try {
      await chrome.runtime.sendMessage({ type: 'enqueue-post', post });
    } catch (error) {
      const current = state.results.get(post.favoriteId);
      if (current === submission) setResult(post.favoriteId, previous);
      else if (current?.pending) recordReply(post.favoriteId, current.last);
      state.scanFailed += 1;
      state.scanError = `微博 ${id} 加入下载队列失败：${error.message}`;
      renderPanel();
      return;
    }
    state.enqueued += 1;
    renderPanel();
  }

  async function startScan() {
    if (state.running) return;
    state.seenPostIds.clear();
    state.enqueued = 0;
    state.scanFailed = 0;
    if (!isLikelyFavoritesPage()) {
      state.phase = '请打开我的收藏';
      state.scanError = '请先在当前标签页打开微博“我的收藏”，再点击扩展按钮。';
      renderPanel();
      return;
    }

    state.running = true;
    state.scanError = '';
    state.phase = '扫描中';
    renderPanel();

    let idleRounds = 0;
    try {
      for (let round = 0; round < 240 && state.running; round += 1) {
        const ids = collectPostIds();
        let newCount = 0;
        for (const id of ids) {
          if (state.seenPostIds.has(id)) continue;
          state.seenPostIds.add(id);
          newCount += 1;
          renderPanel();
          await enqueuePost(id);
          requireFavoritesPage();
        }

        if (newCount === 0) idleRounds += 1;
        else idleRounds = 0;
        if (idleRounds >= 6) break;

        window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        await sleep(1200);
        requireFavoritesPage();
      }
      state.phase = '扫描结束';
    } catch (error) {
      state.phase = '扫描中断';
      state.scanError = `扫描中断：${error.message}`;
    } finally {
      state.running = false;
      renderPanel();
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'start-scan') startScan();
    if (message?.type !== 'download-progress' || !message.postKey) return;

    const { postKey, status } = message;
    if (status === 'media-failed' || status === 'metadata-failed') {
      const kind = status === 'media-failed' ? '媒体下载' : '元数据保存';
      state.downloadError = { postKey, text: `最近异常（${kind}）：${message.message || postKey}` };
    } else if (status === 'complete' || status === 'failed') {
      recordReply(postKey, status);
      if (status === 'complete' && state.downloadError?.postKey === postKey) state.downloadError = null;
    } else {
      return;
    }
    renderPanel();
  });
})();
