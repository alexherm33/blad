// Runs before the first paint, so the window doesn't flash in another theme.
document.documentElement.dataset.theme =
  (window.parent === window ? new URLSearchParams(location.search).get('theme') : window.parent.document.documentElement.dataset.theme) || 'system';
