(function () {
  'use strict';

  const ITEMS_PER_PAGE = 50;
  let currentPage = 1;
  let allLogs = [];
  let refreshInterval = null;

  const LEVEL_COLORS = {
    DEBUG: 'text-gray-400',
    INFO: 'text-blue-400',
    WARNING: 'text-yellow-400',
    ERROR: 'text-red-400',
    CRITICAL: 'text-red-400 font-bold',
  };

  const LEVEL_BG = {
    DEBUG: 'bg-gray-500/10',
    INFO: 'bg-blue-500/10',
    WARNING: 'bg-yellow-500/10',
    ERROR: 'bg-red-500/10',
    CRITICAL: 'bg-red-500/20',
  };

  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function openDialog(dialog, opener) {
    if (!dialog) return;
    if (window.IrisDialog) window.IrisDialog.open(dialog, opener);
    else if (typeof dialog.showModal === 'function') dialog.showModal();
  }

  function closeDialog(dialog) {
    if (!dialog) return;
    if (window.IrisDialog) window.IrisDialog.close(dialog);
    else if (typeof dialog.close === 'function') dialog.close();
  }

  function setLogsEmpty(empty) {
    const scroller = document.getElementById('logs-table-scroll');
    const emptyEl = document.getElementById('logs-empty');
    if (scroller) scroller.classList.toggle('hidden', empty);
    if (emptyEl) emptyEl.classList.toggle('hidden', !empty);
  }

  async function loadLogs() {
    const tbody = document.getElementById('logs-body');
    if (!tbody) return;
    const level = document.getElementById('filter-level')?.value || '';

    let url = '/api/logs?limit=200&offset=0';
    if (level) url += '&level=' + encodeURIComponent(level);

    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('No se pudieron cargar los logs');
      const data = await response.json();
      allLogs = data.logs || [];
      const total = data.total || 0;
      currentPage = 1;
      renderPage(total);
    } catch (error) {
      setLogsEmpty(false);
      const copyLogsBtn = document.getElementById('copy-logs-btn');
      if (copyLogsBtn) copyLogsBtn.disabled = true;
      tbody.innerHTML = '<tr><td colspan="6" class="p-8 text-center text-error">No se pudieron cargar los logs. Intenta de nuevo.</td></tr>';
    }
  }

  function renderPage(total) {
    const tbody = document.getElementById('logs-body');
    if (!tbody) return;
    const totalPages = Math.ceil(allLogs.length / ITEMS_PER_PAGE) || 1;

    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    const end = start + ITEMS_PER_PAGE;
    const pageItems = allLogs.slice(start, end);

    const isEmpty = !allLogs || allLogs.length === 0;
    if (isEmpty) {
      tbody.innerHTML = '';
    } else {
      tbody.innerHTML = pageItems.map(function (log, index) {
        const levelColor = LEVEL_COLORS[log.level] || 'text-on-surface';
        const levelBg = LEVEL_BG[log.level] || '';
        const rowIndex = start + index;
        const message = escapeHtml(log.message);
        return '<tr class="font-mono text-sm transition-colors hover:bg-white/5">' +
          '<td class="whitespace-nowrap px-6 py-3 text-on-surface-variant">' + escapeHtml(log.timestamp || '—') + '</td>' +
          '<td class="px-6 py-3"><span class="rounded px-2 py-0.5 text-xs font-bold ' + levelBg + ' ' + levelColor + '">' + escapeHtml(log.level || '—') + '</span></td>' +
          '<td class="px-6 py-3 text-xs text-on-surface-variant">' + escapeHtml(log.logger || log.module || '—') + '</td>' +
          '<td class="max-w-xl truncate px-6 py-3 text-on-surface" title="' + message + '">' + message + '</td>' +
          '<td class="px-6 py-3 text-center text-xs text-on-surface-variant">' + escapeHtml(log.line || '—') + '</td>' +
          '<td class="px-6 py-3 text-center">' +
            '<button type="button" data-action="json" data-index="' + rowIndex + '" class="btn-secondary btn-sm btn-icon" title="Ver JSON completo" aria-label="Ver JSON completo del log" aria-haspopup="dialog">' +
            '<span class="material-symbols-outlined" aria-hidden="true">data_object</span></button>' +
          '</td>' +
        '</tr>';
      }).join('');
    }
    setLogsEmpty(isEmpty);

    const infoEl = document.getElementById('pagination-info');
    const indicatorEl = document.getElementById('page-indicator');
    const prevBtn = document.getElementById('prev-page');
    const nextBtn = document.getElementById('next-page');

    if (infoEl) {
      infoEl.textContent = allLogs.length === 0
        ? 'Mostrando 0 registros (total: ' + (total || 0) + ')'
        : 'Mostrando ' + (start + 1) + '–' + Math.min(end, allLogs.length) + ' de ' + allLogs.length + ' registros (total: ' + (total || allLogs.length) + ')';
    }
    if (indicatorEl) indicatorEl.textContent = 'Página ' + currentPage + ' de ' + totalPages;
    if (prevBtn) prevBtn.disabled = currentPage <= 1;
    if (nextBtn) nextBtn.disabled = currentPage >= totalPages;
    const copyLogsBtn = document.getElementById('copy-logs-btn');
    if (copyLogsBtn) copyLogsBtn.disabled = !allLogs || allLogs.length === 0;
  }

  function changePage(delta) {
    currentPage += delta;
    renderPage();
  }

  function clearFilters() {
    const select = document.getElementById('filter-level');
    if (select) select.value = '';
    currentPage = 1;
    allLogs = [];
    loadLogs();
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

  function openJsonModal(index, opener) {
    const log = allLogs[index];
    if (!log) return;
    const copyBtn = document.getElementById('copy-json-btn');
    const copyStatus = document.getElementById('copy-json-status');
    resetCopyFeedback(copyBtn, copyStatus);
    if (copyBtn) copyBtn.disabled = true;
    const displayLog = Object.assign({}, log);
    try {
      displayLog.message = JSON.parse(displayLog.message);
    } catch (error) {
      /* el mensaje ya es texto plano */
    }
    const formatted = JSON.stringify(displayLog, null, 2);
    const viewer = document.getElementById('json-viewer');
    if (viewer) viewer.innerHTML = syntaxHighlight(formatted);
    if (copyBtn) copyBtn.disabled = !(viewer && viewer.textContent);
    openDialog(document.getElementById('json-modal'), opener);
  }

  function closeJsonModal() {
    closeDialog(document.getElementById('json-modal'));
  }

  function copyJsonFromModal() {
    const viewer = document.getElementById('json-viewer');
    const btn = document.getElementById('copy-json-btn');
    const statusEl = document.getElementById('copy-json-status');
    const text = viewer ? viewer.textContent : '';
    if (!btn || btn.disabled || !text) return;
    writeClipboard(text).then(function () {
      showCopyFeedback(btn, statusEl);
    }).catch(function () {
      showCopyError(btn, statusEl);
    });
  }

  function initAutoRefresh() {
    const checkbox = document.getElementById('auto-refresh');
    if (!checkbox) return;

    function toggleRefresh() {
      if (checkbox.checked) {
        if (refreshInterval) clearInterval(refreshInterval);
        refreshInterval = setInterval(loadLogs, 2000);
      } else if (refreshInterval) {
        clearInterval(refreshInterval);
        refreshInterval = null;
      }
    }

    checkbox.addEventListener('change', toggleRefresh);
    toggleRefresh();
  }

  function copyAllLogs() {
    const btn = document.getElementById('copy-logs-btn');
    const statusEl = document.getElementById('copy-logs-status');
    if (!btn || btn.disabled || !allLogs || allLogs.length === 0) return;
    const text = allLogs.map(function (log) {
      return '[' + log.timestamp + '] [' + log.level + '] [' + (log.logger || log.module) + '] ' + log.message + (log.line ? ' (line ' + log.line + ')' : '');
    }).join('\n');
    writeClipboard(text).then(function () {
      showCopyFeedback(btn, statusEl);
    }).catch(function () {
      showCopyError(btn, statusEl);
    });
  }

  function initCopyLogs() {
    const btn = document.getElementById('copy-logs-btn');
    if (!btn) return;
    btn.addEventListener('click', copyAllLogs);
  }

  function init() {
    loadLogs();
    initAutoRefresh();
    initCopyLogs();

    const filterSelect = document.getElementById('filter-level');
    if (filterSelect) filterSelect.addEventListener('change', loadLogs);
    const filterBtn = document.getElementById('filter-btn');
    if (filterBtn) filterBtn.addEventListener('click', loadLogs);
    const clearBtn = document.getElementById('clear-filters-btn');
    if (clearBtn) clearBtn.addEventListener('click', clearFilters);
    const prevBtn = document.getElementById('prev-page');
    if (prevBtn) prevBtn.addEventListener('click', function () { changePage(-1); });
    const nextBtn = document.getElementById('next-page');
    if (nextBtn) nextBtn.addEventListener('click', function () { changePage(1); });
    const copyBtn = document.getElementById('copy-json-btn');
    if (copyBtn) copyBtn.addEventListener('click', copyJsonFromModal);

    const tbody = document.getElementById('logs-body');
    if (tbody) {
      tbody.addEventListener('click', function (event) {
        const button = event.target.closest('button[data-action="json"]');
        if (!button) return;
        openJsonModal(Number(button.dataset.index), button);
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
