(() => {
  const pathParts = window.location.pathname.split('/').filter(Boolean);
  const slug = decodeURIComponent(pathParts[1] || 'general-meeting');

  const htmlEl = document.documentElement;
  const livePill = document.getElementById('livePill');
  const liveText = document.getElementById('liveText');
  const sessionTitle = document.getElementById('sessionTitle');
  const complaintCount = document.getElementById('complaintCount');
  const displayBody = document.getElementById('displayBody');
  const feedPane = document.getElementById('feedPane');
  const emptyBoard = document.getElementById('emptyBoard');
  const feedStage = document.getElementById('feedStage');
  const stageHint = document.getElementById('stageHint');
  const pausedBanner = document.getElementById('pausedBanner');
  const pausedCountText = document.getElementById('pausedCountText');
  const shuffleBtn = document.getElementById('shuffleBtn');
  const viewModeBtn = document.getElementById('viewModeBtn');
  const pauseBtn = document.getElementById('pauseBtn');
  const resumeBtn = document.getElementById('resumeBtn');
  const themeBtn = document.getElementById('themeBtn');
  const toggleQrBtn = document.getElementById('toggleQrBtn');
  const fullscreenBtn = document.getElementById('fullscreenBtn');
  const qrFullLink = document.getElementById('qrFullLink');
  const qrFrame = document.getElementById('qrFrame');
  const qrUrl = document.getElementById('qrUrl');
  const lanPickerWrap = document.getElementById('lanPickerWrap');
  const lanSelect = document.getElementById('lanSelect');
  const spotlightOverlay = document.getElementById('spotlightOverlay');
  const spotlightContent = document.getElementById('spotlightContent');
  const spotlightTime = document.getElementById('spotlightTime');
  const closeSpotlightBtn = document.getElementById('closeSpotlightBtn');

  if (qrFullLink) qrFullLink.href = `/qr/${encodeURIComponent(slug)}`;

  let complaints = [];
  let queuedComplaints = [];
  let isPaused = false;
  let viewMode = localStorage.getItem('suararapat_view_mode') || 'float';
  let activeBaseUrl = localStorage.getItem('suararapat_base_url') || '';

  const physicsWall = new window.PhysicsWall(feedStage, {
    onCardClick: (id) => {
      const found = complaints.find((c) => c.id === id);
      if (found) showSpotlight(found);
    },
  });

  const savedTheme = localStorage.getItem('suararapat_display_theme') || 'dark';
  applyTheme(savedTheme);
  applyViewMode(viewMode);

  function applyTheme(theme) {
    htmlEl.setAttribute('data-theme', theme);
    localStorage.setItem('suararapat_display_theme', theme);
    themeBtn.textContent = theme === 'dark' ? 'Terang' : 'Gelap';
  }

  function applyViewMode(mode) {
    viewMode = mode === 'grid' ? 'grid' : 'float';
    localStorage.setItem('suararapat_view_mode', viewMode);
    feedPane.classList.toggle('mode-float', viewMode === 'float');
    feedPane.classList.toggle('mode-grid', viewMode === 'grid');
    viewModeBtn.textContent = viewMode === 'float' ? 'Mode Grid' : 'Mode Melayang';
    physicsWall.setEnabled(viewMode === 'float');
  }

  function formatTime(utcStr) {
    if (!utcStr) return '';
    const iso = utcStr.includes('T') ? utcStr : `${utcStr.replace(' ', 'T')}Z`;
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return utcStr;
    return dt.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function updateCounts() {
    complaintCount.textContent = `${complaints.length} masukan`;
    const hasItems = complaints.length > 0;
    emptyBoard.classList.toggle('hidden', hasItems);
    feedStage.classList.toggle('hidden', !hasItems);
    stageHint.classList.toggle('hidden', !hasItems);
  }

  function createCardElement(item, isNew = false) {
    const card = document.createElement('article');
    card.className = `complaint-card${isNew ? ' is-new' : ''}`;
    card.dataset.id = String(item.id);
    card.dataset.tone = String(item.id % 4);
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', 'Perbesar masukan');

    const content = document.createElement('p');
    content.className = 'card-content';
    content.textContent = item.content;

    const timeEl = document.createElement('div');
    timeEl.className = 'card-time';
    timeEl.textContent = formatTime(item.created_at);

    card.append(content, timeEl);

    // Click in grid mode & keyboard activation in both modes
    card.addEventListener('click', () => {
      if (viewMode === 'grid') showSpotlight(item);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        showSpotlight(item);
      }
    });

    if (isNew) {
      setTimeout(() => card.classList.remove('is-new'), 3500);
    }

    return card;
  }

  function renderInitialCards() {
    physicsWall.clear();
    feedStage.innerHTML = '';
    updateCounts();

    for (const item of complaints) {
      const cardEl = createCardElement(item, false);
      feedStage.appendChild(cardEl);
      physicsWall.addBody(item.id, cardEl, { spawnCenter: false });
    }
  }

  function addOrUpdateComplaint(item, isNew = true) {
    const existingIndex = complaints.findIndex((c) => c.id === item.id);
    if (existingIndex !== -1) {
      complaints[existingIndex] = item;
      const existingEl = feedStage.querySelector(`[data-id="${item.id}"]`);
      if (existingEl) {
        const p = existingEl.querySelector('.card-content');
        if (p) p.textContent = item.content;
      }
      return;
    }

    complaints.unshift(item);
    updateCounts();

    const cardEl = createCardElement(item, isNew);
    feedStage.prepend(cardEl);
    physicsWall.addBody(item.id, cardEl, { spawnCenter: isNew });

    if (viewMode === 'grid' && feedPane.scrollTop < 120) {
      feedPane.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function removeComplaintById(id) {
    complaints = complaints.filter((c) => c.id !== id);
    queuedComplaints = queuedComplaints.filter((c) => c.id !== id);
    physicsWall.removeBody(id);
    const existingEl = feedStage.querySelector(`[data-id="${id}"]`);
    if (existingEl) existingEl.remove();
    updateCounts();
    updatePausedBanner();
  }

  function showSpotlight(item) {
    if (!item) {
      spotlightOverlay.classList.add('hidden');
      return;
    }
    spotlightContent.textContent = item.content;
    spotlightTime.textContent = formatTime(item.created_at);
    spotlightOverlay.classList.remove('hidden');
  }

  function updatePausedBanner() {
    if (!isPaused) {
      pausedBanner.classList.add('hidden');
      return;
    }
    pausedBanner.classList.remove('hidden');
    if (queuedComplaints.length > 0) {
      pausedCountText.textContent = `Dijeda · ${queuedComplaints.length} masukan baru menunggu`;
    } else {
      pausedCountText.textContent = 'Gerakan & pembaruan dijeda';
    }
  }

  function resumeFeed() {
    isPaused = false;
    pauseBtn.classList.remove('active');
    pauseBtn.textContent = 'Jeda';
    physicsWall.setPaused(false);
    if (queuedComplaints.length > 0) {
      const toAdd = [...queuedComplaints].reverse();
      queuedComplaints = [];
      toAdd.forEach((item, idx) => {
        setTimeout(() => addOrUpdateComplaint(item, true), idx * 140);
      });
    }
    updatePausedBanner();
  }

  function updateSessionBanner(session) {
    document.title = `${session.title} — Interactive Wall`;
    sessionTitle.textContent = session.title;
  }

  async function loadPublicSession(baseUrlOverride = '') {
    const query = baseUrlOverride
      ? `?baseUrl=${encodeURIComponent(baseUrlOverride)}`
      : '';
    const res = await fetch(`/api/sessions/${encodeURIComponent(slug)}/public${query}`);
    if (!res.ok) {
      sessionTitle.textContent = 'Sesi tidak ditemukan';
      emptyBoard.querySelector('h2').textContent = 'Sesi tidak ditemukan';
      emptyBoard.querySelector('p').textContent =
        'Buka halaman ini dari Dashboard Admin.';
      return;
    }

    const data = await res.json();
    updateSessionBanner(data.session);
    qrFrame.innerHTML = data.qrSvg;
    qrUrl.textContent = data.formUrl;

    const currentOrigin = window.location.origin;
    const lanList = Array.isArray(data.lanUrls) ? data.lanUrls : [];
    const options = [
      { url: currentOrigin, label: `${currentOrigin} (URL Sekarang)` },
      ...lanList
        .filter((item) => item.url !== currentOrigin)
        .map((item) => ({ url: item.url, label: `${item.url} (${item.interface})` })),
    ];

    if (options.length > 1) {
      lanSelect.innerHTML = '';
      options.forEach((item) => {
        const opt = document.createElement('option');
        opt.value = item.url;
        opt.textContent = item.label;
        if (data.formUrl.startsWith(item.url)) {
          opt.selected = true;
        }
        lanSelect.appendChild(opt);
      });
      lanPickerWrap.classList.remove('hidden');
    } else {
      lanPickerWrap.classList.add('hidden');
    }

    complaints = data.complaints || [];
    renderInitialCards();

    const highlighted = complaints.find((c) => c.is_highlighted);
    if (highlighted) {
      showSpotlight(highlighted);
    }
  }

  shuffleBtn.addEventListener('click', () => {
    if (viewMode !== 'float') {
      applyViewMode('float');
    }
    if (isPaused) {
      resumeFeed();
    }
    physicsWall.shuffle();
  });

  viewModeBtn.addEventListener('click', () => {
    applyViewMode(viewMode === 'float' ? 'grid' : 'float');
  });

  pauseBtn.addEventListener('click', () => {
    if (isPaused) {
      resumeFeed();
    } else {
      isPaused = true;
      pauseBtn.classList.add('active');
      pauseBtn.textContent = 'Lanjutkan';
      physicsWall.setPaused(true);
      updatePausedBanner();
    }
  });

  resumeBtn.addEventListener('click', resumeFeed);

  themeBtn.addEventListener('click', () => {
    const next = htmlEl.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
  });

  toggleQrBtn.addEventListener('click', () => {
    const hidden = displayBody.classList.toggle('qr-hidden');
    toggleQrBtn.textContent = hidden ? 'Tampilkan QR' : 'Sembunyikan QR';
    requestAnimationFrame(() => physicsWall.measureStage());
  });

  fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  });

  document.addEventListener('fullscreenchange', () => {
    fullscreenBtn.textContent = document.fullscreenElement ? 'Keluar Fullscreen' : 'Fullscreen';
    setTimeout(() => physicsWall.measureStage(), 100);
  });

  lanSelect.addEventListener('change', () => {
    activeBaseUrl = lanSelect.value;
    localStorage.setItem('suararapat_base_url', activeBaseUrl);
    loadPublicSession(activeBaseUrl);
  });

  closeSpotlightBtn.addEventListener('click', () => showSpotlight(null));
  spotlightOverlay.addEventListener('click', (e) => {
    if (e.target === spotlightOverlay) showSpotlight(null);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') showSpotlight(null);
  });

  const socket = io();

  socket.on('connect', () => {
    livePill.classList.remove('offline');
    liveText.textContent = 'Live';
    socket.emit('join:display', slug);
  });

  socket.on('disconnect', () => {
    livePill.classList.add('offline');
    liveText.textContent = 'Offline';
  });

  socket.on('display:complaint:new', (item) => {
    if (isPaused) {
      if (!queuedComplaints.some((q) => q.id === item.id) && !complaints.some((c) => c.id === item.id)) {
        queuedComplaints.unshift(item);
        updatePausedBanner();
      }
      return;
    }
    addOrUpdateComplaint(item, true);
  });

  socket.on('display:complaint:removed', ({ id }) => {
    removeComplaintById(id);
  });

  socket.on('display:complaint:highlighted', ({ complaint }) => {
    if (complaint) {
      addOrUpdateComplaint(complaint, false);
      showSpotlight(complaint);
    } else {
      showSpotlight(null);
    }
  });

  socket.on('display:session:updated', (session) => {
    updateSessionBanner(session);
  });

  loadPublicSession(activeBaseUrl);
})();
