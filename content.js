/*

Load up any playlist, click on the Organizer button on bottom-right. 
It will Auto scroll until the end of the playlist is reached, then the dashboard overlay will display the playlist details.
Used AI to help me out with removing vids from playlists correctly, I couldn't figure that out tbh.

-Enjoy, feel free to improve upon the code, and no paid works shall be made from this. Keep it public domain as long as possible.

*/
(() => {
  'use strict';

  const APP_ID = 'ypo-overlay';
  const QUEUE_KEY = 'ytBingeQueue';
  const QUEUE_INDEX_KEY = 'ytBingeIndex';
  const state = {
    videos: [],
    dashboard: null,
    collapsedChannels: new Set(),
    selectedIds: new Set(),
    loading: false,
    bingeVideo: null,
    bingeHandler: null,
    lastPlaylistUrl: location.href
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  function parseDuration(value) {
    if (!value) return 0;
    const parts = value.trim().split(':').map(Number);
    if (!parts.length || parts.some(Number.isNaN)) return 0;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
  }

  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(seconds || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const remaining = total % 60;
    if (hours) return `${hours}h ${minutes}m`;
    if (minutes) return `${minutes}m ${remaining ? `${remaining}s` : ''}`.trim();
    return `${remaining}s`;
  }

  function getPlaylistVideoCount() {
    const text = $('ytd-playlist-byline-renderer span')?.innerText || '';
    const match = text.match(/([\d,]+)\s+videos/i);
    return match ? Number(match[1].replace(/,/g, '')) : null;
  }

  function collectVideos() {
    return $$('#contents ytd-playlist-video-renderer').map((node, index) => {
      const titleNode = node.querySelector('#video-title');
      const href = titleNode?.getAttribute('href') || '';
      const videoId = href.match(/[?&]v=([^&]+)/)?.[1] || '';
      const duration = node.querySelector('ytd-thumbnail-overlay-time-status-renderer span')?.textContent?.trim() || '';
      return {
        index,
        title: titleNode?.textContent?.trim() || 'Untitled video',
        channel: node.querySelector('ytd-channel-name a')?.textContent?.trim() || 'Unknown channel',
        duration,
        seconds: parseDuration(duration),
        thumb: videoId ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` : '',
        link: videoId ? `https://www.youtube.com/watch?v=${videoId}` : '',
        videoId
      };
    }).filter(video => video.link);
  }

  function analyze(videos) {
    const total = videos.reduce((sum, video) => sum + video.seconds, 0);
    const channelCounts = new Map();
    videos.forEach(video => channelCounts.set(video.channel, (channelCounts.get(video.channel) || 0) + 1));
    const top = [...channelCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    return { total, channels: channelCounts.size, top };
  }

  function groupByChannel(videos) {
    const groups = new Map();
    videos.forEach(video => {
      if (!groups.has(video.channel)) groups.set(video.channel, []);
      groups.get(video.channel).push(video);
    });
    return groups;
  }

  function waitForPlaylist(timeout = 12000) {
    return new Promise(resolve => {
      const started = Date.now();
      let previousCount = -1;
      let stablePasses = 0;
      const timer = setInterval(() => {
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
        const count = $$('#contents ytd-playlist-video-renderer').length;
        if (count > 0 && count === previousCount) stablePasses += 1;
        else stablePasses = 0;
        previousCount = count;
        if ((count > 0 && stablePasses >= 4) || Date.now() - started >= timeout) {
          clearInterval(timer);
          resolve();
        }
      }, 350);
    });
  }

  function closeDashboard() {
    state.dashboard?.remove();
    state.dashboard = null;
  }

  function makeIcon(name) {
    const paths = {
      grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
      layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
      search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
      shuffle: '<path d="m18 14 4 4-4 4M18 2l4 4-4 4M2 18h2.5a5 5 0 0 0 4-2l7-10a5 5 0 0 1 4-2H22M2 6h2.5a5 5 0 0 1 4 2l1 1M14 15l1.5 2a5 5 0 0 0 4 2H22"/>',
      refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.6 9a7 7 0 0 1 11.8-2L20 12M4 12l2.6 5a7 7 0 0 0 11.8-2"/>',
      chevron: '<path d="m6 9 6 6 6-6"/>',
      close: '<path d="m18 6-12 12M6 6l12 12"/>',
      play: '<path d="m8 5 11 7-11 7V5Z"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      trash: '<path d="M3 6h18M8 6V4h8v2m3 0-1 15H6L5 6m4 4v7m6-7v7"/>',
      check: '<path d="m5 12 4 4L19 6"/>',
      list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>'
    };
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.grid}</svg>`;
  }

  function buildLauncher() {
    if ($('#ypo-launcher')) return;
    const button = document.createElement('button');
    button.id = 'ypo-launcher';
    button.type = 'button';
    button.setAttribute('aria-label', 'Open Playlist Organizer');
    button.title = 'Playlist Organizer';
    button.innerHTML = `${makeIcon('layers')}<span>Organizer</span>`;
    button.addEventListener('click', toggleDashboard);
    document.body.appendChild(button);
  }

  async function toggleDashboard() {
    if (state.dashboard) return closeDashboard();
    if (state.loading) return;
    state.loading = true;
    const launcher = $('#ypo-launcher');
    launcher?.classList.add('is-loading');
    try {
      await waitForPlaylist();
      state.videos = collectVideos();
      createDashboard();
    } finally {
      state.loading = false;
      launcher?.classList.remove('is-loading');
    }
  }

  function createDashboard() {
    closeDashboard();
    const overlay = document.createElement('section');
    overlay.id = APP_ID;
    overlay.setAttribute('aria-label', 'YouTube Playlist Organizer');
    overlay.innerHTML = `
      <div class="ypo-shell">
        <header class="ypo-header">
          <div class="ypo-brand">
            <div class="ypo-brand-mark">${makeIcon('layers')}</div>
            <div><div class="ypo-eyebrow">YOUR YOUTUBE LIBRARY</div><h1>Playlist organizer</h1></div>
          </div>
          <div class="ypo-header-actions">
            <span class="ypo-live-indicator"><i></i> Playlist loaded</span>
            <button class="ypo-icon-button" id="ypo-close" aria-label="Close dashboard" title="Close">${makeIcon('close')}</button>
          </div>
        </header>

        <main class="ypo-main">
          <section class="ypo-overview">
            <div class="ypo-section-heading"><div><span class="ypo-kicker">OVERVIEW</span><h2>Your collection</h2></div><p>Browse, sort and build a watch session.</p></div>
            <div class="ypo-stat-grid">
              <article class="ypo-stat-card"><span class="ypo-stat-label">VIDEOS IN VIEW</span><strong id="ypo-stat-videos">—</strong><span class="ypo-stat-note">Matching current filters</span></article>
              <article class="ypo-stat-card"><span class="ypo-stat-label">TOTAL WATCH TIME</span><strong id="ypo-stat-time">—</strong><span class="ypo-stat-note">Estimated from video durations</span></article>
              <article class="ypo-stat-card"><span class="ypo-stat-label">CHANNELS</span><strong id="ypo-stat-channels">—</strong><span class="ypo-stat-note">Represented in this view</span></article>
              <article class="ypo-stat-card ypo-stat-feature"><span class="ypo-stat-label">MOST VIDEOS</span><strong id="ypo-stat-top">—</strong><span class="ypo-stat-note" id="ypo-stat-top-note">Top channel in this view</span></article>
            </div>
          </section>

          <section class="ypo-library-section">
            <div class="ypo-section-heading ypo-library-heading"><div><span class="ypo-kicker">LIBRARY</span><h2>All videos <span id="ypo-result-count" class="ypo-count-pill">0</span></h2></div><div class="ypo-view-switch" role="group" aria-label="View mode"><button class="is-active" data-view="all">${makeIcon('grid')} All videos</button><button data-view="channel">${makeIcon('layers')} By channel</button></div></div>
            <div class="ypo-toolbar">
              <label class="ypo-search">${makeIcon('search')}<input id="ypo-search" type="search" placeholder="Search videos or channels…" autocomplete="off"></label>
              <label class="ypo-select-wrap"><span>Sort</span><select id="ypo-sort"><option value="default">Playlist order</option><option value="short">Shortest first</option><option value="long">Longest first</option><option value="channel">Channel name</option><option value="most">Most videos per channel</option><option value="time">Channel watch time</option></select></label>
              <label class="ypo-select-wrap"><span>Duration</span><select id="ypo-filter"><option value="all">Any length</option><option value="short">Under 5 min</option><option value="mid">5–15 min</option><option value="long">Over 15 min</option><option value="custom">Custom range</option></select></label>
              <div class="ypo-custom-range" id="ypo-custom-range" hidden><input id="ypo-min" type="number" min="0" placeholder="Min"><span>to</span><input id="ypo-max" type="number" min="0" placeholder="Max"><span>min</span></div>
              <button class="ypo-button ypo-button-quiet" id="ypo-refresh">${makeIcon('refresh')} Refresh</button>
            </div>

            <div class="ypo-actionbar">
              <div class="ypo-selection-actions"><label class="ypo-select-all"><input id="ypo-select-all" type="checkbox"><span>Select visible</span></label><span class="ypo-selection-count" id="ypo-selection-count">0 selected</span><button class="ypo-text-button ypo-danger-text" id="ypo-remove" disabled>${makeIcon('trash')} Remove selected</button></div>
              <div class="ypo-play-actions"><button class="ypo-button ypo-button-quiet" id="ypo-random">${makeIcon('shuffle')} Random</button><div class="ypo-queue-input"><input id="ypo-queue-minutes" type="number" min="1" placeholder="Minutes"><button class="ypo-button ypo-button-primary" id="ypo-build-queue">${makeIcon('play')} Build queue</button></div></div>
            </div>
            <div class="ypo-list-meta"><span id="ypo-list-summary">Loading videos…</span><div class="ypo-group-actions" id="ypo-group-actions"><button class="ypo-text-button" id="ypo-collapse">Collapse all</button><button class="ypo-text-button" id="ypo-expand">Expand all</button></div></div>
            <div id="ypo-list" class="ypo-video-list"></div>
            <div id="ypo-empty" class="ypo-empty" hidden><div class="ypo-empty-icon">${makeIcon('search')}</div><h3>No videos found</h3><p>Try changing your search or duration filters.</p></div>
          </section>
        </main>
        <footer class="ypo-footer"><span>Playlist Organizer <b>v3.0</b></span><span>Changes to your YouTube playlist are applied on YouTube.</span></footer>
      </div>`;

    document.body.appendChild(overlay);
    state.dashboard = overlay;
    bindDashboardEvents();
    render();
  }

  function bindDashboardEvents() {
    const root = state.dashboard;
    $('#ypo-close', root).addEventListener('click', closeDashboard);
    $('#ypo-search', root).addEventListener('input', render);
    $('#ypo-sort', root).addEventListener('change', render);
    $('#ypo-filter', root).addEventListener('change', () => {
      $('#ypo-custom-range', root).hidden = $('#ypo-filter', root).value !== 'custom';
      render();
    });
    $('#ypo-min', root).addEventListener('input', render);
    $('#ypo-max', root).addEventListener('input', render);
    $('#ypo-refresh', root).addEventListener('click', refreshPlaylist);
    $('#ypo-random', root).addEventListener('click', playRandom);
    $('#ypo-build-queue', root).addEventListener('click', buildQueue);
    $('#ypo-remove', root).addEventListener('click', removeSelected);
    $('#ypo-select-all', root).addEventListener('change', event => {
      getFilteredVideos().forEach(video => {
        if (event.target.checked) state.selectedIds.add(video.videoId);
        else state.selectedIds.delete(video.videoId);
      });
      render();
    });
    $('#ypo-collapse', root).addEventListener('click', () => {
      getVisibleGroups().forEach(([channel]) => state.collapsedChannels.add(channel));
      render();
    });
    $('#ypo-expand', root).addEventListener('click', () => {
      getVisibleGroups().forEach(([channel]) => state.collapsedChannels.delete(channel));
      render();
    });
    $$('.ypo-view-switch button', root).forEach(button => button.addEventListener('click', () => {
      $$('.ypo-view-switch button', root).forEach(item => item.classList.toggle('is-active', item === button));
      render();
    }));
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeDashboard();
    });
  }

  function getView() {
    return $('.ypo-view-switch .is-active', state.dashboard)?.dataset.view || 'all';
  }

  function getFilteredVideos() {
    const root = state.dashboard;
    let videos = [...state.videos];
    const term = $('#ypo-search', root).value.trim().toLocaleLowerCase();
    const filter = $('#ypo-filter', root).value;
    const sort = $('#ypo-sort', root).value;
    if (term) videos = videos.filter(video => video.title.toLocaleLowerCase().includes(term) || video.channel.toLocaleLowerCase().includes(term));
    if (filter === 'short') videos = videos.filter(video => video.seconds > 0 && video.seconds < 300);
    if (filter === 'mid') videos = videos.filter(video => video.seconds >= 300 && video.seconds <= 900);
    if (filter === 'long') videos = videos.filter(video => video.seconds > 900);
    if (filter === 'custom') {
      const min = Number.parseFloat($('#ypo-min', root).value);
      const max = Number.parseFloat($('#ypo-max', root).value);
      if (Number.isFinite(min)) videos = videos.filter(video => video.seconds >= min * 60);
      if (Number.isFinite(max)) videos = videos.filter(video => video.seconds <= max * 60);
    }
    if (sort === 'short') videos.sort((a, b) => (a.seconds || Infinity) - (b.seconds || Infinity));
    if (sort === 'long') videos.sort((a, b) => b.seconds - a.seconds);
    if (sort === 'channel') videos.sort((a, b) => a.channel.localeCompare(b.channel));
    if (sort === 'most' || sort === 'time') {
      const metric = new Map();
      videos.forEach(video => metric.set(video.channel, (metric.get(video.channel) || 0) + (sort === 'most' ? 1 : video.seconds)));
      videos.sort((a, b) => metric.get(b.channel) - metric.get(a.channel));
    }
    return videos;
  }

  function getVisibleGroups() {
    return [...groupByChannel(getFilteredVideos()).entries()];
  }

  function render() {
    if (!state.dashboard) return;
    const root = state.dashboard;
    const videos = getFilteredVideos();
    const stats = analyze(videos);
    const expected = getPlaylistVideoCount();
    $('#ypo-stat-videos', root).textContent = videos.length.toLocaleString();
    $('#ypo-stat-time', root).textContent = formatTime(stats.total);
    $('#ypo-stat-channels', root).textContent = stats.channels.toLocaleString();
    $('#ypo-stat-top', root).textContent = stats.top[0]?.[0] || '—';
    $('#ypo-stat-top-note', root).textContent = stats.top[0] ? `${stats.top[0][1]} videos in this view` : 'No channel data';
    $('#ypo-result-count', root).textContent = videos.length;
    $('#ypo-list-summary', root).textContent = expected ? `Showing ${videos.length} matching videos · ${expected.toLocaleString()} in playlist` : `Showing ${videos.length} matching videos`;
    $('#ypo-group-actions', root).hidden = getView() !== 'channel';
    const list = $('#ypo-list', root);
    list.replaceChildren();
    $('#ypo-empty', root).hidden = videos.length > 0;

    if (getView() === 'all') {
      videos.forEach(video => list.appendChild(createVideoRow(video)));
    } else {
      getVisibleGroups().forEach(([channel, channelVideos]) => {
        const section = document.createElement('section');
        section.className = 'ypo-channel-group';
        const collapsed = state.collapsedChannels.has(channel);
        const totalTime = channelVideos.reduce((sum, video) => sum + video.seconds, 0);
        const header = document.createElement('div');
        header.className = 'ypo-channel-heading';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'ypo-channel-check';
        checkbox.setAttribute('aria-label', `Select videos from ${channel}`);
        checkbox.addEventListener('click', event => event.stopPropagation());
        checkbox.addEventListener('change', () => {
          channelVideos.forEach(video => {
            if (checkbox.checked) state.selectedIds.add(video.videoId);
            else state.selectedIds.delete(video.videoId);
          });
          render();
        });
        const toggle = document.createElement('button');
        toggle.className = 'ypo-channel-toggle';
        toggle.type = 'button';
        toggle.innerHTML = `${makeIcon('chevron')}<span class="ypo-channel-name"></span><span class="ypo-channel-count">${channelVideos.length} videos</span><span class="ypo-channel-time">${formatTime(totalTime)}</span>`;
        $('.ypo-channel-name', toggle).textContent = channel;
        toggle.classList.toggle('is-collapsed', collapsed);
        toggle.addEventListener('click', event => {
          if (event.shiftKey) return startBinge(channelVideos);
          if (collapsed) state.collapsedChannels.delete(channel);
          else state.collapsedChannels.add(channel);
          render();
        });
        header.append(checkbox, toggle);
        section.appendChild(header);
        if (!collapsed) channelVideos.forEach(video => section.appendChild(createVideoRow(video)));
        list.appendChild(section);
      });
    }
    updateSelectionUI();
  }

  function createVideoRow(video) {
    const row = document.createElement('article');
    row.className = 'ypo-video-row';
    row.dataset.videoId = video.videoId;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'ypo-video-check';
    checkbox.setAttribute('aria-label', `Select ${video.title}`);
    checkbox.checked = state.selectedIds.has(video.videoId);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) state.selectedIds.add(video.videoId);
      else state.selectedIds.delete(video.videoId);
      updateSelectionUI();
    });
    const link = document.createElement('a');
    link.className = 'ypo-video-link';
    link.href = video.link;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const thumbnailWrap = document.createElement('span');
    thumbnailWrap.className = 'ypo-thumbnail-wrap';
    const image = document.createElement('img');
    image.className = 'ypo-thumbnail';
    image.src = video.thumb;
    image.alt = '';
    image.loading = 'lazy';
    image.onerror = () => { image.style.visibility = 'hidden'; };
    const duration = document.createElement('span');
    duration.className = 'ypo-duration-badge';
    duration.textContent = video.duration || '—';
    thumbnailWrap.append(image, duration);
    const details = document.createElement('span');
    details.className = 'ypo-video-details';
    const title = document.createElement('span');
    title.className = 'ypo-video-title';
    title.textContent = video.title;
    const channel = document.createElement('span');
    channel.className = 'ypo-video-channel';
    channel.textContent = video.channel;
    details.append(title, channel);
    link.append(thumbnailWrap, details);
    row.append(checkbox, link);
    return row;
  }

  function updateSelectionUI() {
    if (!state.dashboard) return;
    const root = state.dashboard;
    const checks = $$('.ypo-video-check', root);
    const selected = checks.filter(box => box.checked).length;
    $('#ypo-selection-count', root).textContent = `${selected} selected`;
    $('#ypo-remove', root).disabled = selected === 0;
    const all = checks.length > 0 && selected === checks.length;
    const some = selected > 0 && !all;
    const selectAll = $('#ypo-select-all', root);
    selectAll.checked = all;
    selectAll.indeterminate = some;
    $$('.ypo-channel-check', root).forEach(box => {
      const group = box.closest('.ypo-channel-group');
      const channel = $('.ypo-channel-name', group)?.textContent;
      const channelVideos = state.videos.filter(video => video.channel === channel && getFilteredVideos().some(item => item.videoId === video.videoId));
      const selectedInChannel = channelVideos.filter(video => state.selectedIds.has(video.videoId)).length;
      box.checked = channelVideos.length > 0 && selectedInChannel === channelVideos.length;
      box.indeterminate = selectedInChannel > 0 && !box.checked;
    });
  }

  function selectedVideos() {
    return state.videos.filter(video => state.selectedIds.has(video.videoId));
  }

  function playRandom() {
    const videos = getFilteredVideos();
    if (!videos.length) return;
    const video = videos[Math.floor(Math.random() * videos.length)];
    location.href = video.link;
  }

  function saveQueue(videos) {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(videos.map(({ title, channel, duration, seconds, thumb, link, videoId }) => ({ title, channel, duration, seconds, thumb, link, videoId }))));
    localStorage.setItem(QUEUE_INDEX_KEY, '0');
  }

  function startBinge(videos) {
    if (!videos.length) return;
    saveQueue(videos);
    location.href = videos[0].link;
  }

  function buildQueue() {
    const minutes = Number.parseInt($('#ypo-queue-minutes', state.dashboard).value, 10);
    if (!Number.isFinite(minutes) || minutes < 1) {
      $('#ypo-queue-minutes', state.dashboard).focus();
      return;
    }
    const limit = minutes * 60;
    const candidates = [...getFilteredVideos()].filter(video => video.seconds > 0).sort((a, b) => a.seconds - b.seconds);
    const queue = [];
    let total = 0;
    for (const video of candidates) {
      if (total + video.seconds > limit) continue;
      queue.push(video);
      total += video.seconds;
    }
    if (!queue.length) {
      showNotice('No videos fit within that time limit.');
      return;
    }
    saveQueue(queue);
    showNotice(`Queue ready · ${queue.length} videos · ${formatTime(total)}. Starting playback…`);
    setTimeout(() => { location.href = queue[0].link; }, 650);
  }

  function showNotice(message) {
    const root = state.dashboard;
    if (!root) return;
    let notice = $('#ypo-notice', root);
    if (!notice) {
      notice = document.createElement('div');
      notice.id = 'ypo-notice';
      notice.className = 'ypo-notice';
      root.appendChild(notice);
    }
    notice.textContent = message;
    notice.classList.add('is-visible');
    clearTimeout(notice._timer);
    notice._timer = setTimeout(() => notice.classList.remove('is-visible'), 3200);
  }

  function waitForMenuItem(timeout = 1800) {
    return new Promise(resolve => {
      const started = Date.now();
      const timer = setInterval(() => {
        const item = $$('ytd-menu-service-item-renderer').find(element => /remove from/i.test(element.innerText || ''));
        if (item) {
          clearInterval(timer);
          resolve(item);
        } else if (Date.now() - started > timeout) {
          clearInterval(timer);
          resolve(null);
        }
      }, 100);
    });
  }

  async function removeSelected() {
    const videos = selectedVideos();
    if (!videos.length) return;
    const button = $('#ypo-remove', state.dashboard);
    button.disabled = true;
    button.textContent = 'Removing…';
    let removed = 0;
    for (const video of videos) {
      const node = $$('#contents ytd-playlist-video-renderer').find(item => item.querySelector('#video-title')?.getAttribute('href')?.includes(video.videoId));
      const menuButton = node?.querySelector('#menu button, ytd-menu-renderer button');
      if (!menuButton) continue;
      menuButton.click();
      const removeItem = await waitForMenuItem();
      if (removeItem) {
        removeItem.click();
        removed += 1;
        await new Promise(resolve => setTimeout(resolve, 450));
      }
    }
    await new Promise(resolve => setTimeout(resolve, 700));
    state.videos = collectVideos();
    const remainingIds = new Set(state.videos.map(video => video.videoId));
    state.selectedIds = new Set([...state.selectedIds].filter(id => remainingIds.has(id)));
    render();
    showNotice(removed ? `Removed ${removed} ${removed === 1 ? 'video' : 'videos'} from the playlist.` : 'Could not find the playlist removal controls.');
  }

  async function refreshPlaylist() {
    const button = $('#ypo-refresh', state.dashboard);
    button.disabled = true;
    button.classList.add('is-loading');
    try {
      await waitForPlaylist(5000);
      state.videos = collectVideos();
      render();
      showNotice('Playlist refreshed.');
    } finally {
      button.disabled = false;
      button.classList.remove('is-loading');
    }
  }

  function resumeBinge() {
    const rawQueue = localStorage.getItem(QUEUE_KEY);
    if (!rawQueue) return;
    let queue;
    try { queue = JSON.parse(rawQueue); } catch { localStorage.removeItem(QUEUE_KEY); return; }
    if (!Array.isArray(queue) || !queue.length) return;
    const currentIndex = Math.max(0, Number.parseInt(localStorage.getItem(QUEUE_INDEX_KEY) || '0', 10) || 0);
    const currentId = new URL(location.href).searchParams.get('v');
    const queuedIndex = queue.findIndex(video => video.videoId === currentId);
    if (queuedIndex >= 0 && queuedIndex >= currentIndex) localStorage.setItem(QUEUE_INDEX_KEY, String(queuedIndex));

    const attach = () => {
      const videoElement = $('video.html5-main-video') || $('video');
      if (!videoElement || videoElement === state.bingeVideo) return;
      if (state.bingeVideo && state.bingeHandler) state.bingeVideo.removeEventListener('ended', state.bingeHandler);
      state.bingeVideo = videoElement;
      state.bingeHandler = () => {
        const index = Math.max(0, Number.parseInt(localStorage.getItem(QUEUE_INDEX_KEY) || '0', 10) || 0) + 1;
        if (index < queue.length) {
          localStorage.setItem(QUEUE_INDEX_KEY, String(index));
          location.href = queue[index].link;
        } else {
          localStorage.removeItem(QUEUE_KEY);
          localStorage.removeItem(QUEUE_INDEX_KEY);
        }
      };
      videoElement.addEventListener('ended', state.bingeHandler, { once: true });
    };
    attach();
    const observer = new MutationObserver(attach);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => observer.disconnect(), 30000);
  }

  function init() {
    if (location.pathname === '/watch') resumeBinge();
    if (location.pathname === '/playlist') {
      buildLauncher();
      const observer = new MutationObserver(() => {
        if (location.href !== state.lastPlaylistUrl) {
          state.lastPlaylistUrl = location.href;
          closeDashboard();
          state.videos = [];
          buildLauncher();
        }
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  init();
})();
