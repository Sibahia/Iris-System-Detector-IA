(function () {
  'use strict';

  const ITEMS_PER_PAGE = 10;
  let currentPage = 1;
  let allItems = [];
  let searchTimeout;
  let currentViewMode = 'grouped';
  let currentData = null;

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function openDialog(dialog, opener) {
    if (!dialog) return;
    if (window.IrisDialog) {
      window.IrisDialog.open(dialog, opener);
    } else if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    }
  }

  function closeDialog(dialog) {
    if (!dialog) return;
    if (window.IrisDialog) {
      window.IrisDialog.close(dialog);
    } else if (typeof dialog.close === 'function') {
      dialog.close();
    }
  }

  function setHistoryEmpty(empty) {
    const scroller = document.getElementById('history-table-scroll');
    const emptyEl = document.getElementById('history-empty');
    if (scroller) scroller.classList.toggle('hidden', empty);
    if (emptyEl) emptyEl.classList.toggle('hidden', !empty);
  }

  async function loadHistory() {
    const tbody = document.getElementById('history-body');
    if (!tbody) return;
    setHistoryEmpty(false);
    tbody.innerHTML = '<tr><td colspan="9" class="px-6 py-10 text-center text-on-surface-variant">Cargando historial…</td></tr>';

    const filename = document.getElementById('search-filename')?.value || '';
    const riskLevel = document.getElementById('filter-rate')?.value || '';
    const recordType = document.getElementById('filter-type')?.value || '';

    let url = '/combined-history?';
    if (filename) url += 'filename=' + encodeURIComponent(filename) + '&';
    if (recordType) url += 'record_type=' + encodeURIComponent(recordType) + '&';

    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('No se pudo cargar el historial');
      allItems = await response.json();
      if (riskLevel) {
        allItems = allItems.filter(function (item) {
          return (item.risk_level || 'normal') === riskLevel;
        });
      }
      currentPage = 1;
      renderPage();
    } catch (error) {
      setHistoryEmpty(false);
      tbody.innerHTML = '<tr><td colspan="9" class="px-6 py-10 text-center text-error">No se pudo cargar el historial. Intenta de nuevo.</td></tr>';
    }
  }

  function renderPage() {
    const tbody = document.getElementById('history-body');
    if (!tbody) return;
    const totalPages = Math.ceil(allItems.length / ITEMS_PER_PAGE) || 1;

    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    const end = start + ITEMS_PER_PAGE;
    const pageItems = allItems.slice(start, end);

    const isEmpty = !allItems || allItems.length === 0;
    if (isEmpty) {
      tbody.innerHTML = '';
    } else {
      tbody.innerHTML = pageItems.map(function (item) {
        const riskLevel = item.risk_level || 'normal';
        const riskRate = item.risk_percentage ?? (function () {
          const map = { alto: 75, medio: 50, bajo: 25, normal: 10 };
          return map[riskLevel] || 0;
        })();

        let riskClass = 'risk-low';
        let riskLabel = 'Normal';
        let rowClass = 'transition-colors hover:bg-white/5';

        if (riskLevel === 'alto' || riskRate > 50) {
          riskClass = 'risk-high';
          riskLabel = 'Alto';
          rowClass += ' bg-error-container/5';
        } else if (riskLevel === 'medio' || riskRate > 25) {
          riskClass = 'risk-medium';
          riskLabel = 'Medio';
        } else if (riskLevel === 'bajo') {
          riskLabel = 'Bajo';
        }

        const type = item.record_type || 'video';
        const filename = item.filename || 'Archivo sin nombre';
        const safeFilename = escapeHtml(filename);
        let icon = 'video_file';
        let iconColor = 'text-primary-container';
        if (type === 'image') {
          icon = 'image';
        } else if (type === 'stream') {
          icon = 'sensors';
          iconColor = 'text-green-400';
        }
        if (riskLevel === 'alto' || riskRate > 50) iconColor = 'text-error';

        const details = item.frame_count != null ? escapeHtml(item.frame_count) + ' f' : '—';
        const thresholdDisplay = item.threshold_used != null ? escapeHtml(item.threshold_used) : '—';

        let actionHtml = '';
        if (type === 'video') {
          actionHtml += '<button type="button" data-action="view" data-id="' + escapeHtml(item.id) + '" data-type="video" class="btn-primary btn-sm" aria-label="Reproducir ' + safeFilename + '">' +
            window.IrisIcons.html('play-bold', 16) + ' Reproducir</button>';
        } else if (type === 'image') {
          actionHtml += '<button type="button" data-action="view" data-id="' + escapeHtml(item.id) + '" data-type="image" class="btn-primary btn-sm" aria-label="Ver ' + safeFilename + '">' +
            '<span class="material-symbols-outlined" aria-hidden="true">visibility</span> Ver</button>';
        }
        actionHtml += '<button type="button" data-action="json" data-id="' + escapeHtml(item.id) + '" data-type="' + escapeHtml(type) + '" title="Ver JSON" aria-label="Ver JSON de ' + safeFilename + '" aria-haspopup="dialog" class="btn-secondary btn-sm btn-icon">' +
          '<span class="material-symbols-outlined" aria-hidden="true">data_object</span></button>' +
          '<button type="button" data-action="cards" data-id="' + escapeHtml(item.id) + '" data-type="' + escapeHtml(type) + '" title="Ver clases" aria-label="Ver clases de ' + safeFilename + '" aria-haspopup="dialog" class="btn-secondary btn-sm btn-icon">' +
          '<span class="material-symbols-outlined" aria-hidden="true">dashboard</span></button>' +
          '<button type="button" data-action="delete" data-id="' + escapeHtml(item.id) + '" data-type="' + escapeHtml(type) + '" title="Eliminar" aria-label="Eliminar ' + safeFilename + '" class="btn-danger-soft btn-sm btn-icon">' +
          '<span class="material-symbols-outlined" aria-hidden="true">delete</span></button>';

        return '<tr class="' + rowClass + '">' +
          '<td class="px-6 py-4 font-body-md text-body-md text-on-surface-variant">#' + escapeHtml(item.id) + '</td>' +
          '<td class="px-6 py-4"><div class="flex items-center gap-3">' +
            '<span class="material-symbols-outlined ' + iconColor + '" aria-hidden="true">' + icon + '</span>' +
            '<span class="font-body-md text-body-md font-semibold text-on-surface">' + safeFilename + '</span>' +
          '</div></td>' +
          '<td class="px-6 py-4 font-body-md text-body-md text-on-surface-variant">' + (item.upload_time ? escapeHtml(new Date(item.upload_time).toLocaleDateString()) : '—') + '</td>' +
          '<td class="px-6 py-4 font-body-md text-body-md text-on-surface-variant">' + details + '</td>' +
          '<td class="px-6 py-4 font-body-md text-body-md text-on-surface-variant">' + thresholdDisplay + '</td>' +
          '<td class="px-6 py-4 font-body-md text-xs text-on-surface-variant">' + escapeHtml(item.model_used || '—') + '</td>' +
          '<td class="px-6 py-4 font-body-md text-body-md text-on-surface-variant">' + escapeHtml(item.anomaly_count || 0) + ' eventos</td>' +
          '<td class="px-6 py-4 text-center"><span class="risk-badge inline-block ' + riskClass + ' font-bold">' + escapeHtml(riskRate) + '% ' + riskLabel + '</span></td>' +
          '<td class="px-6 py-4 text-center"><div class="flex justify-center gap-2">' + actionHtml + '</div></td>' +
        '</tr>';
      }).join('');
    }
    setHistoryEmpty(isEmpty);

    const infoEl = document.getElementById('pagination-info');
    const indicatorEl = document.getElementById('page-indicator');
    const prevBtn = document.getElementById('prev-page');
    const nextBtn = document.getElementById('next-page');

    if (infoEl) {
      infoEl.textContent = allItems.length === 0
        ? 'Mostrando 0 registros'
        : 'Mostrando ' + (start + 1) + '–' + Math.min(end, allItems.length) + ' de ' + allItems.length + ' registros';
    }
    if (indicatorEl) indicatorEl.textContent = 'Página ' + currentPage + ' de ' + totalPages;
    if (prevBtn) prevBtn.disabled = currentPage <= 1;
    if (nextBtn) nextBtn.disabled = currentPage >= totalPages;
  }

  function changePage(delta) {
    currentPage += delta;
    renderPage();
  }

  async function viewRecord(id, type) {
    try {
      const response = await fetch(type === 'video' ? '/history/' + id : '/image-history/' + id);
      const data = await response.json();
      const path = type === 'video' ? data.output_video_path : data.output_path;
      if (!path) {
        alert(type === 'video' ? 'El video no está disponible.' : 'La imagen no está disponible.');
        return;
      }
      const filename = path.replace(/\\/g, '/').split('/').pop();
      window.open((type === 'video' ? '/static/videos/' : '/static/images/') + filename, '_blank', 'noopener');
    } catch (error) {
      alert('No se pudo abrir el registro.');
    }
  }

  async function deleteRecord(id, type) {
    if (!confirm('¿Eliminar este registro? Esta acción no se puede deshacer.')) return;
    try {
      let url;
      if (type === 'video') url = '/history/' + id;
      else if (type === 'image') url = '/image-history/' + id;
      else if (type === 'stream') url = '/stream-history/' + id;
      else return;

      const response = await fetch(url, { method: 'DELETE' });
      if (response.ok) loadHistory();
    } catch (error) {
      alert('No se pudo eliminar el registro.');
    }
  }

  function clearFilters() {
    const search = document.getElementById('search-filename');
    const rate = document.getElementById('filter-rate');
    const type = document.getElementById('filter-type');
    if (search) search.value = '';
    if (rate) rate.value = '';
    if (type) type.value = '';
    currentPage = 1;
    allItems = [];
    loadHistory();
  }

  function syntaxHighlight(json) {
    return json.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"([^"]+)":/g, '<span class="json-key">"$1"</span>:')
      .replace(/:(\s*)"([^"]*)"/g, ':<span class="json-string">"$2"</span>')
      .replace(/:(\s*)(\d+(?:\.\d+)?)/g, ':<span class="json-number">$2</span>')
      .replace(/:(\s*)(true|false)/g, ':<span class="json-boolean">$2</span>')
      .replace(/:(\s*)(null)/g, ':<span class="json-null">$2</span>');
  }

  const COPY_ERROR_MESSAGE = 'No se pudo copiar al portapapeles.';

  function writeClipboard(text) {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      return Promise.reject(new Error('Portapapeles no disponible'));
    }
    try {
      return Promise.resolve(navigator.clipboard.writeText(text));
    } catch (error) {
      return Promise.reject(error);
    }
  }

  function setCopyStatusIdle(statusEl) {
    if (!statusEl) return;
    statusEl.textContent = '';
    statusEl.classList.add('sr-only');
    statusEl.classList.remove('text-sm', 'text-error');
  }

  function resetCopyFeedback(btn, statusEl) {
    if (btn) {
      clearTimeout(btn._copyTimer);
      btn._copyTimer = null;
      if (btn.dataset.originalHtml) btn.innerHTML = btn.dataset.originalHtml;
    }
    setCopyStatusIdle(statusEl);
  }

  function showCopyFeedback(btn, statusEl) {
    if (!btn) return;
    if (!btn.dataset.originalHtml) btn.dataset.originalHtml = btn.innerHTML;
    clearTimeout(btn._copyTimer);
    btn.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">check</span> Copiado';
    if (statusEl) {
      statusEl.textContent = 'Copiado';
      statusEl.classList.add('sr-only');
      statusEl.classList.remove('text-sm', 'text-error');
    }
    btn._copyTimer = setTimeout(function () {
      btn.innerHTML = btn.dataset.originalHtml;
      setCopyStatusIdle(statusEl);
      btn._copyTimer = null;
    }, 2000);
  }

  function showCopyError(btn, statusEl) {
    if (btn) {
      clearTimeout(btn._copyTimer);
      btn._copyTimer = null;
      if (btn.dataset.originalHtml) btn.innerHTML = btn.dataset.originalHtml;
    }
    if (statusEl) {
      statusEl.textContent = COPY_ERROR_MESSAGE;
      statusEl.classList.remove('sr-only');
      statusEl.classList.add('text-sm', 'text-error');
    }
  }

  async function viewRecordJSON(id, type, opener) {
    const modal = document.getElementById('json-detail-modal');
    const content = document.getElementById('json-detail-content');
    const title = document.getElementById('json-detail-title');
    const copyBtn = document.getElementById('copy-json-detail-btn');
    const copyStatus = document.getElementById('copy-json-detail-status');
    if (!modal || !content || !title) return;

    title.textContent = 'JSON del registro #' + id + ' (' + type + ')';
    content.innerHTML = '<div class="modal-loading">Cargando…</div>';
    resetCopyFeedback(copyBtn, copyStatus);
    if (copyBtn) copyBtn.disabled = true;
    openDialog(modal, opener);

    try {
      const response = await fetch('/record-detail/' + type + '/' + id);
      if (!response.ok) throw new Error('No se pudo obtener el detalle');
      const data = await response.json();
      const formatted = JSON.stringify(data, null, 2);
      content.innerHTML = '<pre class="modal-code"><code class="font-mono">' + syntaxHighlight(formatted) + '</code></pre>';
      if (copyBtn) copyBtn.disabled = false;
    } catch (error) {
      content.innerHTML = '<p class="modal-error">No se pudo cargar el detalle. Intenta de nuevo.</p>';
      if (copyBtn) copyBtn.disabled = true;
    }
  }

  function closeJsonDetailModal() {
    closeDialog(document.getElementById('json-detail-modal'));
  }

  function copyJsonDetail() {
    const code = document.querySelector('#json-detail-content code');
    const btn = document.getElementById('copy-json-detail-btn');
    const statusEl = document.getElementById('copy-json-detail-status');
    const text = code ? code.textContent : '';
    if (!btn || btn.disabled || !text) return;
    writeClipboard(text).then(function () {
      showCopyFeedback(btn, statusEl);
    }).catch(function () {
      showCopyError(btn, statusEl);
    });
  }

  function getGroupStyle(groupName) {
    const n = groupName.toLowerCase();
    if (n.indexOf('person') !== -1 || n.indexOf('persona') !== -1) {
      return { borderColor: 'border-blue-400/30', textColor: 'text-blue-400', icon: 'person' };
    }
    if (n.indexOf('weapon') !== -1 || n.indexOf('armed') !== -1 || n.indexOf('arma') !== -1) {
      return { borderColor: 'border-red-500/30', textColor: 'text-red-400', icon: 'warning' };
    }
    if (n.indexOf('police') !== -1 || n.indexOf('autoridad') !== -1) {
      return { borderColor: 'border-cyan-400/30', textColor: 'text-cyan-400', icon: 'local_police' };
    }
    if (n.indexOf('prison') !== -1 || n.indexOf('preso') !== -1) {
      return { borderColor: 'border-purple-400/30', textColor: 'text-purple-400', icon: 'lock' };
    }
    if (n.indexOf('behavior') !== -1 || n.indexOf('assault') !== -1 || n.indexOf('fight') !== -1 || n.indexOf('kidnap') !== -1 || n.indexOf('terror') !== -1 || n.indexOf('robbery') !== -1) {
      return { borderColor: 'border-amber-400/30', textColor: 'text-amber-400', icon: 'gavel' };
    }
    return { borderColor: 'border-primary-container/30', textColor: 'text-primary', icon: 'category' };
  }

  function renderGroupedCards(classGroups) {
    const groupNames = Object.keys(classGroups);
    if (groupNames.length === 0) {
      return '<p class="modal-loading">No hay grupos disponibles.</p>';
    }

    let html = '<div class="modal-cards-grid">';
    groupNames.forEach(function (groupName) {
      const group = classGroups[groupName];
      const total = group.count || 0;
      const style = getGroupStyle(groupName);

      if (total === 0) {
        html += '<div class="surface-card flex cursor-not-allowed select-none flex-col justify-center gap-1 border border-white/5 bg-white/[0.02] p-3 text-center opacity-35">' +
          '<span class="flex items-center justify-center gap-1 font-label-sm text-label-sm text-on-surface-variant">' +
            '<span class="material-symbols-outlined text-sm" aria-hidden="true">lock</span>' + escapeHtml(groupName) +
          '</span>' +
          '<div class="text-label-sm font-medium text-on-surface-variant/30">&mdash;</div>' +
        '</div>';
      } else {
        const detectedList = group.detected_natives || {};
        const subItems = Object.keys(detectedList).map(function (name) {
          return '<div class="flex items-center justify-between gap-2">' +
            '<span class="truncate text-label-xs text-on-surface-variant/80">' + escapeHtml(name) + '</span>' +
            '<span class="text-label-xs font-bold ' + style.textColor + '">×' + escapeHtml(detectedList[name]) + '</span>' +
          '</div>';
        }).join('');

        html += '<div class="surface-card flex flex-col gap-1 p-stack-lg ' + style.borderColor + '">' +
          '<span class="flex items-center justify-center gap-2 font-label-sm text-label-sm text-on-surface-variant">' +
            '<span class="material-symbols-outlined text-sm ' + style.textColor + '" aria-hidden="true">' + style.icon + '</span>' + escapeHtml(groupName) +
          '</span>' +
          '<span class="text-center font-display-lg text-headline-lg ' + style.textColor + '">' + escapeHtml(total) + '</span>' +
          (subItems ? '<div class="mt-1 flex flex-col gap-1 border-t border-white/10 pt-2">' + subItems + '</div>' : '') +
        '</div>';
      }
    });
    return html + '</div>';
  }

  function renderIndividualCards(modelClasses, classCounts) {
    if (modelClasses.length === 0) {
      return '<p class="modal-loading">No hay clases disponibles.</p>';
    }

    let html = '<div class="modal-cards-grid">';
    modelClasses.forEach(function (className) {
      const count = classCounts[className] || 0;
      const style = getGroupStyle(className.toLowerCase());

      if (count === 0) {
        html += '<div class="surface-card flex cursor-not-allowed select-none flex-col justify-center gap-1 border border-white/5 bg-white/[0.02] p-3 text-center opacity-35">' +
          '<span class="flex items-center justify-center gap-1 font-label-sm text-label-sm text-on-surface-variant">' +
            '<span class="material-symbols-outlined text-sm" aria-hidden="true">lock</span>' + escapeHtml(className) +
          '</span>' +
          '<div class="text-label-sm font-medium text-on-surface-variant/30">&mdash;</div>' +
        '</div>';
      } else {
        html += '<div class="surface-card flex flex-col gap-1 p-stack-lg ' + style.borderColor + '">' +
          '<span class="flex items-center justify-center gap-2 font-label-sm text-label-sm text-on-surface-variant">' +
            '<span class="material-symbols-outlined text-sm ' + style.textColor + '" aria-hidden="true">' + style.icon + '</span>' + escapeHtml(className) +
          '</span>' +
          '<span class="text-center font-display-lg text-headline-lg ' + style.textColor + '">' + escapeHtml(count) + '</span>' +
        '</div>';
      }
    });
    return html + '</div>';
  }

  async function viewRecordCards(id, type, opener) {
    const modal = document.getElementById('cards-detail-modal');
    const content = document.getElementById('cards-detail-content');
    const title = document.getElementById('cards-detail-title');
    const toggle = document.getElementById('cards-view-toggle');
    if (!modal || !content || !title) return;

    title.textContent = 'Lista de clases · Registro #' + id + ' (' + type + ')';
    if (toggle) {
      toggle.classList.remove('hidden');
      toggle.classList.add('flex');
    }
    syncViewToggle();
    content.innerHTML = '<div class="modal-loading">Cargando…</div>';
    openDialog(modal, opener);

    try {
      const response = await fetch('/record-detail/' + type + '/' + id);
      if (!response.ok) throw new Error('No se pudo obtener el detalle');
      currentData = await response.json();
      renderCurrentView();
    } catch (error) {
      content.innerHTML = '<p class="modal-error">No se pudo cargar el detalle. Intenta de nuevo.</p>';
    }
  }

  function renderCurrentView() {
    const content = document.getElementById('cards-detail-content');
    if (!content || !currentData) return;

    const classGroups = currentData.class_groups || {};
    const classCounts = currentData.class_counts || {};
    const modelClasses = currentData.model_classes || Object.keys(classCounts);

    if (currentViewMode === 'individual') {
      content.innerHTML = renderIndividualCards(modelClasses, classCounts);
    } else {
      content.innerHTML = renderGroupedCards(classGroups);
    }
  }

  function syncViewToggle() {
    const groupedBtn = document.getElementById('view-grouped-btn');
    const individualBtn = document.getElementById('view-individual-btn');
    if (groupedBtn) groupedBtn.setAttribute('aria-pressed', String(currentViewMode === 'grouped'));
    if (individualBtn) individualBtn.setAttribute('aria-pressed', String(currentViewMode === 'individual'));
  }

  function setCardsView(mode) {
    currentViewMode = mode === 'individual' ? 'individual' : 'grouped';
    syncViewToggle();
    renderCurrentView();
  }

  function closeCardsDetailModal() {
    const modal = document.getElementById('cards-detail-modal');
    const toggle = document.getElementById('cards-view-toggle');
    closeDialog(modal);
    if (toggle) {
      toggle.classList.add('hidden');
      toggle.classList.remove('flex');
    }
    currentData = null;
  }

  function initLiveSearch() {
    const input = document.getElementById('search-filename');
    if (!input) return;
    input.addEventListener('input', function () {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(loadHistory, 300);
    });
  }

  function init() {
    loadHistory();
    initLiveSearch();
    syncViewToggle();

    const typeSelect = document.getElementById('filter-type');
    if (typeSelect) typeSelect.addEventListener('change', loadHistory);
    const rateSelect = document.getElementById('filter-rate');
    if (rateSelect) rateSelect.addEventListener('change', loadHistory);
    const clearBtn = document.getElementById('clear-filters-btn');
    if (clearBtn) clearBtn.addEventListener('click', clearFilters);
    const prevBtn = document.getElementById('prev-page');
    if (prevBtn) prevBtn.addEventListener('click', function () { changePage(-1); });
    const nextBtn = document.getElementById('next-page');
    if (nextBtn) nextBtn.addEventListener('click', function () { changePage(1); });
    const copyBtn = document.getElementById('copy-json-detail-btn');
    if (copyBtn) copyBtn.addEventListener('click', copyJsonDetail);
    const groupedBtn = document.getElementById('view-grouped-btn');
    if (groupedBtn) groupedBtn.addEventListener('click', function () { setCardsView('grouped'); });
    const individualBtn = document.getElementById('view-individual-btn');
    if (individualBtn) individualBtn.addEventListener('click', function () { setCardsView('individual'); });

    const tbody = document.getElementById('history-body');
    if (tbody) {
      tbody.addEventListener('click', function (event) {
        const button = event.target.closest('button[data-action]');
        if (!button) return;
        const id = Number(button.dataset.id);
        const type = button.dataset.type;
        const action = button.dataset.action;
        if (action === 'view') viewRecord(id, type);
        else if (action === 'json') viewRecordJSON(id, type, button);
        else if (action === 'cards') viewRecordCards(id, type, button);
        else if (action === 'delete') deleteRecord(id, type);
      });
    }

    const cardsModal = document.getElementById('cards-detail-modal');
    if (cardsModal) {
      cardsModal.addEventListener('close', function () {
        const toggle = document.getElementById('cards-view-toggle');
        if (toggle) {
          toggle.classList.add('hidden');
          toggle.classList.remove('flex');
        }
        currentData = null;
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
