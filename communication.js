(() => {
  'use strict';

  const key = 'bu-ic-email-library-v1';
  const starter = 'EML001';
  const emailSheet = 'Email Library';
  const topicSheet = 'Communication Topics';
  const idField = 'Topic ID';
  const $ = id => document.getElementById(id);
  const clean = value => String(value ?? '').trim();
  const active = row => clean(row.Active).toUpperCase() !== 'NO';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const option = (value, label) => new Option(label, value);
  const button = (action, value, label) =>
    '<button type="button" class="ghost-btn compact" data-action="' + action + '" data-value="' + esc(value) + '">' + esc(label) + '</button>';

  function records(table = []) {
    const [header, ...rows] = table;
    if (!Array.isArray(header)) return [];
    return rows.filter(Array.isArray).map(row => Object.fromEntries(header.map((field, i) => [field, row[i] ?? ''])));
  }

  const shipped = new Set(records(window.REFERENCE_SNAPSHOT[emailSheet]).map(row => clean(row[idField])));
  let source, current, topic = '', messages = [], topics = [];
  let onChange, canSwitch, notify, edit, insertTarget;

  function preferences() {
    const value = JSON.parse(localStorage.getItem(key) || '{}');
    if (typeof value !== 'object' || !value || (value.topics && !Array.isArray(value.topics)) || (value.messages && !Array.isArray(value.messages))) {
      throw new Error('Unreadable message library');
    }
    return {topics: value.topics || [], messages: value.messages || []};
  }

  function merge(original, changes, field) {
    const byId = new Map(original.map(row => [clean(row[field]), row]));
    for (const row of changes) {
      const id = clean(row[field]);
      if (id) byId.set(id, {...byId.get(id), ...row});
    }
    return [...byId.values()];
  }

  function exportRows(rows) {
    const prefs = preferences();
    const result = {...rows};
    for (const [sheet, edits, field] of [[emailSheet, prefs.messages, idField], [topicSheet, prefs.topics, 'Topic']]) {
      if (!edits.length) continue;
      const table = rows[sheet] || [];
      const headers = [...new Set([...(table[0] || []), ...edits.flatMap(Object.keys)])];
      result[sheet] = [headers, ...merge(records(table), edits, field).map(row => headers.map(h => row[h] ?? ''))];
    }
    return result;
  }

  function group(row) {
    return clean(row['Topic group']) || clean(row.Topic).split('—')[0].trim();
  }

  function title(row) {
    const full = clean(row.Topic), category = group(row);
    return full.startsWith(category) ? full.slice(category.length).trim().replace(/^—\s*/, '') || full : full;
  }

  function move(row, name, label = title(row)) {
    return {...row, 'Topic group': name, Topic: name + ' — ' + label};
  }

  function catalog() {
    let prefs;
    try { prefs = preferences(); }
    catch { prefs = {topics: [], messages: []}; notify('Saved message library could not be read.'); }
    const original = records(source[emailSheet]);
    if (!original.some(row => clean(row[idField]) === starter)) {
      const fallback = records(window.REFERENCE_SNAPSHOT[emailSheet]).find(row => clean(row[idField]) === starter);
      if (fallback) original.unshift(fallback);
    }
    messages = merge(original, prefs.messages, idField).filter(row => {
      const id = clean(row[idField]);
      return id && group(row) && (id === starter || !shipped.has(id));
    });
    const groups = new Map();
    for (const row of messages) {
      const name = group(row);
      groups.set(name, groups.get(name) || active(row));
    }
    for (const row of merge(records(source[topicSheet]), prefs.topics, 'Topic')) {
      if (row.Active === 'RENAMED') groups.delete(clean(row.Topic));
      else if (clean(row.Topic)) groups.set(clean(row.Topic), active(row));
    }
    topics = [...groups].map(([name, enabled]) => ({name, enabled}));
  }

  function fill(select, options, value, empty) {
    select.replaceChildren(...options);
    if (!options.length) select.add(option('', empty));
    select.value = value;
    select.disabled = !options.length;
  }

  function render(next = {}) {
    const previous = current;
    const enabled = topics.filter(item => item.enabled);
    const defaultMessage = messages.find(row => clean(row[idField]) === starter && active(row));
    const requested = next.topic ?? topic;
    topic = enabled.some(item => item.name === requested) ? requested :
      enabled.find(item => defaultMessage && item.name === group(defaultMessage))?.name || enabled[0]?.name || '';
    const choices = messages.filter(row => active(row) && group(row) === topic);
    const id = next.id ?? previous?.[idField];
    current = choices.find(row => row[idField] === id) || choices.find(row => row[idField] === starter) || choices[0] || null;
    fill($('commTopic'), enabled.map(item => option(item.name, item.name)), topic, 'Add a topic to begin');
    fill($('commMessage'), choices.map(row => option(row[idField], title(row))), current?.[idField] || '', 'No messages in this topic');
    $('commAddMessage').disabled = !topic;
    $('commEditMessage').disabled = !current;
    $('commEmpty').querySelector('p').textContent = topic ? 'Choose Add message to write the first template for this topic.' : 'Choose Add topic to start your library.';
    if ($('commLibraryDialog').open) renderManager();
    onChange(previous?.[idField] !== current?.[idField]);
  }

  function refresh(rows) {
    source = rows;
    catalog();
    render();
  }

  async function save(getChanges, next, feedback) {
    const update = () => {
      const prefs = preferences();
      catalog();
      const change = getChanges();
      localStorage.setItem(key, JSON.stringify({
        topics: merge(prefs.topics, change.topics || [], 'Topic'),
        messages: merge(prefs.messages, change.messages || [], idField)
      }));
    };
    try {
      if (navigator.locks) await navigator.locks.request(key, update);
      else update();
    } catch (error) {
      const message = error.name === 'QuotaExceededError' ? 'Browser storage is full. Your changes could not be saved.' :
        (error instanceof LibraryChangeError ? error.message : 'Could not save the library in this browser.');
      if ($('commEditor').open) $('commEditorError').textContent = message;
      else notify(message);
      return;
    }
    if ($('commEditor').open) $('commEditor').close();
    catalog();
    render(next);
    notify(feedback);
  }

  class LibraryChangeError extends Error {}

  function renderManager() {
    const archived = $('commShowArchived').checked;
    const list = $('commLibraryList');
    list.innerHTML = topics.filter(item => item.enabled || archived).map(item => {
      const rows = messages.filter(row => group(row) === item.name && (active(row) || archived));
      const headActions = button('rename', item.name, 'Rename') + button('toggle-topic', item.name, item.enabled ? 'Archive topic' : 'Restore topic');
      const entries = rows.map(row => {
        const id = row[idField];
        const actions = active(row) && item.enabled ? button('edit', id, 'Edit') + button('duplicate', id, 'Duplicate') : '';
        return '<li><span>' + esc(title(row)) + (!active(row) ? ' <small>Archived</small>' : '') + '</span><div class="comm-actions">' +
          actions + button('toggle-message', id, active(row) ? 'Archive' : 'Restore') + '</div></li>';
      }).join('');
      return '<section><div class="comm-field-head"><h3>' + esc(item.name) + (!item.enabled ? ' <small>Archived</small>' : '') +
        '</h3><div class="comm-actions">' + headActions + '</div></div>' + (entries ? '<ul>' + entries + '</ul>' : '<p>No messages yet.</p>') + '</section>';
    }).join('') || '<p>No topics to show.</p>';
  }

  function manage(event) {
    const control = event.target.closest('[data-action]');
    if (!control) return;
    const {action, value} = control.dataset;
    if (action === 'rename') return openEditor('rename', value);
    if (action === 'toggle-topic') {
      const item = topics.find(t => t.name === value);
      if (item.enabled && !confirm('Archive “' + value + '” and hide its messages?')) return;
      return save(() => ({topics: [{Topic: value, Active: item.enabled ? 'NO' : 'YES'}]}), {}, item.enabled ? 'Topic archived.' : 'Topic restored.');
    }
    const row = messages.find(item => item[idField] === value);
    if (!row) return;
    if (action === 'toggle-message') {
      if (active(row) && !confirm('Archive “' + title(row) + '”?')) return;
      return save(() => ({messages: [{[idField]: value, Active: active(row) ? 'NO' : 'YES'}]}), {}, active(row) ? 'Message archived.' : 'Message restored.');
    }
    openEditor(action, group(row), row);
  }

  function openEditor(mode, category = topic, row = null) {
    const forTopic = mode === 'add-topic' || mode === 'rename';
    edit = {mode, category, row};
    $('commEditorForm').reset();
    $('commEditorError').textContent = '';
    $('commTopicNameField').hidden = !forTopic;
    $('commMessageFields').hidden = forTopic;
    $('commTopicName').required = forTopic;
    for (const id of ['commTemplateName', 'commTemplateSubject', 'commTemplateBody']) $(id).required = !forTopic;
    $('commEditorTitle').textContent = ({'add-topic':'Add topic', rename:'Rename topic', add:'Add message', edit:'Edit message template', duplicate:'Duplicate message'})[mode];
    $('commEditorSave').textContent = forTopic ? 'Save topic' : 'Save message';
    $('commTopicName').value = mode === 'rename' ? category : '';
    const choices = topics.filter(item => item.enabled);
    fill($('commEditorTopic'), choices.map(item => option(item.name, item.name)), category, '');
    if (row) {
      $('commTemplateName').value = title(row) + (mode === 'duplicate' ? ' (copy)' : '');
      $('commTemplateSubject').value = row['Email Subject'] || '';
      $('commTemplateBody').value = row['Email Template'] || '';
      $('commTemplateNote').value = row.Context || '';
    }
    $('commTemplateTools').open = false;
    insertTarget = $('commTemplateBody');
    $('commEditor').showModal();
    $(forTopic ? 'commTopicName' : 'commTemplateName').focus();
  }

  function submit(event) {
    event.preventDefault();
    const {mode, category, row} = edit;
    const forTopic = mode === 'add-topic' || mode === 'rename';
    const name = clean($(forTopic ? 'commTopicName' : 'commEditorTopic').value);
    const label = clean($('commTemplateName').value);
    const subject = clean($('commTemplateSubject').value), body = clean($('commTemplateBody').value);
    const context = clean($('commTemplateNote').value);
    const id = mode === 'edit' ? row[idField] : 'EUSR-' + crypto.randomUUID();
    if (!name || (!forTopic && (!label || !subject || !body))) {
      $('commEditorError').textContent = 'Enter a value for each required field.';
      return;
    }
    const next = forTopic ? {topic: name} : {topic: name, id};
    if ((name !== topic || (!forTopic && current?.[idField] !== id)) && !canSwitch()) return;
    return save(() => {
      if (forTopic) {
        const duplicate = topics.find(item => item.name.toLowerCase() === name.toLowerCase() && !(mode === 'rename' && item.name === category));
        if (duplicate) throw new LibraryChangeError('This topic already exists' + (duplicate.enabled ? '.' : ' in the archive.'));
        const enabled = mode !== 'rename' || topics.find(item => item.name === category)?.enabled;
        const changes = {topics: [{Topic: name, Active: enabled ? 'YES' : 'NO'}]};
        if (mode === 'rename' && category !== name) {
          changes.topics.unshift({Topic: category, Active:'RENAMED'});
          changes.messages = messages.filter(item => group(item) === category).map(item => move(item, name));
        }
        return changes;
      }
      if (!topics.some(item => item.enabled && item.name === name)) throw new LibraryChangeError('This topic is archived. Select an active topic.');
      const latest = messages.find(item => item[idField] === id);
      if (mode === 'edit' && JSON.stringify(latest) !== JSON.stringify(row)) throw new LibraryChangeError('This template changed in another tab. Reopen it to edit the latest version.');
      if (messages.some(item => group(item) === name && item[idField] !== id && active(item) && title(item).toLowerCase() === label.toLowerCase())) {
        throw new LibraryChangeError('A message with this name already exists in this topic.');
      }
      return {messages: [move({...latest, [idField]: id, 'Email Subject': subject, 'Email Template': body, Context: context, Active:'YES'}, name, label)]};
    }, next, forTopic ? 'Topic saved.' : 'Message template saved.');
  }

  function init(handlers) {
    ({onChange, canSwitch, notify} = handlers);
    $('commTopic').addEventListener('change', e => {
      if (canSwitch()) render({topic: e.target.value});
      else e.target.value = topic;
    });
    $('commMessage').addEventListener('change', e => {
      if (canSwitch()) render({id: e.target.value});
      else e.target.value = current?.[idField] || '';
    });
    $('commAddTopic').onclick = $('commLibraryAddTopic').onclick = () => openEditor('add-topic');
    $('commAddMessage').onclick = () => openEditor('add');
    $('commEditMessage').onclick = () => openEditor('edit', topic, current);
    $('commManageLibrary').onclick = () => {
      $('commShowArchived').checked = false;
      renderManager();
      $('commLibraryDialog').showModal();
    };
    $('commShowArchived').onchange = renderManager;
    $('commLibraryList').onclick = manage;
    $('commEditorForm').onsubmit = submit;
    for (const control of document.querySelectorAll('#workspaceCommunication [data-close-dialog]')) {
      control.onclick = () => control.closest('dialog').close();
    }
    for (const field of [$('commTemplateSubject'), $('commTemplateBody')]) field.onfocus = () => { insertTarget = field; };
    for (const name of ['Student Name', 'Student Number', 'Passport No', 'Country', 'Nationality', 'Program', 'Embassy/Consulate', 'Selected Documents']) {
      const control = document.createElement('button');
      control.type = 'button';
      control.className = 'secondary-btn compact';
      control.textContent = name;
      control.onclick = () => {
        insertTarget.setRangeText('[' + name + ']', insertTarget.selectionStart, insertTarget.selectionEnd, 'end');
        insertTarget.focus();
      };
      $('commPlaceholders').append(control);
    }
    window.addEventListener('storage', event => { if (source && (event.key === key || event.key === null)) refresh(source); });
  }

  window.BUICCommunication = {init, refresh, exportRows, selected: () => current};
})();
