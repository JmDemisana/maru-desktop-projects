try {
  if (localStorage.getItem('bf_theme_light') === '1') {
    document.documentElement.classList.add('light');
  }
} catch {}
