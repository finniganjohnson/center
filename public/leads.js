(() => {
  const page = document.getElementById('leadsPage');
  const find = selector => page.querySelector(selector);
  const list = find('#leadList');
  const status = find('#leadStatus');
  const dialog = find('#leadDialog');
  const form = find('#leadForm');
  const error = find('#leadFormError');
  const remove = find('#leadDelete');
  const save = find('#leadSave');
  const filters = [...page.querySelectorAll('[data-lead-view]')];
  const endpoint = '/api/leads';
  find('#leadEndpoint').textContent = new URL(endpoint, location.href).href;
  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
  let leads = [];
  let view = 'open';
  let editing;
  let createID;
  let visible = false;
  let serial = 0;
  let timer;
  let saving = false;
  let confirmingDelete = false;
  let lastData;
  const openGroups = new Map();

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function leadRow(lead, grouped) {
    const row = element('button', undefined, 'lead-row');
    row.type = 'button';
    row.dataset.id = lead.id;
    const title = element('span', undefined, 'lead-name');
    title.append(element('strong', grouped ? lead.role || 'Company lead' : lead.company));
    const detail = grouped ? (lead.status === 'open' ? 'Open' : 'Closed') : lead.role;
    if (detail) title.append(element('small', detail));
    if (view === 'open' && lead.contact) title.append(element('small', lead.contact));
    const next = element('span', lead.nextStep || '—', 'lead-next');
    const day = view === 'open' ? lead.lastMessageDate : lead.lastCallDate;
    const date = day ? dateFormat.format(new Date(day + 'T00:00:00Z')) : '—';
    const dateCell = element('span', date, 'lead-date');
    if (view === 'open' && lead.lastMessageTime) {
      dateCell.append(element('small', lead.lastMessageTime + ' PT'));
    }
    row.append(title, next, dateCell);
    row.addEventListener('click', () => edit(lead));
    return row;
  }
  function render() {
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    const called = new Map();
    for (const lead of leads.filter(item => item.lastCallDate).sort((a, b) => b.lastCallDate.localeCompare(a.lastCallDate))) {
      const key = lead.company.toLowerCase();
      if (!called.has(key)) called.set(key, []);
      called.get(key).push(lead);
    }
    const counts = { open: leads.filter(item => item.status === 'open').length, called: called.size };
    counts.closed = leads.length - counts.open;
    for (const button of filters) {
      button.setAttribute('aria-pressed', String(button.dataset.leadView === view));
      button.querySelector('span').textContent = counts[button.dataset.leadView];
    }
    list.replaceChildren();
    if (!counts[view]) {
      const messages = { open: ['No open leads yet', 'Add a company to start tracking your next step.'],
        called: ['No calls recorded yet', 'Set a last call date on a lead to see the company here.'],
        closed: ['No closed leads', 'Leads you close will appear here.'] };
      const empty = element('div', undefined, 'leads-empty');
      empty.append(element('h2', messages[view][0]), element('p', messages[view][1]));
      list.append(empty);
      return;
    }
    const header = element('div', undefined, 'lead-columns');
    header.append(...[view === 'called' ? 'Company / role' : 'Company', 'Next step', view === 'open' ? 'Last message' : 'Last call'].map(label => element('span', label)));
    list.append(header);
    if (view === 'called') {
      for (const group of called.values()) {
        list.append(element('h2', group[0].company, 'lead-group'));
        for (const lead of group) list.append(leadRow(lead, true));
      }
    } else if (view === 'open') {
      const items = leads.filter(lead => lead.status === 'open').sort((a, b) =>
        b.lastMessageDate.localeCompare(a.lastMessageDate) ||
        b.lastMessageTime.localeCompare(a.lastMessageTime) ||
        a.company.localeCompare(b.company) || a.role.localeCompare(b.role));
      for (const [key, label] of [['inConversation', 'In conversation'], ['unreplied', 'Haven’t replied']]) {
        const group = items.filter(lead => lead.replyStatus === key);
        let section = openGroups.get(key);
        if (!section) {
          section = element('details', undefined, 'lead-section');
          section.open = true;
          const summary = element('summary');
          summary.dataset.id = key;
          summary.append(element('h2'));
          section.append(summary);
          openGroups.set(key, section);
        }
        const summary = section.firstElementChild;
        summary.firstElementChild.textContent = label + ' (' + group.length + ')';
        section.replaceChildren(summary, ...group.map(lead => leadRow(lead, false)));
        list.append(section);
      }
    } else {
      const items = leads.filter(item => item.status === view).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      for (const lead of items) list.append(leadRow(lead, false));
    }
    if (focused) [...list.querySelectorAll('[data-id]')].find(row => row.dataset.id === focused)?.focus({ preventScroll: true });
  }

  async function refresh() {
    if (!visible || document.hidden) return;
    const request = ++serial;
    try {
      const response = await fetch(endpoint);
      if (!response.ok) throw new Error();
      const { leads: items } = await response.json();
      if (request !== serial || !visible) return;
      const signature = JSON.stringify(items);
      if (signature !== lastData) {
        leads = items;
        lastData = signature;
        render();
      }
      status.textContent = '';
    } catch {
      if (request === serial && visible) status.textContent = 'Could not load leads. Retrying…';
    }
  }
  window.centerLeadsSetVisible = active => {
    if (active === visible) return;
    visible = active;
    clearInterval(timer);
    if (visible) {
      refresh();
      timer = setInterval(refresh, 5000);
    } else if (dialog.open) dialog.close();
  };
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);

  for (const button of filters) button.addEventListener('click', () => {
    view = button.dataset.leadView;
    if (lastData !== undefined) render();
  });

  function edit(lead) {
    if (saving) return;
    editing = lead;
    createID = lead ? null : crypto.randomUUID();
    confirmingDelete = false;
    form.reset();
    if (lead) for (const input of form.querySelectorAll('[name]')) input.value = lead[input.name];
    find('#leadDialogTitle').textContent = lead ? 'Edit lead' : 'Add lead';
    remove.hidden = !lead;
    remove.textContent = 'Delete lead';
    error.textContent = '';
    dialog.showModal();
  }
  find('#leadNew').addEventListener('click', () => edit(null));
  find('#leadCancel').addEventListener('click', () => dialog.close());
  async function submit(method) {
    if (saving) return;
    saving = true;
    save.disabled = remove.disabled = true;
    error.textContent = '';
    try {
      const options = { method, headers: {} };
      if (editing) options.headers['If-Match'] = `"${editing.version}"`;
      if (method !== 'DELETE') {
        const data = Object.fromEntries(new FormData(form));
        if (method === 'POST') data.id = createID;
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(data);
      }
      const response = await fetch(editing ? endpoint + '/' + editing.id : endpoint, options);
      if (!response.ok) {
        if (response.status === 412 || response.status === 404) await refresh();
        throw new Error((await response.json()).error || 'Could not save lead.');
      }
      if (method !== 'DELETE') {
        const lead = await response.json();
        if (view !== 'called' || !lead.lastCallDate) view = lead.status;
      }
      if (dialog.open) dialog.close();
      await refresh();
    } catch (cause) {
      error.textContent = cause.message || 'Could not reach Center. Try again.';
    } finally {
      save.disabled = remove.disabled = saving = false;
    }
  }
  form.addEventListener('submit', event => { event.preventDefault(); submit(editing ? 'PATCH' : 'POST'); });
  remove.addEventListener('click', () => {
    if (confirmingDelete) submit('DELETE');
    else {
      confirmingDelete = true;
      remove.textContent = 'Confirm deletion';
      error.textContent = 'This will permanently delete this lead.';
    }
  });
})();
