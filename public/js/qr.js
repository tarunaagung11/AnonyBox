(() => {
  const pathParts = window.location.pathname.split('/').filter(Boolean);
  const slug = decodeURIComponent(pathParts[1] || 'general-meeting');

  const htmlEl = document.documentElement;
  const sessionTitle = document.getElementById('sessionTitle');
  const qrQuestionPrompt = document.getElementById('qrQuestionPrompt');
  const qrBigFrame = document.getElementById('qrBigFrame');
  const qrUrlBar = document.getElementById('qrUrlBar');
  const qrCountPill = document.getElementById('qrCountPill');
  const openLiveBtn = document.getElementById('openLiveBtn');
  const themeBtn = document.getElementById('themeBtn');
  const fullscreenBtn = document.getElementById('fullscreenBtn');
  const lanRow = document.getElementById('lanRow');
  const lanSelect = document.getElementById('lanSelect');

  openLiveBtn.href = `/display/${encodeURIComponent(slug)}`;

  let count = 0;
  let activeQuestionId = null;
  let activeBaseUrl = localStorage.getItem('suararapat_base_url') || '';

  const savedTheme = localStorage.getItem('suararapat_display_theme') || 'dark';
  applyTheme(savedTheme);

  function applyTheme(theme) {
    htmlEl.setAttribute('data-theme', theme);
    localStorage.setItem('suararapat_display_theme', theme);
    themeBtn.textContent = theme === 'dark' ? 'Terang' : 'Gelap';
  }

  function updateCount(n) {
    count = Math.max(0, n);
    qrCountPill.textContent = `${count} masukan masuk`;
  }

  async function loadSession(baseUrlOverride = '') {
    const query = baseUrlOverride ? `?baseUrl=${encodeURIComponent(baseUrlOverride)}` : '';
    const res = await fetch(`/api/sessions/${encodeURIComponent(slug)}/public${query}`);
    if (!res.ok) {
      sessionTitle.textContent = 'Sesi tidak ditemukan';
      qrUrlBar.textContent = 'Buka halaman Admin untuk membuat atau memilih sesi.';
      return;
    }

    const data = await res.json();
    document.title = `QR · ${data.session.title}`;
    sessionTitle.textContent = data.session.title;
    activeQuestionId = data.session.active_question_id ?? null;
    if (qrQuestionPrompt) {
      const prompt = data.session.active_question_prompt || '';
      qrQuestionPrompt.textContent = prompt;
      qrQuestionPrompt.classList.toggle('hidden', !prompt);
    }
    qrBigFrame.innerHTML = data.qrSvg;
    qrUrlBar.textContent = data.formUrl;
    updateCount((data.complaints || []).length);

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
        if (data.formUrl.startsWith(item.url)) opt.selected = true;
        lanSelect.appendChild(opt);
      });
      lanRow.classList.remove('hidden');
    } else {
      lanRow.classList.add('hidden');
    }
  }

  themeBtn.addEventListener('click', () => {
    const next = htmlEl.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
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
  });

  lanSelect.addEventListener('change', () => {
    activeBaseUrl = lanSelect.value;
    localStorage.setItem('suararapat_base_url', activeBaseUrl);
    loadSession(activeBaseUrl);
  });

  const socket = io();
  socket.on('connect', () => socket.emit('join:display', slug));
  socket.on('display:complaint:new', (item) => {
    if ((item.question_id ?? null) === activeQuestionId) {
      updateCount(count + 1);
    }
  });
  socket.on('display:complaint:removed', () => loadSession(activeBaseUrl));
  socket.on('display:session:updated', (s) => {
    sessionTitle.textContent = s.title;
  });
  socket.on('session:question:changed', () => loadSession(activeBaseUrl));

  loadSession(activeBaseUrl);
})();
