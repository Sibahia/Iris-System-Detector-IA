(function () {
  'use strict';

  const STATE_LABELS = {
    ready: 'Disponible',
    stale: 'Exportación desactualizada',
    pending: 'Pendiente de exportación',
    invalid: 'Exportación inválida',
  };

  const RISK_LABELS = {
    bajo: 'Bajo',
    medio: 'Medio',
    alto: 'Alto',
  };

  const RISK_CLASSES = {
    bajo: 'risk-low',
    medio: 'risk-medium',
    alto: 'risk-high',
  };

  let catalogPromise = null;
  let initPromise = null;
  let catalog = null;

  function fetchCatalog() {
    if (catalogPromise) return catalogPromise;
    catalogPromise = fetch('/models', { headers: { Accept: 'application/json' } })
      .then(function (response) {
        if (!response.ok) throw new Error('No se pudieron cargar los modelos');
        return response.json();
      })
      .catch(function (error) {
        catalogPromise = null;
        throw error;
      });
    return catalogPromise;
  }

  function fallbackInfo(name) {
    return {
      model: name,
      display_name: 'Modelo seleccionado',
      summary: 'No hay una ficha disponible para este modelo.',
      recommended_for: 'Revisa la configuración del modelo antes de usarlo.',
      groups: [],
      anomalies: [],
      native_classes: [],
      state: 'ready',
    };
  }

  function infoFor(modelName) {
    const details = (catalog && catalog.details) || {};
    const entry = details[modelName];
    if (entry && entry.info) return entry.info;
    return fallbackInfo(modelName);
  }

  function createElement(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function renderSection(title, content) {
    const section = createElement('section', 'model-info-section');
    const heading = createElement('h3', 'model-info-section__title', title);
    section.appendChild(heading);
    section.appendChild(content);
    return section;
  }

  function renderGroups(groups) {
    if (!groups || groups.length === 0) {
      return createElement(
        'p',
        'model-info-empty',
        'No hay clases registradas para este modelo.'
      );
    }
    const list = createElement('ul', 'model-info-groups');
    groups.forEach(function (group) {
      const item = createElement('li', 'model-info-group');
      item.appendChild(
        createElement('span', 'model-info-group__label', group.label)
      );
      const classes = Array.isArray(group.classes) ? group.classes : [];
      item.appendChild(
        createElement(
          'span',
          'model-info-group__classes',
          classes.join(', ') || 'Sin clases'
        )
      );
      list.appendChild(item);
    });
    return list;
  }

  function renderAlerts(anomalies) {
    if (!anomalies || anomalies.length === 0) {
      return createElement(
        'p',
        'model-info-empty',
        'Este modelo no tiene alertas configuradas.'
      );
    }
    const list = createElement('ul', 'model-info-alerts');
    anomalies.forEach(function (alert) {
      const risk = String(alert.risk || 'medio').toLowerCase();
      const item = createElement('li', 'model-info-alert');
      item.appendChild(
        createElement('span', '', alert.label || alert.type || 'Alerta')
      );
      const riskClass = RISK_CLASSES[risk] || 'risk-medium';
      const badge = createElement(
        'span',
        'risk-badge ' + riskClass,
        'Riesgo ' + (RISK_LABELS[risk] || risk)
      );
      item.appendChild(badge);
      list.appendChild(item);
    });
    return list;
  }

  function renderTechnical(info) {
    const details = createElement('details', 'model-info-tech');
    details.appendChild(createElement('summary', '', 'Datos técnicos'));
    const dl = createElement('dl');

    function addTerm(term, value, isCode) {
      dl.appendChild(createElement('dt', '', term));
      const dd = createElement('dd');
      if (isCode) {
        dd.appendChild(createElement('code', '', value));
      } else {
        dd.textContent = value;
      }
      dl.appendChild(dd);
    }

    addTerm('Archivo', info.model || '', true);
    addTerm('Estado', STATE_LABELS[info.state] || info.state || 'Disponible');
    const nativeClasses = Array.isArray(info.native_classes)
      ? info.native_classes.join(', ')
      : '';
    addTerm('Clases nativas', nativeClasses || 'No disponibles', true);
    details.appendChild(dl);
    return details;
  }

  function renderModal(select, trigger) {
    const dialog = document.getElementById('model-info-dialog');
    const title = document.getElementById('model-info-title');
    const file = document.getElementById('model-info-file');
    const summary = document.getElementById('model-info-summary');
    const details = document.getElementById('model-info-details');
    if (!dialog || !title || !file || !summary || !details) return;

    const modelName = select.value;
    if (!modelName) return;
    const info = infoFor(modelName);
    const isDefault = catalog && catalog.default === modelName;

    title.textContent = info.display_name || 'Detalles del modelo';
    file.textContent = modelName + (isDefault ? ' · Modelo predeterminado' : '');
    summary.textContent = info.summary || '';

    details.replaceChildren();
    details.appendChild(renderSection('Qué detecta', renderGroups(info.groups)));
    details.appendChild(
      renderSection('Alertas que puede generar', renderAlerts(info.anomalies))
    );
    details.appendChild(
      renderSection(
        'Recomendación de uso',
        createElement(
          'p',
          'model-info-section__text',
          info.recommended_for || 'Sin recomendación disponible.'
        )
      )
    );
    details.appendChild(renderTechnical(info));

    if (window.IrisDialog && typeof window.IrisDialog.open === 'function') {
      window.IrisDialog.open(dialog, trigger);
    }
  }

  function setSummary(select, summaryEl) {
    if (!summaryEl) return;
    const modelName = select.value;
    if (!modelName) {
      summaryEl.textContent = 'No hay modelos disponibles.';
      summaryEl.title = summaryEl.textContent;
      return;
    }
    const info = infoFor(modelName);
    summaryEl.textContent = info.summary || info.display_name || '';
    summaryEl.title = summaryEl.textContent;
  }

  function populateSelect(select, data) {
    const models = Array.isArray(data.models) ? data.models : [];
    select.replaceChildren();
    if (models.length === 0) {
      select.appendChild(new Option('No hay modelos disponibles', ''));
      select.disabled = true;
      return false;
    }
    models.forEach(function (name) {
      const option = new Option(name, name);
      if (name === data.default) option.selected = true;
      select.appendChild(option);
    });
    select.disabled = false;
    if (!select.value && models.length) select.value = models[0];
    return true;
  }

  function init() {
    if (initPromise) return initPromise;
    const select = document.getElementById('model-select');
    if (!select) {
      initPromise = Promise.resolve(null);
      return initPromise;
    }

    const summaryEl = document.getElementById('model-summary');
    const triggers = Array.from(
      document.querySelectorAll('[data-model-info-open]')
    );

    initPromise = fetchCatalog()
      .then(function (data) {
        catalog = data;
        const hasModels = populateSelect(select, data);
        triggers.forEach(function (trigger) {
          trigger.disabled = !hasModels;
        });
        setSummary(select, summaryEl);
        if (window.IrisDialog) window.IrisDialog.bindDialog(document.getElementById('model-info-dialog'));
        return data;
      })
      .catch(function () {
        catalog = null;
        select.replaceChildren();
        select.appendChild(
          new Option('No se pudieron cargar los modelos', '')
        );
        select.disabled = true;
        if (summaryEl) {
          summaryEl.textContent =
            'No se pudo consultar la lista de modelos. Revisa la conexión con el servidor.';
          summaryEl.title = summaryEl.textContent;
        }
        triggers.forEach(function (trigger) {
          trigger.disabled = true;
        });
        return null;
      });

    select.addEventListener('change', function () {
      setSummary(select, summaryEl);
    });

    triggers.forEach(function (trigger) {
      trigger.addEventListener('click', function () {
        renderModal(select, trigger);
      });
    });

    return initPromise;
  }

  window.IrisModelInfo = {
    init: init,
    fetchCatalog: fetchCatalog,
    infoFor: infoFor,
    getCatalog: function () {
      return catalog;
    },
  };
})();
