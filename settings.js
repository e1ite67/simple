// Settings panel — background customization, persisted in localStorage.
(function () {
  const STORAGE_KEY = 'bff_bg';
  const DEFAULT_BG = '#0f1115';
  const PRESETS = [
    { name: 'Midnight', value: '#0f1115' },
    { name: 'Slate',    value: '#1a1d2e' },
    { name: 'Forest',   value: '#0d2418' },
    { name: 'Plum',     value: '#1c0d24' },
    { name: 'Ocean',    value: '#0c1e2e' },
    { name: 'Charcoal', value: '#1a1a1a' }
  ];

  function getSaved() {
    try { return localStorage.getItem(STORAGE_KEY) || DEFAULT_BG; }
    catch { return DEFAULT_BG; }
  }
  function save(v) {
    try { localStorage.setItem(STORAGE_KEY, v); } catch {}
  }
  function apply(v) {
    document.documentElement.style.setProperty('--bg', v);
  }

  // Apply saved theme immediately (the inline script in <head> already does
  // this on first paint, but this ensures consistency if the script loads).
  apply(getSaved());

  const nav = document.querySelector('.topnav .nav-links');
  if (!nav) return;

  // Settings button in nav
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'nav-btn settings-btn';
  btn.textContent = 'Settings';
  nav.appendChild(btn);

  // Panel
  const panel = document.createElement('div');
  panel.className = 'settings-panel';
  panel.innerHTML = `
    <div class="settings-section">
      <div class="settings-title">Background</div>
      <div class="swatches">
        ${PRESETS.map(p =>
          `<button type="button" class="swatch" data-value="${p.value}" style="background:${p.value}" title="${p.name}"><span>${p.name}</span></button>`
        ).join('')}
      </div>
      <div class="settings-row">
        <label>Custom
          <input type="color" id="bg-color-picker" value="${getSaved()}">
        </label>
        <button type="button" class="reset-btn">Reset</button>
      </div>
    </div>
  `;
  document.body.appendChild(panel);

  const swatches = panel.querySelectorAll('.swatch');
  const picker = panel.querySelector('#bg-color-picker');
  const resetBtn = panel.querySelector('.reset-btn');

  function markActiveSwatch(value) {
    swatches.forEach(s => {
      s.classList.toggle('active', s.dataset.value.toLowerCase() === String(value).toLowerCase());
    });
  }
  markActiveSwatch(getSaved());

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    panel.classList.toggle('open');
  });
  panel.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => panel.classList.remove('open'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') panel.classList.remove('open');
  });

  swatches.forEach(s => {
    s.addEventListener('click', () => {
      const v = s.dataset.value;
      apply(v);
      save(v);
      picker.value = v;
      markActiveSwatch(v);
    });
  });

  picker.addEventListener('input', (e) => {
    const v = e.target.value;
    apply(v);
    save(v);
    markActiveSwatch(v);
  });

  resetBtn.addEventListener('click', () => {
    apply(DEFAULT_BG);
    save(DEFAULT_BG);
    picker.value = DEFAULT_BG;
    markActiveSwatch(DEFAULT_BG);
  });
})();
