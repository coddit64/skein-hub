try {
  // Light is the product default. Only an explicit dark choice overrides it.
  const stored = localStorage.getItem('skein-theme');
  document.documentElement.dataset.theme = stored === 'dark' ? 'dark' : 'light';
} catch {
  // Private mode: the light default still applies.
  document.documentElement.dataset.theme = 'light';
}
