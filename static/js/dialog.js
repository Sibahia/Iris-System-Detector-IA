(function () {
  'use strict';

  function getFocusable(container) {
    return Array.from(
      container.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
      )
    ).filter(function (el) {
      return el.offsetParent !== null || el === document.activeElement;
    });
  }

  function open(dialog, opener) {
    if (!dialog || typeof dialog.showModal !== 'function') return;
    if (dialog.open) return;

    dialog._irisOpener = opener || document.activeElement;
    dialog.showModal();
    document.documentElement.classList.add('modal-open');

    const initial =
      dialog.querySelector('[data-dialog-initial-focus]') ||
      getFocusable(dialog)[0];
    if (initial) initial.focus();
  }

  function close(dialog) {
    if (!dialog || !dialog.open) return;
    dialog.close();
  }

  function restoreFocus(dialog) {
    document.documentElement.classList.remove('modal-open');
    const opener = dialog._irisOpener;
    dialog._irisOpener = null;
    if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
      opener.focus();
    }
  }

  function bindDialog(dialog) {
    if (!dialog || dialog.dataset.irisDialogBound === 'true') return;
    dialog.dataset.irisDialogBound = 'true';
    dialog.addEventListener('close', function () {
      restoreFocus(dialog);
    });
  }

  function initDialogs() {
    document.querySelectorAll('dialog').forEach(bindDialog);
  }

  function isBackdropClick(dialog, event) {
    if (event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  document.addEventListener('click', function (event) {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const closeTrigger = target.closest('[data-dialog-close]');
    if (closeTrigger) {
      const dialog = closeTrigger.closest('dialog');
      if (dialog) close(dialog);
      return;
    }

    const openTrigger = target.closest('[data-dialog-open]');
    if (openTrigger) {
      const selector = openTrigger.getAttribute('data-dialog-open');
      const dialog = selector ? document.querySelector(selector) : null;
      if (dialog) open(dialog, openTrigger);
      return;
    }

    if (target instanceof HTMLDialogElement && target.open && isBackdropClick(target, event)) {
      close(target);
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDialogs);
  } else {
    initDialogs();
  }

  window.IrisDialog = {
    open: open,
    close: close,
    bindDialog: bindDialog,
  };
})();
