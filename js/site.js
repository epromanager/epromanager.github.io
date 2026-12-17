// Pages publiques : onglets de la démonstration (amélioration progressive : sans JS, tout est affiché).
document.documentElement.classList.add('js');

document.querySelectorAll('[data-tabs]').forEach(root => {
  const tabs = [...root.querySelectorAll('[role="tab"]')];
  const select = (tab, focus) => {
    tabs.forEach(t => {
      const on = t === tab;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).toggleAttribute('data-hidden', !on);
    });
    if (focus) tab.focus();
    if (matchMedia('(max-width: 900px)').matches) tab.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', ev => {
      const next = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[ev.key];
      if (next) { ev.preventDefault(); select(tabs[(i + next + tabs.length) % tabs.length], true); }
      if (ev.key === 'Home') { ev.preventDefault(); select(tabs[0], true); }
      if (ev.key === 'End') { ev.preventDefault(); select(tabs[tabs.length - 1], true); }
    });
  });
});
