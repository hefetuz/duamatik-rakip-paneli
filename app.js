(() => {
  'use strict';

  const STORAGE_KEY = 'duamatik-creative-vault-v1';
  const SEED_URLS = [
    'https://www.instagram.com/reel/Df7oQg2zGAy/',
    'https://www.instagram.com/reel/DHl11uSRXSz/',
    'https://www.instagram.com/reel/DD0YZu9RLtY/',
    'https://www.instagram.com/reel/C7kLd1xx7y3/',
    'https://www.instagram.com/reel/DUjto-VDAKd/',
    'https://www.instagram.com/reel/DUbZns0DzGP/',
    'https://www.instagram.com/reel/DUgzY-hD-bZ/'
  ];
  const STATUS_LABELS = { inbox: 'İncelenecek', analyzing: 'Analiz ediliyor', ready: 'Uyarlamaya hazır', tested: 'Test edildi' };
  const PLATFORM_LABELS = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok' };
  const $ = (selector) => document.querySelector(selector);
  let records = loadRecords();
  let currentView = 'all';
  let editingId = null;
  let favoriteDraft = false;
  let toastTimer = 0;

  function uid() { return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `v-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
  function today() { return new Date().toISOString().slice(0, 10); }
  function normalizeUrl(input) {
    let url;
    try { url = new URL(input.trim()); } catch { throw new Error('Geçerli bir video bağlantısı yapıştır.'); }
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Yalnızca web bağlantısı eklenebilir.');
    const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    let platform, canonical, externalId;
    if (host === 'instagram.com') {
      const match = url.pathname.match(/^\/(reel|p|tv)\/([A-Za-z0-9_-]+)\/?/);
      if (!match) throw new Error('Instagram Reel veya gönderi bağlantısı gir.');
      platform = 'instagram'; externalId = match[2]; canonical = `https://www.instagram.com/${match[1]}/${externalId}/`;
    } else if (host === 'facebook.com' || host === 'fb.watch' || host === 'web.facebook.com') {
      platform = 'facebook';
      const reel = url.pathname.match(/^\/reel\/([A-Za-z0-9_-]+)/);
      const video = url.pathname.match(/\/videos\/(?:[^/]+\/)?([0-9]+)/);
      const watchId = url.searchParams.get('v');
      if (reel) { externalId = reel[1]; canonical = `https://www.facebook.com/reel/${externalId}/`; }
      else if (video) { externalId = video[1]; canonical = `https://www.facebook.com/watch/?v=${externalId}`; }
      else if (watchId && /^\d+$/.test(watchId)) { externalId = watchId; canonical = `https://www.facebook.com/watch/?v=${externalId}`; }
      else if (host === 'fb.watch') { externalId = url.pathname.replace(/^\/+|\/+$/g, ''); canonical = `https://fb.watch/${externalId}/`; }
      else throw new Error('Facebook video veya Reel bağlantısı gir.');
    } else if (host === 'tiktok.com' || host === 'vm.tiktok.com' || host === 'vt.tiktok.com') {
      platform = 'tiktok';
      const match = url.pathname.match(/^\/@([^/]+)\/video\/(\d+)/);
      if (match) { externalId = match[2]; canonical = `https://www.tiktok.com/@${match[1]}/video/${externalId}`; }
      else if (host !== 'tiktok.com') { externalId = url.pathname.replace(/^\/+|\/+$/g, ''); canonical = `https://${host}/${externalId}/`; }
      else throw new Error('TikTok video bağlantısı gir.');
    } else { throw new Error('Instagram, Facebook veya TikTok bağlantısı gir.'); }
    return { platform, canonical, externalId };
  }
  function makeRecord(rawUrl) {
    const data = normalizeUrl(rawUrl);
    return { id: uid(), url: data.canonical, platform: data.platform, externalId: data.externalId, title: `${PLATFORM_LABELS[data.platform]} videosu · ${data.externalId}`, brand: '', status: 'inbox', format: '', favorite: false, views: null, likes: null, comments: null, shares: null, measuredAt: '', publishedAt: '', hook: '', structure: '', adaptation: '', tags: [], addedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  }
  function sanitizeRecord(input) {
    const base = makeRecord(String(input.url || ''));
    const status = STATUS_LABELS[input.status] ? input.status : 'inbox';
    const cleanNumber = (value) => value === '' || value === null || value === undefined ? null : Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
    const text = (value, max) => String(value || '').slice(0, max);
    return { ...base, id: /^[A-Za-z0-9_-]{8,100}$/.test(String(input.id || '')) ? input.id : base.id, title: text(input.title, 100) || base.title, brand: text(input.brand, 80), status, format: text(input.format, 40), favorite: input.favorite === true, views: cleanNumber(input.views), likes: cleanNumber(input.likes), comments: cleanNumber(input.comments), shares: cleanNumber(input.shares), measuredAt: /^\d{4}-\d{2}-\d{2}$/.test(input.measuredAt || '') ? input.measuredAt : '', publishedAt: /^\d{4}-\d{2}-\d{2}$/.test(input.publishedAt || '') ? input.publishedAt : '', hook: text(input.hook, 500), structure: text(input.structure, 700), adaptation: text(input.adaptation, 700), tags: Array.isArray(input.tags) ? input.tags.map(tag => text(tag, 28)).filter(Boolean).slice(0, 12) : [], addedAt: !Number.isNaN(Date.parse(input.addedAt)) ? input.addedAt : base.addedAt, updatedAt: !Number.isNaN(Date.parse(input.updatedAt)) ? input.updatedAt : base.updatedAt };
  }
  function loadRecords() {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) {
      const initial = SEED_URLS.map(makeRecord);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
      return initial;
    }
    try {
      const parsed = JSON.parse(stored);
      return Array.isArray(parsed) ? parsed.map(sanitizeRecord).slice(0, 10000) : [];
    } catch { return []; }
  }
  function persist() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(records)); } catch { showToast('Cihaz depolaması dolu. JSON yedeğini indir.'); } render(); }
  function showToast(message) { const toast = $('#toast'); toast.textContent = message; toast.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 3200); }
  function formatNumber(value) { if (value === null || value === undefined) return '—'; return new Intl.NumberFormat('tr-TR', { notation: value >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value); }
  function escapeHtml(value) { return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]); }
  function interactionCount(record) { const metrics = [record.likes, record.comments, record.shares]; return metrics.some(x => x !== null) ? metrics.reduce((total, value) => total + (value || 0), 0) : null; }
  function filteredRecords() {
    const query = $('#searchInput').value.trim().toLocaleLowerCase('tr');
    const platform = $('#platformFilter').value;
    const status = $('#statusFilter').value;
    const filtered = records.filter(record => {
      if (currentView === 'favorites' && !record.favorite) return false;
      if (currentView === 'ready' && record.status !== 'ready') return false;
      if (PLATFORM_LABELS[currentView] && record.platform !== currentView) return false;
      if (platform !== 'all' && record.platform !== platform) return false;
      if (status !== 'all' && record.status !== status) return false;
      const haystack = [record.title, record.brand, record.hook, record.structure, record.adaptation, record.format, ...record.tags].join(' ').toLocaleLowerCase('tr');
      return !query || haystack.includes(query);
    });
    const sort = $('#sortSelect').value;
    filtered.sort((a, b) => sort === 'views' ? (b.views ?? -1) - (a.views ?? -1) || Date.parse(b.addedAt) - Date.parse(a.addedAt) : sort === 'engagement' ? (interactionCount(b) ?? -1) - (interactionCount(a) ?? -1) || Date.parse(b.addedAt) - Date.parse(a.addedAt) : sort === 'oldest' ? Date.parse(a.addedAt) - Date.parse(b.addedAt) : Date.parse(b.addedAt) - Date.parse(a.addedAt));
    return filtered;
  }
  function cardMarkup(record) {
    const title = escapeHtml(record.title);
    const brand = escapeHtml(record.brand || 'Rakip / hesap eklenmedi');
    const summary = escapeHtml(record.hook || record.adaptation || 'Hook ve Duamatik’e uyarlama fikrini ekle.');
    const tags = record.tags.slice(0, 2).map(tag => `<span class="tag">${escapeHtml(tag)}</span>`).join('');
    const interactions = interactionCount(record);
    return `<article class="video-card" data-id="${record.id}"><div class="card-cover ${record.platform}"><div class="cover-pattern"></div><div class="cover-top"><span class="platform-badge">${PLATFORM_LABELS[record.platform]}</span><span class="status-badge ${record.status}">${STATUS_LABELS[record.status]}</span></div><div class="cover-top"><span class="cover-id">${escapeHtml(record.externalId.slice(0, 5))}</span><button type="button" class="favorite-btn" data-favorite="${record.id}" aria-label="${record.favorite ? 'Favorilerden çıkar' : 'Favorilere ekle'}" aria-pressed="${record.favorite}">${record.favorite ? '★' : '☆'}</button></div></div><div class="card-content"><div class="card-kicker">${brand}${record.format ? ` · ${escapeHtml(record.format)}` : ''}</div><h3 class="card-title">${title}</h3><div class="card-summary">${summary}</div><div class="card-metrics"><div><strong>${formatNumber(record.views)}</strong><span>izlenme</span></div><div><strong>${formatNumber(interactions)}</strong><span>kayıtlı etkileşim</span></div>${record.measuredAt ? `<div><strong>${escapeHtml(record.measuredAt.split('-').reverse().join('.'))}</strong><span>ölçüm tarihi</span></div>` : ''}</div><div class="card-bottom"><div class="tag-list">${tags}</div><button type="button" class="card-open" data-edit="${record.id}">İncele &nbsp;↗</button></div></div></article>`;
  }
  function render() {
    const filtered = filteredRecords();
    $('#cards').innerHTML = filtered.map(cardMarkup).join('');
    $('#emptyState').hidden = filtered.length > 0;
    $('#resultCount').textContent = String(filtered.length);
    $('#totalCount').textContent = String(records.length);
    $('#measuredCount').textContent = String(records.filter(record => record.views !== null || interactionCount(record) !== null).length);
    $('#readyCount').textContent = String(records.filter(record => record.status === 'ready').length);
    $('#favoriteCount').textContent = String(records.filter(record => record.favorite).length);
    $('#navAllCount').textContent = String(records.length);
    $('#navFavoriteCount').textContent = String(records.filter(record => record.favorite).length);
    $('#navReadyCount').textContent = String(records.filter(record => record.status === 'ready').length);
    for (const platform of Object.keys(PLATFORM_LABELS)) $(`#nav${platform[0].toUpperCase()}${platform.slice(1)}Count`).textContent = String(records.filter(record => record.platform === platform).length);
    document.querySelectorAll('[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === currentView));
  }
  function populateForm(record) {
    const fields = { videoUrl: record?.url || '', videoTitle: record?.title || '', videoBrand: record?.brand || '', videoStatus: record?.status || 'inbox', videoFormat: record?.format || '', videoViews: record?.views ?? '', videoLikes: record?.likes ?? '', videoComments: record?.comments ?? '', videoShares: record?.shares ?? '', videoMeasuredAt: record?.measuredAt || '', videoPublishedAt: record?.publishedAt || '', videoHook: record?.hook || '', videoStructure: record?.structure || '', videoAdaptation: record?.adaptation || '', videoTags: record?.tags.join(', ') || '' };
    Object.entries(fields).forEach(([id, value]) => { $(`#${id}`).value = value; });
    favoriteDraft = Boolean(record?.favorite);
    updateFavoriteButton();
    $('#deleteBtn').hidden = !record;
    $('#dialogTitle').textContent = record ? 'Videoyu incele' : 'Video ekle';
    updatePreview(record?.url || '');
  }
  function updateFavoriteButton() { $('#favoriteToggle').textContent = favoriteDraft ? '★ Favorilerde' : '☆ Favorilere ekle'; $('#favoriteToggle').setAttribute('aria-pressed', String(favoriteDraft)); }
  function openEditor(id = null) { editingId = id; const record = records.find(item => item.id === id); populateForm(record); $('#editorDialog').showModal(); if (!record) $('#videoUrl').focus(); }
  function updatePreview(input) {
    let data; try { data = normalizeUrl(input); } catch { $('#previewPanel').hidden = true; $('#embedMount').replaceChildren(); return; }
    $('#previewPanel').hidden = false;
    $('#originalLink').href = data.canonical;
    const mount = $('#embedMount');
    mount.replaceChildren();
    const button = document.createElement('button'); button.className = 'outline-button'; button.type = 'button'; button.textContent = 'Gömülü oynatıcıyı yükle';
    button.addEventListener('click', () => {
      let src = '';
      if (data.platform === 'instagram') src = `${data.canonical}embed/`;
      if (data.platform === 'facebook') src = `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(data.canonical)}&show_text=false`;
      if (data.platform === 'tiktok' && /^\d+$/.test(data.externalId)) src = `https://www.tiktok.com/embed/v2/${data.externalId}`;
      if (!src) { window.open(data.canonical, '_blank', 'noopener,noreferrer'); return; }
      const frame = document.createElement('iframe'); frame.src = src; frame.title = `${PLATFORM_LABELS[data.platform]} video önizlemesi`; frame.loading = 'lazy'; frame.referrerPolicy = 'strict-origin-when-cross-origin'; frame.allow = 'encrypted-media; picture-in-picture'; frame.allowFullscreen = true;
      mount.replaceChildren(frame);
    });
    mount.append(button);
  }
  function saveForm(event) {
    event.preventDefault();
    const form = $('#videoForm'); if (!form.reportValidity()) return;
    let normalized; try { normalized = normalizeUrl($('#videoUrl').value); } catch (error) { $('#videoUrl').setCustomValidity(error.message); form.reportValidity(); return; }
    $('#videoUrl').setCustomValidity('');
    if (records.some(item => item.url === normalized.canonical && item.id !== editingId)) { showToast('Bu video zaten arşivde.'); return; }
    const previous = records.find(item => item.id === editingId);
    const input = { ...(previous || makeRecord(normalized.canonical)), url: normalized.canonical, title: $('#videoTitle').value.trim() || `${PLATFORM_LABELS[normalized.platform]} videosu · ${normalized.externalId}`, brand: $('#videoBrand').value.trim(), status: $('#videoStatus').value, format: $('#videoFormat').value, favorite: favoriteDraft, views: $('#videoViews').value, likes: $('#videoLikes').value, comments: $('#videoComments').value, shares: $('#videoShares').value, measuredAt: $('#videoMeasuredAt').value, publishedAt: $('#videoPublishedAt').value, hook: $('#videoHook').value.trim(), structure: $('#videoStructure').value.trim(), adaptation: $('#videoAdaptation').value.trim(), tags: $('#videoTags').value.split(',').map(tag => tag.trim()).filter(Boolean), updatedAt: new Date().toISOString() };
    const saved = sanitizeRecord(input);
    if ([saved.views, saved.likes, saved.comments, saved.shares].some(value => value !== null) && !saved.measuredAt) saved.measuredAt = today();
    if (previous) records = records.map(item => item.id === editingId ? saved : item); else records.unshift(saved);
    persist(); $('#editorDialog').close(); showToast(previous ? 'Video güncellendi.' : 'Video arşive eklendi.');
  }
  function addBulk(event) {
    event.preventDefault();
    const urls = $('#bulkUrls').value.split(/[\r\n]+/).map(line => line.trim()).filter(Boolean);
    let added = 0, skipped = 0;
    const known = new Set(records.map(record => record.url));
    for (const url of urls) { try { const record = makeRecord(url); if (known.has(record.url)) { skipped++; continue; } known.add(record.url); records.unshift(record); added++; } catch { skipped++; } }
    if (added) persist(); $('#bulkDialog').close(); $('#bulkUrls').value = ''; showToast(`${added} video eklendi${skipped ? `, ${skipped} satır atlandı` : ''}.`);
  }
  function exportData() {
    const payload = { app: 'duamatik-creative-vault', version: 1, exportedAt: new Date().toISOString(), videos: records };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `duamatik-kreatif-arsivi-${today()}.json`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async function importData(event) {
    const file = event.target.files?.[0]; if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()); const list = Array.isArray(parsed) ? parsed : parsed.videos;
      if (!Array.isArray(list) || list.length > 10000) throw new Error('Geçersiz yedek dosyası.');
      const existingByUrl = new Map(records.map((item, index) => [item.url, index])); let added = 0, updated = 0;
      for (const input of list) { try { const record = sanitizeRecord(input); const index = existingByUrl.get(record.url); if (index === undefined) { existingByUrl.set(record.url, records.length); records.push(record); added++; } else { records[index] = { ...record, id: records[index].id }; updated++; } } catch { /* ignore malformed records */ } }
      persist(); showToast(`${added} yeni kayıt eklendi, ${updated} kayıt yedekten güncellendi.`);
    } catch { showToast('JSON yedeği okunamadı.'); }
    event.target.value = '';
  }

  $('#addBtn').addEventListener('click', () => openEditor());
  $('#importTextBtn').addEventListener('click', () => $('#bulkDialog').showModal());
  $('#videoForm').addEventListener('submit', saveForm);
  $('#bulkForm').addEventListener('submit', addBulk);
  $('#videoUrl').addEventListener('input', () => { $('#videoUrl').setCustomValidity(''); updatePreview($('#videoUrl').value); });
  $('#favoriteToggle').addEventListener('click', () => { favoriteDraft = !favoriteDraft; updateFavoriteButton(); });
  $('#deleteBtn').addEventListener('click', () => { if (!editingId) return; records = records.filter(record => record.id !== editingId); persist(); $('#editorDialog').close(); showToast('Kayıt silindi.'); });
  $('#cards').addEventListener('click', (event) => { const favorite = event.target.closest('[data-favorite]'); if (favorite) { const record = records.find(item => item.id === favorite.dataset.favorite); if (record) { record.favorite = !record.favorite; record.updatedAt = new Date().toISOString(); persist(); } return; } const edit = event.target.closest('[data-edit]'); const card = event.target.closest('.video-card'); if (edit || card) openEditor((edit || card).dataset.edit || card.dataset.id); });
  document.querySelectorAll('[data-close-dialog]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
  document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); }));
  document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => { currentView = button.dataset.view; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }));
  for (const id of ['searchInput', 'platformFilter', 'statusFilter', 'sortSelect']) $(`#${id}`).addEventListener(id === 'searchInput' ? 'input' : 'change', render);
  $('#clearFiltersBtn').addEventListener('click', () => { currentView = 'all'; $('#searchInput').value = ''; $('#platformFilter').value = 'all'; $('#statusFilter').value = 'all'; $('#sortSelect').value = 'newest'; render(); });
  $('#exportBtn').addEventListener('click', exportData); $('#importFile').addEventListener('change', importData);
  document.addEventListener('keydown', event => { if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && !document.querySelector('dialog[open]')) { event.preventDefault(); $('#searchInput').focus(); } });
  render();
})();
