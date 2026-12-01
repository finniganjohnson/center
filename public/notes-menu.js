// A modal menu keeps explorer actions isolated from app-wide shortcuts.
export function createNotesMenu(dialog) {
  let anchor;
  const close = (restoreFocus = true) => {
    dialog.close();
    if (restoreFocus && anchor?.isConnected) anchor.focus({ preventScroll: true });
  };
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('contextmenu', event => { event.preventDefault(); close(); });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const items = [...dialog.querySelectorAll('[role="menuitem"]:not(:disabled)')];
    const current = items.indexOf(document.activeElement);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[index]?.focus();
  });
  return {
    close,
    show({ x, y, title, items, returnFocus }) {
      anchor = returnFocus;
      dialog.replaceChildren();
      dialog.setAttribute('aria-label', `${title} actions`);
      const heading = document.createElement('div'); heading.className = 'notes-context-title'; heading.textContent = title;
      const menu = document.createElement('div'); menu.setAttribute('role', 'menu');
      for (const item of items) {
        const button = document.createElement('button'); button.type = 'button'; button.setAttribute('role', 'menuitem');
        button.textContent = item.label; button.disabled = Boolean(item.disabled); button.classList.toggle('danger', Boolean(item.danger));
        button.addEventListener('click', () => { close(); item.action(); }); menu.append(button);
      }
      dialog.append(heading, menu); dialog.showModal();
      const bounds = dialog.getBoundingClientRect();
      dialog.style.left = `${Math.max(8, Math.min(x, window.innerWidth - bounds.width - 8))}px`;
      dialog.style.top = `${Math.max(8, Math.min(y, window.innerHeight - bounds.height - 8))}px`;
      menu.querySelector('button:not(:disabled)')?.focus();
    },
  };
}
