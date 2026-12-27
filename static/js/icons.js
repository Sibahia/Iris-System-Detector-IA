(function () {
  function html(name, size) {
    var pixels = size || 18;
    return (
      '<svg class="icon" width="' + pixels + '" height="' + pixels +
      '" aria-hidden="true" focusable="false"><use href="#icon-' + name + '"></use></svg>'
    );
  }

  window.IrisIcons = { html: html };
})();
