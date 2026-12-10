(() => {
  const pathParts = window.location.pathname.split('/').filter(Boolean);
  const slug = decodeURIComponent(pathParts[1] || 'general-meeting');

  const CLIENT_ID_KEY = 'suararapat_client_id';
  let clientId = localStorage.getItem(CLIENT_ID_KEY);
  if (!clientId) {
    clientId =
      (window.crypto?.randomUUID && window.crypto.randomUUID()) ||
      `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(CLIENT_ID_KEY, clientId);
  }

  const loadingCard = document.getElementById('loadingCard');
  const notFoundCard = document.getElementById('notFoundCard');
  const mainCard = document.getElementById('mainCard');
  const sessionTitle = document.getElementById('sessionTitle');
  const activeQuestionBox = document.getElementById('activeQuestionBox');
  const activeQuestionText = document.getElementById('activeQuestionText');
  const contentFieldLabel = document.getElementById('contentFieldLabel');
  const closedBanner = document.getElementById('closedBanner');
  const form = document.getElementById('complaintForm');
  const nameInput = document.getElementById('reporterName');
  const deptInput = document.getElementById('department');
  const contentInput = document.getElementById('content');
  const charCount = document.getElementById('charCount');
  const formError = document.getElementById('formError');
  const submitBtn = document.getElementById('submitBtn');
  const successState = document.getElementById('successState');
  const successMessage = document.getElementById('successMessage');
  const sendAnotherBtn = document.getElementById('sendAnotherBtn');
  const resetIdentityBtn = document.getElementById('resetIdentityBtn');

  let currentSession = null;
  let lastQuestionId = undefined;

  // Pulihkan nama & divisi selama tab sesi ini masih dibuka agar pindah pertanyaan tidak perlu ketik ulang
  nameInput.value = sessionStorage.getItem('suararapat_name') || '';
  deptInput.value = sessionStorage.getItem('suararapat_dept') || '';

  function showError(msg) {
    formError.textContent = msg;
    formError.classList.remove('hidden');
  }

  function clearError() {
    formError.textContent = '';
    formError.classList.add('hidden');
  }

  function getSubmitLabel() {
    return currentSession?.active_question_id ? 'Kirim Jawaban' : 'Kirim Masukan';
  }

  function updateSessionState(session) {
    const prevQuestionId = lastQuestionId;
    currentSession = session;
    lastQuestionId = session.active_question_id ?? null;

    document.title = session.title;
    sessionTitle.textContent = session.title;

    const hasQuestion = Boolean(session.active_question_id && session.active_question_prompt);
    activeQuestionBox.classList.toggle('hidden', !hasQuestion);
    activeQuestionText.textContent = hasQuestion ? session.active_question_prompt : '';

    contentFieldLabel.textContent = hasQuestion ? 'Jawaban Anda' : 'Masukan / Keluhan';
    contentInput.placeholder = hasQuestion
      ? 'Tulis jawaban Anda di sini…'
      : 'Tulis masukan atau keluhan Anda…';
    if (!submitBtn.disabled) {
      submitBtn.textContent = getSubmitLabel();
    }
    sendAnotherBtn.textContent = hasQuestion ? 'Kirim Jawaban Lain' : 'Kirim Masukan Lain';

    // Jika pertanyaan baru dimunculkan saat user sedang di layar sukses, otomatis buka form lagi
    const questionJustChanged =
      prevQuestionId !== undefined && prevQuestionId !== lastQuestionId;
    if (questionJustChanged && session.is_open && !successState.classList.contains('hidden')) {
      clearError();
      successState.classList.add('hidden');
      form.classList.remove('hidden');
    }

    if (session.is_open) {
      closedBanner.classList.add('hidden');
      if (successState.classList.contains('hidden')) {
        form.classList.remove('hidden');
      }
    } else {
      closedBanner.classList.remove('hidden');
      form.classList.add('hidden');
      successState.classList.add('hidden');
    }
  }

  async function init() {
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(slug)}/public`);
      loadingCard.classList.add('hidden');

      if (!res.ok) {
        notFoundCard.classList.remove('hidden');
        return;
      }

      const data = await res.json();
      updateSessionState(data.session);
      mainCard.classList.remove('hidden');
    } catch {
      loadingCard.classList.add('hidden');
      notFoundCard.classList.remove('hidden');
    }
  }

  contentInput.addEventListener('input', () => {
    const len = contentInput.value.length;
    charCount.textContent = `${len} / 1000`;
    charCount.classList.toggle('near-limit', len >= 850);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError();

    const reporter_name = nameInput.value.trim();
    const department = deptInput.value.trim();
    const content = contentInput.value.trim();

    if (reporter_name.length < 2) {
      showError('Isi nama Anda terlebih dahulu (minimal 2 karakter).');
      nameInput.focus();
      return;
    }
    if (content.length < 2) {
      showError('Tulis jawaban atau masukan minimal 2 karakter.');
      contentInput.focus();
      return;
    }

    sessionStorage.setItem('suararapat_name', reporter_name);
    sessionStorage.setItem('suararapat_dept', department);

    submitBtn.disabled = true;
    submitBtn.textContent = 'Mengirim…';

    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(slug)}/complaints`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-client-id': clientId,
        },
        body: JSON.stringify({
          reporter_name,
          department,
          content,
          question_id: currentSession?.active_question_id ?? null,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showError(data.error || 'Gagal mengirim masukan. Coba lagi.');
        return;
      }

      contentInput.value = '';
      charCount.textContent = '0 / 1000';
      charCount.classList.remove('near-limit');
      successMessage.textContent =
        data.message || 'Jawaban Anda sudah terkirim secara anonim.';

      form.classList.add('hidden');
      successState.classList.remove('hidden');
    } catch {
      showError('Koneksi terputus. Pastikan terhubung ke jaringan ruangan.');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = getSubmitLabel();
    }
  });

  sendAnotherBtn.addEventListener('click', () => {
    clearError();
    successState.classList.add('hidden');
    if (currentSession?.is_open) {
      form.classList.remove('hidden');
      contentInput.focus();
    }
  });

  resetIdentityBtn.addEventListener('click', () => {
    nameInput.value = '';
    deptInput.value = '';
    contentInput.value = '';
    sessionStorage.removeItem('suararapat_name');
    sessionStorage.removeItem('suararapat_dept');
    charCount.textContent = '0 / 1000';
    clearError();
    successState.classList.add('hidden');
    if (currentSession?.is_open) {
      form.classList.remove('hidden');
      nameInput.focus();
    }
  });

  if (typeof window.io === 'function') {
    const socket = window.io();
    socket.on('connect', () => socket.emit('join:participant', slug));
    socket.on('session:question:changed', ({ session }) => {
      if (session) updateSessionState(session);
    });
    socket.on('display:session:updated', (session) => {
      if (session) updateSessionState(session);
    });
  }

  init();
})();
