(() => {
  const loginView = document.getElementById('loginView');
  const dashboardView = document.getElementById('dashboardView');
  const loginForm = document.getElementById('loginForm');
  const loginUsername = document.getElementById('loginUsername');
  const loginPassword = document.getElementById('loginPassword');
  const loginError = document.getElementById('loginError');
  const loginBtn = document.getElementById('loginBtn');
  const adminUsernameEl = document.getElementById('adminUsername');
  const logoutBtn = document.getElementById('logoutBtn');

  const sessionListEl = document.getElementById('sessionList');
  const noSessionSelected = document.getElementById('noSessionSelected');
  const sessionWorkspace = document.getElementById('sessionWorkspace');
  const activeSessionTitle = document.getElementById('activeSessionTitle');
  const activeFormUrl = document.getElementById('activeFormUrl');
  const copyFormUrlBtn = document.getElementById('copyFormUrlBtn');
  const openQrPageLink = document.getElementById('openQrPageLink');
  const openDisplayLink = document.getElementById('openDisplayLink');
  const openFormLink = document.getElementById('openFormLink');
  const downloadQrLink = document.getElementById('downloadQrLink');
  const exportCsvLink = document.getElementById('exportCsvLink');
  const deleteSessionBtn = document.getElementById('deleteSessionBtn');
  const qrInlineBox = document.getElementById('qrInlineBox');
  const baseUrlInput = document.getElementById('baseUrlInput');
  const applyBaseUrlBtn = document.getElementById('applyBaseUrlBtn');
  const lanChips = document.getElementById('lanChips');
  const toggleOpen = document.getElementById('toggleOpen');
  const toggleOpenLabel = document.getElementById('toggleOpenLabel');
  const toggleAutoPublish = document.getElementById('toggleAutoPublish');
  const toggleAutoPublishLabel = document.getElementById('toggleAutoPublishLabel');

  const kpiTotal = document.getElementById('kpiTotal');
  const kpiPublished = document.getElementById('kpiPublished');
  const kpiPending = document.getElementById('kpiPending');
  const kpiHidden = document.getElementById('kpiHidden');
  const kpiResolved = document.getElementById('kpiResolved');

  const searchInput = document.getElementById('searchInput');
  const filterScreenStatus = document.getElementById('filterScreenStatus');
  const filterFollowup = document.getElementById('filterFollowup');
  const complaintListEl = document.getElementById('complaintList');

  const newSessionModal = document.getElementById('newSessionModal');
  const openNewSessionBtn = document.getElementById('openNewSessionBtn');
  const newSessionForm = document.getElementById('newSessionForm');
  const newSessionTitle = document.getElementById('newSessionTitle');
  const newSessionSlug = document.getElementById('newSessionSlug');
  const newSessionAutoPublish = document.getElementById('newSessionAutoPublish');
  const newSessionError = document.getElementById('newSessionError');

  const passwordModal = document.getElementById('passwordModal');
  const openPasswordModalBtn = document.getElementById('openPasswordModalBtn');
  const passwordForm = document.getElementById('passwordForm');
  const currentPassword = document.getElementById('currentPassword');
  const newPassword = document.getElementById('newPassword');
  const passwordError = document.getElementById('passwordError');

  const confirmDeleteModal = document.getElementById('confirmDeleteModal');
  const confirmDeleteTitle = document.getElementById('confirmDeleteTitle');
  const confirmDeleteText = document.getElementById('confirmDeleteText');
  const confirmDeleteBtn = document.getElementById('confirmDeleteBtn');

  const toastEl = document.getElementById('toast');

  let socket = null;
  let sessions = [];
  let activeSessionId = null;
  let complaints = [];
  let baseUrl = '';
  let availableLanUrls = [];
  let toastTimer = null;
  let pendingDeleteAction = null;

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2800);
  }

  function formatDateTime(utcStr) {
    if (!utcStr) return '';
    const iso = utcStr.includes('T') ? utcStr : `${utcStr.replace(' ', 'T')}Z`;
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return utcStr;
    return dt.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    if (res.status === 401 && !url.endsWith('/login')) {
      showLogin();
      throw new Error('Unauthorized');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Permintaan gagal diproses.');
    }
    return data;
  }

  function showLogin() {
    if (socket) {
      socket.disconnect();
      socket = null;
    }
    dashboardView.classList.add('hidden');
    loginView.classList.remove('hidden');
    loginUsername.focus();
  }

  function showDashboard(username) {
    adminUsernameEl.textContent = username;
    loginView.classList.add('hidden');
    dashboardView.classList.remove('hidden');
    connectSocket();
    loadSessions();
  }

  function connectSocket() {
    if (socket) socket.disconnect();
    socket = io();

    socket.on('connect', () => {
      const current = getActiveSession();
      if (current) {
        socket.emit('join:admin', current.slug);
      }
    });

    socket.on('admin:complaint:new', (record) => {
      if (record.session_id !== activeSessionId) return;
      if (!complaints.some((c) => c.id === record.id)) {
        complaints.unshift(record);
        renderComplaints();
        updateSessionCountsLocal();
        showToast(`Masukan baru dari ${record.reporter_name}`);
      }
    });

    socket.on('admin:complaint:updated', (record) => {
      if (record.session_id !== activeSessionId) return;
      const idx = complaints.findIndex((c) => c.id === record.id);
      if (idx !== -1) {
        complaints[idx] = record;
      } else {
        complaints.unshift(record);
      }
      renderComplaints();
      updateSessionCountsLocal();
    });

    socket.on('admin:complaint:highlighted', ({ highlightedId, complaint }) => {
      if (complaint && complaint.session_id !== activeSessionId) return;
      complaints = complaints.map((c) => ({
        ...c,
        is_highlighted: c.id === highlightedId ? 1 : 0,
        status: c.id === highlightedId ? 'published' : c.status,
      }));
      renderComplaints();
      updateSessionCountsLocal();
    });

    socket.on('admin:session:updated', (updated) => {
      sessions = sessions.map((s) => (s.id === updated.id ? { ...s, ...updated } : s));
      renderSessionList();
      if (updated.id === activeSessionId) {
        renderActiveSessionHeader(getActiveSession());
      }
    });

    socket.on('admin:complaint:deleted', ({ id, session_id }) => {
      if (session_id !== activeSessionId) return;
      complaints = complaints.filter((c) => c.id !== id);
      renderComplaints();
      updateSessionCountsLocal();
    });
  }

  function getActiveSession() {
    return sessions.find((s) => s.id === activeSessionId) || null;
  }

  function updateSessionCountsLocal() {
    const s = getActiveSession();
    if (!s) return;
    s.total_complaints = complaints.length;
    s.published_count = complaints.filter((c) => c.status === 'published').length;
    s.pending_count = complaints.filter((c) => c.status === 'pending').length;
    s.hidden_count = complaints.filter((c) => c.status === 'hidden').length;
    renderSessionList();
  }

  async function loadSessions(selectId = null) {
    try {
      const data = await api('/api/admin/sessions');
      sessions = data.sessions || [];
      const savedBase = localStorage.getItem('suararapat_base_url');
      availableLanUrls = Array.isArray(data.lanUrls) ? data.lanUrls : [];
      baseUrl = savedBase || data.defaultBaseUrl || window.location.origin;
      baseUrlInput.value = baseUrl;
      renderLanChips();

      if (selectId && sessions.some((s) => s.id === selectId)) {
        activeSessionId = selectId;
      } else if (!activeSessionId || !sessions.some((s) => s.id === activeSessionId)) {
        activeSessionId = sessions[0]?.id ?? null;
      }

      renderSessionList();
      if (activeSessionId) {
        await selectSession(activeSessionId);
      } else {
        sessionWorkspace.classList.add('hidden');
        noSessionSelected.classList.remove('hidden');
      }
    } catch (err) {
      if (err.message !== 'Unauthorized') showToast(err.message);
    }
  }

  function renderSessionList() {
    sessionListEl.innerHTML = '';
    if (sessions.length === 0) {
      const empty = document.createElement('p');
      empty.style.cssText = 'font-size:0.84rem;color:var(--ink-muted);padding:8px 6px;';
      empty.textContent = 'Belum ada sesi rapat.';
      sessionListEl.appendChild(empty);
      return;
    }

    for (const s of sessions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `session-item${s.id === activeSessionId ? ' active' : ''}`;

      const titleRow = document.createElement('div');
      titleRow.className = 'session-item-title';

      const titleSpan = document.createElement('span');
      titleSpan.textContent = s.title;

      const statusBadge = document.createElement('span');
      statusBadge.className = `badge ${s.is_open ? 'badge-success' : 'badge-neutral'}`;
      statusBadge.textContent = s.is_open ? 'Aktif' : 'Tutup';

      titleRow.append(titleSpan, statusBadge);

      const metaRow = document.createElement('div');
      metaRow.className = 'session-item-meta';
      const pendingNote = s.pending_count > 0 ? ` · ${s.pending_count} menunggu` : '';
      metaRow.textContent = `${s.total_complaints} masuk${pendingNote}`;

      btn.append(titleRow, metaRow);
      btn.addEventListener('click', () => selectSession(s.id));
      sessionListEl.appendChild(btn);
    }
  }

  function renderLanChips() {
    lanChips.innerHTML = '';
    const currentOrigin = window.location.origin;
    const options = [
      {
        label: `URL Sekarang: ${currentOrigin.replace(/^https?:\/\//, '')}`,
        url: currentOrigin,
        toast: 'QR diperbarui ke URL yang digunakan sekarang',
      },
      ...availableLanUrls
        .filter((item) => item.url !== currentOrigin)
        .map((item) => ({
          label: `${item.interface}: ${item.url.replace(/^https?:\/\//, '')}`,
          url: item.url,
          toast: `QR diperbarui ke ${item.interface}`,
        })),
    ];

    lanChips.classList.remove('hidden');
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `lan-chip${opt.url === baseUrl ? ' active' : ''}`;
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        baseUrl = opt.url;
        baseUrlInput.value = baseUrl;
        localStorage.setItem('suararapat_base_url', baseUrl);
        renderLanChips();
        renderActiveSessionHeader(getActiveSession());
        showToast(opt.toast);
      });
      lanChips.appendChild(btn);
    }
  }

  async function refreshInlineQr(session) {
    if (!session) return;
    try {
      const res = await fetch(
        `/api/sessions/${encodeURIComponent(session.slug)}/qr?format=svg&baseUrl=${encodeURIComponent(baseUrl)}`
      );
      if (res.ok) {
        qrInlineBox.innerHTML = await res.text();
      }
    } catch {
      qrInlineBox.textContent = 'Gagal memuat QR';
    }
  }

  function renderActiveSessionHeader(session) {
    if (!session) return;
    activeSessionTitle.textContent = session.title;
    const formUrl = `${baseUrl}/s/${encodeURIComponent(session.slug)}`;
    activeFormUrl.textContent = formUrl;
    openFormLink.href = `/s/${encodeURIComponent(session.slug)}`;
    openQrPageLink.href = `/qr/${encodeURIComponent(session.slug)}`;
    openDisplayLink.href = `/display/${encodeURIComponent(session.slug)}`;
    downloadQrLink.href = `/api/sessions/${encodeURIComponent(session.slug)}/qr?format=png&download=1&baseUrl=${encodeURIComponent(baseUrl)}`;
    exportCsvLink.href = `/api/admin/sessions/${session.id}/export.csv`;

    toggleOpen.checked = Boolean(session.is_open);
    toggleOpenLabel.textContent = session.is_open ? 'Form Dibuka' : 'Form Ditutup';

    toggleAutoPublish.checked = Boolean(session.auto_publish);
    toggleAutoPublishLabel.textContent = session.auto_publish
      ? 'Langsung Tampil di Layar'
      : 'Moderasi Admin';

    refreshInlineQr(session);
  }

  async function selectSession(sessionId) {
    activeSessionId = sessionId;
    renderSessionList();
    noSessionSelected.classList.add('hidden');
    sessionWorkspace.classList.remove('hidden');

    try {
      const data = await api(`/api/admin/sessions/${sessionId}/complaints`);
      const updatedSession = data.session;
      sessions = sessions.map((s) =>
        s.id === updatedSession.id ? { ...s, ...updatedSession } : s
      );
      complaints = data.complaints || [];
      renderActiveSessionHeader(getActiveSession());
      renderComplaints();
      updateSessionCountsLocal();

      if (socket && socket.connected) {
        socket.emit('join:admin', updatedSession.slug);
      }
    } catch (err) {
      if (err.message !== 'Unauthorized') showToast(err.message);
    }
  }

  function updateKpis() {
    kpiTotal.textContent = String(complaints.length);
    kpiPublished.textContent = String(
      complaints.filter((c) => c.status === 'published').length
    );
    kpiPending.textContent = String(
      complaints.filter((c) => c.status === 'pending').length
    );
    kpiHidden.textContent = String(
      complaints.filter((c) => c.status === 'hidden').length
    );
    kpiResolved.textContent = String(
      complaints.filter((c) => c.followup_status === 'selesai').length
    );
  }

  function getFilteredComplaints() {
    const q = searchInput.value.trim().toLowerCase();
    const screenVal = filterScreenStatus.value;
    const followupVal = filterFollowup.value;

    return complaints.filter((c) => {
      if (screenVal !== 'all' && c.status !== screenVal) return false;
      if (followupVal !== 'all' && c.followup_status !== followupVal) return false;
      if (q) {
        const hay = `${c.content} ${c.reporter_name} ${c.department} ${c.internal_notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function screenStatusBadge(status) {
    if (status === 'published') return { cls: 'badge-success', text: 'Tayang' };
    if (status === 'pending') return { cls: 'badge-warning', text: 'Menunggu' };
    return { cls: 'badge-neutral', text: 'Disembunyikan' };
  }

  function renderComplaints() {
    updateKpis();
    const items = getFilteredComplaints();
    complaintListEl.innerHTML = '';

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent =
        complaints.length === 0
          ? 'Belum ada masukan pada sesi ini. Klik "Tampilkan QR" atau "Buka Layar Proyektor" agar peserta bisa scan.'
          : 'Tidak ada masukan yang cocok dengan filter.';
      complaintListEl.appendChild(empty);
      return;
    }

    for (const item of items) {
      const card = document.createElement('article');
      card.className = `admin-complaint-card${
        item.status === 'pending' ? ' is-pending' : ''
      }${item.status === 'hidden' ? ' is-hidden' : ''}${
        item.is_highlighted ? ' is-highlighted' : ''
      }`;

      const top = document.createElement('div');
      top.className = 'ac-top';

      const badges = document.createElement('div');
      badges.className = 'ac-badges';

      const idPill = document.createElement('span');
      idPill.className = 'identity-pill';
      const deptPart = item.department ? ` · ${item.department}` : '';
      idPill.textContent = `${item.reporter_name}${deptPart}`;

      const sInfo = screenStatusBadge(item.status);
      const statusEl = document.createElement('span');
      statusEl.className = `badge ${sInfo.cls}`;
      statusEl.textContent = sInfo.text;

      badges.append(idPill, statusEl);

      if (item.is_highlighted) {
        const spotBadge = document.createElement('span');
        spotBadge.className = 'badge badge-info';
        spotBadge.textContent = 'Disorot';
        badges.appendChild(spotBadge);
      }

      const timeEl = document.createElement('span');
      timeEl.className = 'ac-time';
      timeEl.textContent = formatDateTime(item.created_at);

      top.append(badges, timeEl);

      const bodyP = document.createElement('p');
      bodyP.className = 'ac-content';
      bodyP.textContent = item.content;

      const foot = document.createElement('div');
      foot.className = 'ac-footer';

      const screenActions = document.createElement('div');
      screenActions.className = 'ac-screen-actions';

      if (item.status !== 'published') {
        const approveBtn = document.createElement('button');
        approveBtn.type = 'button';
        approveBtn.className = 'btn btn-primary btn-sm';
        approveBtn.textContent =
          item.status === 'pending' ? 'Approve & Tayangkan' : 'Tampilkan Lagi';
        approveBtn.addEventListener('click', () =>
          setVisibility(item.id, 'published')
        );
        screenActions.appendChild(approveBtn);
      }

      if (item.status === 'published') {
        const spotBtn = document.createElement('button');
        spotBtn.type = 'button';
        spotBtn.className = 'btn btn-secondary btn-sm';
        spotBtn.textContent = item.is_highlighted ? 'Tutup Sorotan' : 'Sorot di Layar';
        spotBtn.addEventListener('click', () =>
          setHighlight(item.id, !item.is_highlighted)
        );

        const hideBtn = document.createElement('button');
        hideBtn.type = 'button';
        hideBtn.className = 'btn btn-danger btn-sm';
        hideBtn.textContent = 'Sembunyikan';
        hideBtn.addEventListener('click', () => setVisibility(item.id, 'hidden'));

        screenActions.append(spotBtn, hideBtn);
      } else if (item.status === 'pending') {
        const rejectBtn = document.createElement('button');
        rejectBtn.type = 'button';
        rejectBtn.className = 'btn btn-secondary btn-sm';
        rejectBtn.textContent = 'Simpan Internal Saja';
        rejectBtn.addEventListener('click', () => setVisibility(item.id, 'hidden'));
        screenActions.appendChild(rejectBtn);
      }

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn btn-danger btn-sm';
      deleteBtn.textContent = 'Hapus';
      deleteBtn.addEventListener('click', () => confirmDeleteComplaint(item));
      screenActions.appendChild(deleteBtn);

      const followupWrap = document.createElement('div');
      followupWrap.className = 'ac-followup';

      const followupSelect = document.createElement('select');
      followupSelect.setAttribute('aria-label', 'Status tindak lanjut');
      [
        { value: 'baru', label: 'Baru' },
        { value: 'diproses', label: 'Diproses' },
        { value: 'selesai', label: 'Selesai' },
      ].forEach((optInfo) => {
        const opt = document.createElement('option');
        opt.value = optInfo.value;
        opt.textContent = optInfo.label;
        if (item.followup_status === optInfo.value) opt.selected = true;
        followupSelect.appendChild(opt);
      });

      const notesInput = document.createElement('input');
      notesInput.type = 'text';
      notesInput.className = 'ac-notes-input';
      notesInput.placeholder = 'Catatan tindak lanjut…';
      notesInput.value = item.internal_notes || '';

      const saveNoteBtn = document.createElement('button');
      saveNoteBtn.type = 'button';
      saveNoteBtn.className = 'btn btn-secondary btn-sm';
      saveNoteBtn.textContent = 'Simpan';

      const saveFollowup = async () => {
        try {
          saveNoteBtn.disabled = true;
          await api(`/api/admin/complaints/${item.id}/followup`, {
            method: 'PATCH',
            body: JSON.stringify({
              followup_status: followupSelect.value,
              internal_notes: notesInput.value,
            }),
          });
          showToast('Tindak lanjut tersimpan.');
        } catch (err) {
          showToast(err.message);
        } finally {
          saveNoteBtn.disabled = false;
        }
      };

      followupSelect.addEventListener('change', saveFollowup);
      saveNoteBtn.addEventListener('click', saveFollowup);
      notesInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          saveFollowup();
        }
      });

      followupWrap.append(followupSelect, notesInput, saveNoteBtn);
      foot.append(screenActions, followupWrap);

      card.append(top, bodyP, foot);
      complaintListEl.appendChild(card);
    }
  }

  async function setVisibility(complaintId, status) {
    try {
      await api(`/api/admin/complaints/${complaintId}/visibility`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      showToast(
        status === 'published'
          ? 'Ditampilkan ke layar.'
          : 'Disembunyikan dari layar.'
      );
    } catch (err) {
      showToast(err.message);
    }
  }

  async function setHighlight(complaintId, highlighted) {
    try {
      await api(`/api/admin/complaints/${complaintId}/highlight`, {
        method: 'PATCH',
        body: JSON.stringify({ highlighted }),
      });
      showToast(highlighted ? 'Disorot di layar proyektor.' : 'Sorotan ditutup.');
    } catch (err) {
      showToast(err.message);
    }
  }

  function openConfirmDelete({ title, message, onConfirm }) {
    confirmDeleteTitle.textContent = title;
    confirmDeleteText.textContent = message;
    pendingDeleteAction = onConfirm;
    confirmDeleteBtn.disabled = false;
    confirmDeleteBtn.textContent = 'Hapus Permanen';
    confirmDeleteModal.showModal();
  }

  function confirmDeleteComplaint(item) {
    const preview =
      item.content.length > 70 ? `${item.content.slice(0, 70)}…` : item.content;
    openConfirmDelete({
      title: 'Hapus Saran Ini?',
      message: `Saran dari ${item.reporter_name} ("${preview}") akan dihapus permanen dari database dan langsung hilang dari layar.`,
      onConfirm: async () => {
        await api(`/api/admin/complaints/${item.id}`, { method: 'DELETE' });
        complaints = complaints.filter((c) => c.id !== item.id);
        renderComplaints();
        updateSessionCountsLocal();
        showToast('Saran berhasil dihapus.');
      },
    });
  }

  deleteSessionBtn.addEventListener('click', () => {
    const s = getActiveSession();
    if (!s) return;
    openConfirmDelete({
      title: `Hapus Sesi "${s.title}"?`,
      message: `Seluruh saran (${s.total_complaints} data) di dalam sesi ini akan ikut terhapus permanen dan tidak bisa dikembalikan.`,
      onConfirm: async () => {
        await api(`/api/admin/sessions/${s.id}`, { method: 'DELETE' });
        showToast(`Sesi "${s.title}" berhasil dihapus.`);
        activeSessionId = null;
        await loadSessions();
      },
    });
  });

  confirmDeleteBtn.addEventListener('click', async () => {
    if (!pendingDeleteAction) return;
    confirmDeleteBtn.disabled = true;
    confirmDeleteBtn.textContent = 'Menghapus…';
    try {
      await pendingDeleteAction();
      confirmDeleteModal.close();
      pendingDeleteAction = null;
    } catch (err) {
      showToast(err.message);
      confirmDeleteBtn.disabled = false;
      confirmDeleteBtn.textContent = 'Hapus Permanen';
    }
  });

  async function copyFormLink() {
    const text = activeFormUrl.textContent;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Link form disalin.');
    } catch {
      showToast('Salin link secara manual dari alamat yang tampil.');
    }
  }

  // Event Listeners
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.classList.add('hidden');
    loginBtn.disabled = true;

    try {
      const data = await api('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({
          username: loginUsername.value.trim(),
          password: loginPassword.value,
        }),
      });
      loginPassword.value = '';
      showDashboard(data.username);
    } catch (err) {
      loginError.textContent = err.message;
      loginError.classList.remove('hidden');
    } finally {
      loginBtn.disabled = false;
    }
  });

  logoutBtn.addEventListener('click', async () => {
    await fetch('/api/admin/logout', { method: 'POST' });
    showLogin();
  });

  toggleOpen.addEventListener('change', async () => {
    const s = getActiveSession();
    if (!s) return;
    try {
      const data = await api(`/api/admin/sessions/${s.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_open: toggleOpen.checked }),
      });
      sessions = sessions.map((item) =>
        item.id === s.id ? { ...item, ...data.session } : item
      );
      renderActiveSessionHeader(getActiveSession());
      renderSessionList();
      showToast(toggleOpen.checked ? 'Form dibuka.' : 'Form ditutup.');
    } catch (err) {
      toggleOpen.checked = !toggleOpen.checked;
      showToast(err.message);
    }
  });

  toggleAutoPublish.addEventListener('change', async () => {
    const s = getActiveSession();
    if (!s) return;
    try {
      const data = await api(`/api/admin/sessions/${s.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ auto_publish: toggleAutoPublish.checked }),
      });
      sessions = sessions.map((item) =>
        item.id === s.id ? { ...item, ...data.session } : item
      );
      renderActiveSessionHeader(getActiveSession());
      showToast(
        toggleAutoPublish.checked
          ? 'Mode langsung tampil aktif.'
          : 'Mode moderasi admin aktif.'
      );
    } catch (err) {
      toggleAutoPublish.checked = !toggleAutoPublish.checked;
      showToast(err.message);
    }
  });

  function applyCustomBaseUrl() {
    const raw = baseUrlInput.value.trim().replace(/\/+$/, '');
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Protocol');
      }
      baseUrl = `${parsed.protocol}//${parsed.host}`;
      baseUrlInput.value = baseUrl;
      localStorage.setItem('suararapat_base_url', baseUrl);
      renderLanChips();
      renderActiveSessionHeader(getActiveSession());
      showToast('Link & QR Code berhasil di-generate ulang.');
    } catch {
      showToast('Masukkan alamat valid, contoh: http://192.168.10.111:3000');
    }
  }

  applyBaseUrlBtn.addEventListener('click', applyCustomBaseUrl);
  baseUrlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyCustomBaseUrl();
    }
  });

  copyFormUrlBtn.addEventListener('click', copyFormLink);

  [searchInput, filterScreenStatus, filterFollowup].forEach((el) => {
    el.addEventListener('input', renderComplaints);
    el.addEventListener('change', renderComplaints);
  });

  // Native Dialog close handlers (tombol tutup & klik backdrop)
  document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.closeDialog)?.close();
    });
  });

  [newSessionModal, passwordModal, confirmDeleteModal].forEach((dlg) => {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
  });

  openNewSessionBtn.addEventListener('click', () => {
    newSessionForm.reset();
    newSessionAutoPublish.checked = true;
    newSessionError.classList.add('hidden');
    newSessionModal.showModal();
    newSessionTitle.focus();
  });

  newSessionForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    newSessionError.classList.add('hidden');
    try {
      const data = await api('/api/admin/sessions', {
        method: 'POST',
        body: JSON.stringify({
          title: newSessionTitle.value.trim(),
          slug: newSessionSlug.value.trim(),
          auto_publish: newSessionAutoPublish.checked,
        }),
      });
      newSessionModal.close();
      showToast(`Sesi "${data.session.title}" dibuat.`);
      await loadSessions(data.session.id);
    } catch (err) {
      newSessionError.textContent = err.message;
      newSessionError.classList.remove('hidden');
    }
  });

  openPasswordModalBtn.addEventListener('click', () => {
    passwordForm.reset();
    passwordError.classList.add('hidden');
    passwordModal.showModal();
    currentPassword.focus();
  });

  passwordForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    passwordError.classList.add('hidden');
    try {
      await api('/api/admin/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: currentPassword.value,
          new_password: newPassword.value,
        }),
      });
      passwordModal.close();
      showToast('Password diperbarui.');
    } catch (err) {
      passwordError.textContent = err.message;
      passwordError.classList.remove('hidden');
    }
  });

  (async () => {
    try {
      const res = await fetch('/api/admin/me');
      if (res.ok) {
        const data = await res.json();
        showDashboard(data.username);
        return;
      }
    } catch {
      // Abaikan
    }
    showLogin();
  })();
})();
