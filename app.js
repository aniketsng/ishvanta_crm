const starterRecords = { contacts: [], activities: [] };
const serviceLines = ['Mutual funds', 'Stock broking', 'Insurance'];
const legacyStages = { Lead: 'Enquiry', Qualified: 'KYC pending', Proposal: 'Onboarding', Customer: 'Active client' };

function dateOffset(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return localDateValue(date);
}

function localDateValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const state = { contacts: [], activities: [] };
let activeView = 'overview';
let contactFilter = 'All contacts';
let searchQuery = '';
let ownerFilter = 'all';
let toastTimer;
let driveConnected = false;

const viewRoot = document.querySelector('#view-root');
const dialog = document.querySelector('#record-dialog');
const recordForm = document.querySelector('#record-form');
const customExportDialog = document.querySelector('#custom-export-dialog');
const customExportForm = document.querySelector('#custom-export-form');
const activityDialog = document.querySelector('#activity-dialog');
const activityForm = document.querySelector('#activity-form');
const exportColumnDefinitions = [
  { key: 'id', header: 'ID' },
  { key: 'name', header: 'Name' },
  { key: 'company', header: 'Company' },
  { key: 'email', header: 'Email' },
  { key: 'phone', header: 'Phone' },
  { key: 'stage', header: 'Stage' },
  { key: 'value', header: 'Deal value' },
  { key: 'owner', header: 'Employee / advisor' },
  { key: 'nextStep', header: 'Next step' },
  { key: 'dueDate', header: 'Follow-up date' },
  { key: 'createdAt', header: 'Created date' },
  { key: 'services', header: 'Service lines' },
  { key: 'clientType', header: 'Client profile' },
  { key: 'portfolioValue', header: 'Tracked portfolio value' },
  { key: 'renewalDate', header: 'Insurance renewal' },
  { key: 'source', header: 'Lead source' },
  { key: 'callStatus', header: 'Call status' },
  { key: 'clientCode', header: 'Client code' }
];

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const longDate = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function initials(name) {
  return String(name || '?').split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

function formatDate(value) {
  if (!value) return 'No date';
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return 'No date';
  return shortDate.format(date);
}

function dayLabel(value) {
  if (!value) return 'No date set';
  const today = localDateValue(new Date());
  const tomorrow = dateOffset(1);
  if (value === today) return 'Today';
  if (value === tomorrow) return 'Tomorrow';
  return formatDate(value);
}

function stageClass(stage) {
  return String(stage).toLowerCase().replace(/[^a-z]+/g, '-');
}

function normalizeContact(contact) {
  const services = Array.isArray(contact.services)
    ? contact.services
    : String(contact.services || '').split(',').map((service) => service.trim());
  return {
    ...contact,
    clientCode: String(contact.clientCode || '').trim(),
    owner: contact.owner || 'Unassigned',
    stage: legacyStages[contact.stage] || contact.stage || 'Enquiry',
    clientType: contact.clientType || (contact.stage === 'Customer' ? 'Investor' : 'Prospect'),
    services: services.filter((service) => serviceLines.includes(service)),
    portfolioValue: Number(contact.portfolioValue || 0),
    renewalDate: contact.renewalDate || '',
    source: contact.source || '',
    callStatus: contact.callStatus || (contact.stage === 'Customer' ? 'Connected' : 'Ready to call')
  };
}

function nextClientCode(contacts = state.contacts) {
  const used = new Set(contacts.map((contact) => contact.clientCode).filter(Boolean));
  let sequence = 1;
  let code = '';
  do {
    code = `ANGH-${String(sequence).padStart(6, '0')}`;
    sequence += 1;
  } while (used.has(code));
  return code;
}

function assignMissingClientCodes(contacts) {
  const used = new Set(contacts.map((contact) => contact.clientCode).filter(Boolean));
  let sequence = 1;
  return contacts.map((contact) => {
    if (contact.clientCode) return contact;
    let code = '';
    do {
      code = `ANGH-${String(sequence).padStart(6, '0')}`;
      sequence += 1;
    } while (used.has(code));
    used.add(code);
    return { ...contact, clientCode: code };
  });
}

function visibleContacts() {
  return ownerFilter === 'all'
    ? state.contacts
    : state.contacts.filter((contact) => (contact.owner || 'Unassigned') === ownerFilter);
}

function visibleActivities() {
  const visibleIds = new Set(visibleContacts().map((contact) => contact.id));
  return state.activities.filter((activity) => visibleIds.has(activity.contactId));
}

async function persist() {
  const records = { contacts: state.contacts, activities: state.activities };
  const saveStatus = document.querySelector('#save-status');
  saveStatus.classList.remove('save-error');
  saveStatus.textContent = 'Saving changes...';
  try {
    if (window.crmStorage) {
      const result = await window.crmStorage.save(records);
      if (result?.driveBackup === 'saved') {
        saveStatus.textContent = 'Saved to Excel and Google Drive';
        refreshDriveStatus();
      } else if (result?.driveBackup === 'failed') {
        saveStatus.classList.add('save-error');
        saveStatus.textContent = 'Saved to Excel · Google Drive backup failed';
        showToast(`Saved locally, but Google Drive backup failed: ${result.driveError}`);
        return { saved: true, driveBackupFailed: true };
      } else {
        saveStatus.textContent = 'Saved to Excel';
      }
    } else {
      localStorage.setItem('goodwork-crm-records', JSON.stringify(records));
      saveStatus.textContent = 'Saved in this browser';
    }
    return { saved: true, driveBackupFailed: false };
  } catch (error) {
    console.error('Could not save CRM records:', error);
    saveStatus.classList.add('save-error');
    saveStatus.textContent = 'Save failed — check storage access';
    showToast('Could not save changes. Check that the workbook is accessible and try again.');
    return { saved: false, driveBackupFailed: false };
  }
}

function updateDriveStatus(status) {
  const label = document.querySelector('#drive-settings-label');
  const connectionStatus = document.querySelector('#drive-connection-status');
  if (!label || !connectionStatus) return;
  driveConnected = status.connected;
  document.querySelector('#drive-backup-now').hidden = !status.connected;
  document.querySelector('#drive-disconnect').hidden = !status.connected;
  document.querySelector('#drive-connect').textContent = status.connected
    ? 'Reconnect Google Drive'
    : 'Connect & enable';
  if (status.connected) {
    label.textContent = 'Google Drive settings';
    const lastBackup = status.lastBackupAt
      ? `Last backup ${new Date(status.lastBackupAt).toLocaleString()}`
      : 'Waiting for first backup';
    connectionStatus.textContent = `Connected · ${lastBackup}`;
  } else {
    label.textContent = 'Connect Google Drive';
    connectionStatus.textContent = status.configured ? 'Configured, but not connected.' : 'Drive backup is off.';
  }
}

async function refreshDriveStatus() {
  if (!window.crmStorage?.getDriveStatus) return;
  try {
    updateDriveStatus(await window.crmStorage.getDriveStatus());
  } catch (error) {
    console.error('Could not read Google Drive backup status:', error);
    document.querySelector('#drive-connection-status').textContent = 'Google Drive status unavailable.';
  }
}

async function openDriveSettings() {
  if (!window.crmStorage?.getDriveStatus) {
    showToast('Google Drive backup is available in the desktop app.');
    return;
  }
  try {
    const status = await window.crmStorage.getDriveStatus();
    updateDriveStatus(status);
    document.querySelector('#drive-client-id').value = status.clientId || '';
    document.querySelector('#drive-backup-now').hidden = !status.connected;
    document.querySelector('#drive-disconnect').hidden = !status.connected;
    document.querySelector('.sidebar-more').open = false;
    document.querySelector('#drive-dialog').showModal();
  } catch (error) {
    console.error('Could not open Google Drive settings:', error);
    showToast(`Could not load Google Drive settings: ${error.message}`);
  }
}

async function connectGoogleDrive(event) {
  event.preventDefault();
  const connectButton = document.querySelector('#drive-connect');
  connectButton.disabled = true;
  connectButton.textContent = 'Waiting for Google sign-in...';
  try {
    const status = await window.crmStorage.connectDrive(document.querySelector('#drive-client-id').value);
    updateDriveStatus(status);
    document.querySelector('#drive-dialog').close();
    showToast('Google Drive connected. Your workbook backup is up to date.');
  } catch (error) {
    console.error('Could not connect Google Drive:', error);
    await refreshDriveStatus();
    showToast(`Could not connect Google Drive: ${error.message}`);
  } finally {
    connectButton.disabled = false;
    connectButton.textContent = driveConnected ? 'Reconnect Google Drive' : 'Connect & enable';
  }
}

async function backupToGoogleDrive() {
  const button = document.querySelector('#drive-backup-now');
  button.disabled = true;
  button.textContent = 'Backing up...';
  try {
    const status = await window.crmStorage.backupDrive();
    updateDriveStatus(status);
    showToast('Google Drive backup complete.');
  } catch (error) {
    console.error('Could not back up to Google Drive:', error);
    showToast(`Google Drive backup failed: ${error.message}`);
  } finally {
    button.disabled = false;
    button.textContent = 'Back up now';
  }
}

async function disconnectGoogleDrive() {
  if (!window.confirm('Disconnect Google Drive backup? The existing workbook in Drive will not be deleted.')) return;
  try {
    updateDriveStatus(await window.crmStorage.disconnectDrive());
    document.querySelector('#drive-backup-now').hidden = true;
    document.querySelector('#drive-disconnect').hidden = true;
    document.querySelector('#drive-connect').textContent = 'Connect & enable';
    showToast('Google Drive disconnected. The existing Drive copy was not deleted.');
  } catch (error) {
    console.error('Could not disconnect Google Drive:', error);
    showToast(`Could not disconnect Google Drive: ${error.message}`);
  }
}

async function initialize() {
  try {
    const records = window.crmStorage
      ? await window.crmStorage.load()
      : JSON.parse(localStorage.getItem('goodwork-crm-records') || 'null');
    const initial = records && Array.isArray(records.contacts) && Array.isArray(records.activities)
      ? records
      : starterRecords;
    const normalizedContacts = initial.contacts.map(normalizeContact);
    state.contacts = assignMissingClientCodes(normalizedContacts);
    state.activities = initial.activities;
    if (!records || normalizedContacts.some((contact) => !contact.clientCode)) await persist();
    else document.querySelector('#save-status').textContent = window.crmStorage ? 'Excel autosave ready' : 'Browser autosave ready';
  } catch (error) {
    state.contacts = starterRecords.contacts;
    state.activities = starterRecords.activities;
    const saveStatus = document.querySelector('#save-status');
    saveStatus.classList.add('save-error');
    saveStatus.textContent = 'Could not load saved records';
    showToast('Could not load saved records. Check your workbook and try again.');
  }
  refreshDriveStatus();
  render();
}

async function loadAppVersion() {
  const versionLabel = document.querySelector('#app-version');
  const moreVersion = document.querySelector('#more-version');
  try {
    const version = window.crmStorage?.getVersion ? await window.crmStorage.getVersion() : null;
    const label = version ? `Version ${version}` : 'Browser preview';
    versionLabel.textContent = label;
    moreVersion.textContent = label;
  } catch (error) {
    versionLabel.textContent = 'Version unavailable';
    moreVersion.textContent = 'Version unavailable';
  }
}

function showToast(message) {
  const toast = document.querySelector('#toast');
  toast.textContent = message;
  toast.classList.add('visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 2800);
}

function setView(view) {
  activeView = view;
  document.querySelectorAll('.nav-item').forEach((button) => {
    button.classList.toggle('active', button.dataset.view === view);
  });
  render();
}

function render() {
  const contacts = visibleContacts();
  document.querySelector('#contact-count').textContent = contacts.length || '';
  document.querySelector('#activity-count').textContent = visibleActivities().length || '';
  document.querySelector('#call-count').textContent = coldCallQueue(contacts).length || '';
  if (activeView === 'overview') renderOverview();
  if (activeView === 'contacts') renderContacts();
  if (activeView === 'deals') renderDeals();
  if (activeView === 'outreach') renderOutreach();
  if (activeView === 'activity') renderActivity();
}

function coldCallQueue(contacts = visibleContacts()) {
  const today = localDateValue(new Date());
  return contacts.filter((contact) => contact.phone
    && contact.clientType === 'Prospect'
    && ['Ready to call', 'Callback due'].includes(contact.callStatus)
    && (!contact.dueDate || contact.dueDate <= today))
    .sort((left, right) => (left.dueDate || '').localeCompare(right.dueDate || '') || left.name.localeCompare(right.name));
}

function pageHeading(eyebrow, title, description, actionLabel = 'Add client', action = 'add') {
  return `<div class="page-heading"><div><p class="eyebrow">${eyebrow}</p><h1>${title}</h1><p class="page-description">${description}</p></div><div class="page-heading-actions"><label class="search-box"><span aria-hidden="true">⌕</span><input id="global-search" data-global-search type="search" value="${escapeHtml(searchQuery)}" placeholder="Search clients..." aria-label="Search clients by name, code, company, email, or phone" /><kbd>⌘ K</kbd></label><button class="button button-primary" data-action="${action}"><span class="button-plus">${action === 'add' ? '+' : '↗'}</span>${actionLabel}</button></div></div>`;
}

function renderOverview() {
  const contacts = visibleContacts();
  const activities = visibleActivities();
  const activePipeline = contacts.filter((contact) => !['Active client', 'Review due', 'Policy renewal'].includes(contact.stage));
  const pipelineValue = activePipeline.reduce((total, contact) => total + Number(contact.value || 0), 0);
  const today = localDateValue(new Date());
  const dueToday = contacts.filter((contact) => contact.dueDate && contact.dueDate <= today).length;
  const mutualFundClients = contacts.filter((contact) => contact.services.includes('Mutual funds'));
  const brokingClients = contacts.filter((contact) => contact.services.includes('Stock broking')).length;
  const trackedAum = mutualFundClients.reduce((total, contact) => total + Number(contact.portfolioValue || 0), 0);
  const renewalWindow = dateOffset(30);
  const renewals = contacts.filter((contact) => contact.renewalDate && contact.renewalDate <= renewalWindow)
    .sort((left, right) => left.renewalDate.localeCompare(right.renewalDate));
  const upcoming = [...contacts].filter((contact) => contact.dueDate).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 4);
  const recent = [...activities].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);

  viewRoot.innerHTML = `
    ${pageHeading(`ADVISOR WORKSPACE · ${escapeHtml(longDate.format(new Date()).toUpperCase())}`, 'Financial services overview', 'A practical client desk for mutual funds, stock broking, and insurance.')}
    <section class="welcome-strip">
      <div class="welcome-copy"><span class="welcome-mark">✳</span><div><p class="welcome-kicker">ISHVANTA DIGI SERVICES</p><h2>One client view across three services.</h2><p>Track onboarding, portfolio reviews, broking support, and policy renewals.</p></div></div>
      <div class="welcome-note"><span>YOUR NEXT CLIENT ACTION</span><strong>${upcoming.length ? escapeHtml(upcoming[0].nextStep || 'Check in') : 'Add your first client'}</strong><small>${upcoming.length ? `${escapeHtml(upcoming[0].name)} · ${dayLabel(upcoming[0].dueDate)}` : 'Build your client book'}</small></div>
    </section>
    <section class="metric-grid" aria-label="Financial services metrics">
      <article class="metric-card metric-highlight"><div class="metric-top"><span>OPEN PIPELINE</span><span class="metric-symbol">↗</span></div><strong>${currency.format(pipelineValue)}</strong><small>${activePipeline.length} active ${activePipeline.length === 1 ? 'deal' : 'deals'}</small><div class="metric-rule"><span style="width:${Math.min(100, Math.max(8, activePipeline.length * 13))}%"></span></div></article>
      <article class="metric-card"><div class="metric-top"><span>MUTUAL FUND AUM</span><span class="metric-symbol metric-symbol-sage">₹</span></div><strong>${currency.format(trackedAum)}</strong><small>Tracked across ${mutualFundClients.length} ${mutualFundClients.length === 1 ? 'client' : 'clients'}</small><div class="metric-detail"><i class="metric-dot dot-green"></i>Indicative client-book value</div></article>
      <article class="metric-card"><div class="metric-top"><span>BROKING CLIENTS</span><span class="metric-symbol metric-symbol-amber">↗</span></div><strong>${brokingClients}</strong><small>Tagged for stock broking</small><div class="metric-detail"><i class="metric-dot dot-amber"></i>Review and service queue</div></article>
      <article class="metric-card"><div class="metric-top"><span>INSURANCE RENEWALS</span><span class="metric-symbol metric-symbol-coral">◷</span></div><strong>${renewals.length}</strong><small>Overdue or due within 30 days</small><div class="metric-detail"><i class="metric-dot dot-coral"></i>${dueToday} client follow-ups due</div></article>
    </section>
    <section class="dashboard-grid">
      <div class="panel followup-panel"><div class="panel-heading"><div><p class="eyebrow">CLIENT SERVICE QUEUE</p><h2>Next client actions</h2></div><button class="text-button" data-view-link="contacts">All clients <span>↗</span></button></div>
        ${upcoming.length ? `<div class="followup-list">${upcoming.map((contact) => `<article class="followup-row"><div class="date-tile"><strong>${escapeHtml(formatDate(contact.dueDate).split(' ')[1])}</strong><small>${escapeHtml(formatDate(contact.dueDate).split(' ')[0])}</small></div><div class="followup-person"><strong>${escapeHtml(contact.name)}</strong><small>${escapeHtml(contact.company)} · ${escapeHtml(contact.nextStep || 'Follow up')}</small></div><span class="due-label ${contact.dueDate < today ? 'due-overdue' : ''}">${escapeHtml(dayLabel(contact.dueDate))}</span><button class="row-action" data-action="complete-followup" data-id="${escapeHtml(contact.id)}" title="Complete follow-up" aria-label="Complete follow-up for ${escapeHtml(contact.name)}">✓</button><button class="row-action" data-action="snooze-followup" data-id="${escapeHtml(contact.id)}" title="Move to tomorrow" aria-label="Move ${escapeHtml(contact.name)} follow-up to tomorrow">↻</button><button class="row-action" data-action="edit" data-id="${escapeHtml(contact.id)}" aria-label="Edit ${escapeHtml(contact.name)}">↗</button></article>`).join('')}</div>` : `<div class="empty-state"><span>◷</span><strong>No follow-ups yet</strong><p>Add a contact and choose a date to see it here.</p></div>`}
      </div>
      <div class="panel activity-panel"><div class="panel-heading"><div><p class="eyebrow">THE LATEST</p><h2>Recent client activity</h2></div><button class="text-button" data-view-link="activity">View all <span>↗</span></button></div>
        ${recent.length ? `<div class="activity-list">${recent.map((item) => activityRow(item)).join('')}</div>` : `<div class="empty-state"><span>✳</span><strong>Your story starts here</strong><p>Saved contact updates appear in this timeline.</p></div>`}
      </div>
    </section>
    <section class="panel renewal-panel"><div class="panel-heading"><div><p class="eyebrow">INSURANCE SERVICE</p><h2>Policy renewals</h2></div><span class="table-total">Overdue / next 30 days</span></div>${renewals.length ? `<div class="followup-list">${renewals.slice(0, 4).map((contact) => `<article class="followup-row"><div class="date-tile"><strong>${escapeHtml(formatDate(contact.renewalDate).split(' ')[1])}</strong><small>${escapeHtml(formatDate(contact.renewalDate).split(' ')[0])}</small></div><div class="followup-person"><strong>${escapeHtml(contact.name)}</strong><small>${escapeHtml(contact.company || contact.clientType || 'Client')} · ${escapeHtml(contact.services.includes('Insurance') ? 'Insurance' : 'Renewal')}</small></div><span class="due-label ${contact.renewalDate < today ? 'due-overdue' : ''}">${escapeHtml(dayLabel(contact.renewalDate))}</span><button class="row-action" data-action="edit" data-id="${escapeHtml(contact.id)}" aria-label="Edit ${escapeHtml(contact.name)} renewal">↗</button></article>`).join('')}</div>` : `<div class="empty-state"><span>◷</span><strong>No upcoming renewals</strong><p>Add a renewal date to a client record to see it here.</p></div>`}</section>`;
}

function renderContactRows(contacts, showActions = true) {
  if (!contacts.length) return `<div class="empty-state"><span>♧</span><strong>No contacts found</strong><p>Try another search, or add someone new.</p></div>`;
  return `<div class="table-wrap"><table class="contact-table"><thead><tr><th>CLIENT &amp; SERVICES</th><th>LIFECYCLE</th><th>AUM / VALUE</th><th>NEXT REVIEW</th>${showActions ? '<th></th>' : ''}</tr></thead><tbody>${contacts.map((contact, index) => {
    const review = contact.nextStep ? `${contact.nextStep} · ${dayLabel(contact.dueDate)}` : dayLabel(contact.dueDate);
    const serviceTags = contact.services.map((service) => `<span class="service-tag service-${stageClass(service)}">${escapeHtml(service)}</span>`).join('');
    return `<tr><td><div class="person-cell"><div class="avatar avatar-${index % 5}">${escapeHtml(initials(contact.name))}</div><div><strong>${escapeHtml(contact.name)}</strong><small class="client-code">${escapeHtml(contact.clientCode)}</small><small>${escapeHtml(contact.company || contact.clientType || 'Individual client')}${contact.email ? ` · ${escapeHtml(contact.email)}` : ''}</small><small class="employee-name">Employee: ${escapeHtml(contact.owner || 'Unassigned')}</small><div class="service-tags">${serviceTags || '<span class="service-tag service-unassigned">No service selected</span>'}</div></div></div></td><td><span class="stage-badge stage-${stageClass(contact.stage)}"><i></i>${escapeHtml(contact.stage)}</span></td><td class="value-cell">${currency.format(Number(contact.portfolioValue || contact.value || 0))}</td><td><span class="followup-cell">${escapeHtml(review)}</span>${contact.renewalDate ? `<small class="renewal-hint">Renewal ${escapeHtml(dayLabel(contact.renewalDate))}</small>` : ''}</td>${showActions ? `<td><div class="table-actions"><button class="row-action" data-action="log-activity" data-id="${escapeHtml(contact.id)}" title="Log activity" aria-label="Log activity for ${escapeHtml(contact.name)}">＋</button><button class="row-action" data-action="edit" data-id="${escapeHtml(contact.id)}" title="Edit client" aria-label="Edit ${escapeHtml(contact.name)}">↗</button><button class="row-action row-delete" data-action="delete" data-id="${escapeHtml(contact.id)}" title="Delete client" aria-label="Delete ${escapeHtml(contact.name)}">×</button></div></td>` : ''}</tr>`;
  }).join('')}</tbody></table></div>`;
}

function renderContacts() {
  const query = searchQuery.trim().toLowerCase();
  const today = localDateValue(new Date());
  const allContacts = visibleContacts();
  const contacts = allContacts.filter((contact) => {
    const matchesQuery = !query || [contact.clientCode, contact.name, contact.company, contact.email, contact.phone, contact.owner, contact.stage, contact.clientType, contact.nextStep, contact.source, contact.callStatus, ...contact.services].some((value) => String(value || '').toLowerCase().includes(query));
    const matchesFilter = contactFilter === 'All contacts'
      || (contactFilter === 'Needs follow-up' ? Boolean(contact.dueDate && contact.dueDate <= today)
        : serviceLines.includes(contactFilter) ? contact.services.includes(contactFilter)
          : contactFilter === 'Active clients' ? ['Active client', 'Review due', 'Policy renewal'].includes(contact.stage)
            : contact.stage === 'Enquiry' || contact.stage === 'KYC pending' || contact.stage === 'Onboarding');
    return matchesQuery && matchesFilter;
  }).sort((a, b) => a.name.localeCompare(b.name));
  viewRoot.innerHTML = `${pageHeading('YOUR NETWORK', 'Contacts', 'The people behind every good partnership.')}
    <section class="panel directory-panel"><div class="directory-toolbar"><div class="filter-tabs">${['All contacts', 'Needs follow-up', ...serviceLines, 'Active clients'].map((filter) => {
      const count = filter === 'All contacts' ? allContacts.length
        : filter === 'Needs follow-up' ? allContacts.filter((contact) => contact.dueDate && contact.dueDate <= today).length
          : serviceLines.includes(filter) ? allContacts.filter((contact) => contact.services.includes(filter)).length
            : allContacts.filter((contact) => ['Active client', 'Review due', 'Policy renewal'].includes(contact.stage)).length;
      return `<button class="filter-tab ${contactFilter === filter ? 'selected' : ''}" data-filter="${escapeHtml(filter)}">${escapeHtml(filter)}<span>${count}</span></button>`;
    }).join('')}</div><span class="table-total">${contacts.length} ${contacts.length === 1 ? 'client' : 'clients'}</span></div>${renderContactRows(contacts)}</section>`;
}

function renderOutreach() {
  const queue = coldCallQueue();
  const ready = visibleContacts().filter((contact) => contact.clientType === 'Prospect'
    && contact.callStatus === 'Ready to call' && contact.phone).length;
  const callbacks = queue.filter((contact) => contact.callStatus === 'Callback due').length;
  viewRoot.innerHTML = `${pageHeading('PROSPECTING', 'Cold-call workspace', 'Work through eligible prospects, record outcomes, and schedule callbacks.', 'Add prospect')}
    <section class="deal-summary outreach-summary"><div><span>READY TO CALL</span><strong>${ready}</strong></div><div><span>CALLBACKS DUE</span><strong>${callbacks}</strong></div><div><span>IN TODAY’S QUEUE</span><strong>${queue.length}</strong></div></section>
    <section class="panel outreach-panel"><div class="panel-heading"><div><p class="eyebrow">OWNER-SCOPED PROSPECTS</p><h2>Today’s call list</h2></div><span class="table-total">Do-not-call contacts are excluded</span></div>
      ${queue.length ? `<div class="call-queue">${queue.map((contact) => `<article class="call-row"><div class="call-avatar avatar-${visibleContacts().indexOf(contact) % 5}">${escapeHtml(initials(contact.name))}</div><div class="call-person"><strong>${escapeHtml(contact.name)}</strong><small>${escapeHtml(contact.company || 'Individual prospect')} · ${escapeHtml(contact.source || 'Source not recorded')}</small></div><div class="call-phone"><strong>${escapeHtml(contact.phone)}</strong><small>${escapeHtml(contact.services.join(' · ') || 'Service not selected')}</small></div><div class="call-next"><strong>${escapeHtml(contact.nextStep || (contact.callStatus === 'Callback due' ? 'Callback' : 'Introduction'))}</strong><small>${contact.dueDate ? escapeHtml(dayLabel(contact.dueDate)) : 'First call'}</small></div><button class="button button-primary call-log-button" data-action="log-call" data-id="${escapeHtml(contact.id)}" type="button">Log call</button></article>`).join('')}</div>` : `<div class="empty-state"><span>☎</span><strong>No calls due in this view</strong><p>Add a prospect with a phone number, or switch the advisor view.</p></div>`}
    </section><p class="local-access-note">Master view shows every advisor’s prospects. Advisor views use the assigned owner field; this local workspace does not authenticate users.</p>`;
}

function renderDeals() {
  const stages = ['Enquiry', 'KYC pending', 'Onboarding', 'Active client', 'Review due', 'Policy renewal'];
  const contacts = visibleContacts();
  const prospects = contacts.filter((contact) => ['Enquiry', 'KYC pending', 'Onboarding'].includes(contact.stage));
  const activeClients = contacts.filter((contact) => ['Active client', 'Review due', 'Policy renewal'].includes(contact.stage));
  viewRoot.innerHTML = `${pageHeading('CLIENT LIFECYCLE', 'Client pipeline', 'Track prospects through onboarding and ongoing service.')}
    <section class="deal-summary"><div><span>OPPORTUNITY / PREMIUM VALUE</span><strong>${currency.format(prospects.reduce((sum, contact) => sum + Number(contact.value || 0), 0))}</strong></div><div><span>IN ONBOARDING</span><strong>${prospects.length}</strong></div><div><span>ACTIVE CLIENTS</span><strong>${activeClients.length}</strong></div></section>
    <section class="pipeline-board">${stages.map((stage) => {
      const deals = contacts.filter((contact) => contact.stage === stage);
      const total = deals.reduce((sum, contact) => sum + Number(contact.portfolioValue || contact.value || 0), 0);
      return `<div class="pipeline-column"><div class="pipeline-heading"><div><i class="stage-indicator indicator-${stageClass(stage)}"></i><strong>${escapeHtml(stage)}</strong><span>${deals.length}</span></div><small>${currency.format(total)}</small></div><div class="pipeline-cards">${deals.length ? deals.map((contact) => `<article class="deal-card"><div class="deal-card-top"><span class="deal-avatar avatar-${contacts.indexOf(contact) % 5}">${escapeHtml(initials(contact.name))}</span><button class="row-action" data-action="edit" data-id="${escapeHtml(contact.id)}" aria-label="Edit ${escapeHtml(contact.name)}">↗</button></div><strong>${escapeHtml(contact.company || contact.clientType || 'Individual client')}</strong><span class="deal-contact">${escapeHtml(contact.name)}</span><div class="deal-card-bottom"><strong>${currency.format(Number(contact.portfolioValue || contact.value || 0))}</strong><span>${escapeHtml(dayLabel(contact.dueDate))}</span></div></article>`).join('') : `<button class="pipeline-empty" data-action="add">+ Add a client</button>`}</div></div>`;
    }).join('')}</section>`;
}

function activityRow(item) {
  const contact = state.contacts.find((record) => record.id === item.contactId);
  return `<article class="activity-row"><div class="activity-mark">${contact ? escapeHtml(initials(contact.name)) : '✳'}</div><div class="activity-copy"><p>${escapeHtml(item.text)}</p><small>${contact ? `${escapeHtml(contact.name)} · ` : ''}${escapeHtml(formatDate(item.date))}</small></div></article>`;
}

function renderActivity() {
  const items = [...visibleActivities()].sort((a, b) => b.date.localeCompare(a.date));
  viewRoot.innerHTML = `${pageHeading('A RUNNING RECORD', 'Activity', 'The small moments that keep good work moving.', 'Log activity', 'log-activity')}
    <section class="panel timeline-panel"><div class="panel-heading"><div><p class="eyebrow">ALL UPDATES</p><h2>Workspace timeline</h2></div><span class="table-total">${items.length} updates</span></div>${items.length ? `<div class="activity-list activity-list-large">${items.map((item) => activityRow(item)).join('')}</div>` : `<div class="empty-state"><span>✳</span><strong>No activity to show</strong><p>Updates appear here when you add or edit contacts.</p></div>`}</section>`;
}

function openRecord(contact) {
  recordForm.reset();
  document.querySelector('#record-id').value = contact?.id || '';
  document.querySelector('#field-client-code').value = contact?.clientCode || nextClientCode();
  document.querySelector('#dialog-title').textContent = contact ? 'Edit client' : 'Add a client';
  document.querySelector('#dialog-eyebrow').textContent = contact ? 'UPDATE CLIENT PROFILE' : 'NEW CLIENT';
  document.querySelector('#field-name').value = contact?.name || '';
  document.querySelector('#field-company').value = contact?.company || '';
  document.querySelector('#field-email').value = contact?.email || '';
  document.querySelector('#field-phone').value = contact?.phone || '';
  document.querySelector('#field-client-type').value = contact?.clientType || 'Prospect';
  document.querySelector('#field-stage').value = contact?.stage || 'Enquiry';
  document.querySelector('#field-source').value = contact?.source || '';
  document.querySelector('#field-call-status').value = contact?.callStatus || 'Ready to call';
  document.querySelectorAll('[name="service-line"]').forEach((input) => {
    input.checked = contact?.services?.includes(input.value) || false;
  });
  document.querySelector('#field-value').value = contact?.value ?? '';
  document.querySelector('#field-portfolio-value').value = contact?.portfolioValue ?? '';
  document.querySelector('#field-owner').value = contact?.owner || (ownerFilter === 'all' ? '' : ownerFilter);
  document.querySelector('#field-next-step').value = contact?.nextStep || '';
  document.querySelector('#field-due-date').value = contact?.dueDate || '';
  document.querySelector('#field-renewal-date').value = contact?.renewalDate || '';
  dialog.showModal();
  document.querySelector('#field-name').focus();
}

function updateCallFields() {
  const isCall = document.querySelector('#activity-type').value === 'Call';
  document.querySelector('#call-outcome-field').hidden = !isCall;
  document.querySelector('#callback-date-field').hidden = !isCall
    || !['No answer', 'Callback requested', 'Interested'].includes(document.querySelector('#activity-outcome').value);
}

function openActivity(contactId = '', activityType = '') {
  const contacts = visibleContacts();
  if (!contacts.length) {
    showToast('Add a contact before logging activity.');
    return;
  }
  const contactSelect = document.querySelector('#activity-contact');
  contactSelect.replaceChildren(...contacts.map((contact) => {
    const option = document.createElement('option');
    option.value = contact.id;
    option.textContent = `${contact.name}${contact.company ? ` · ${contact.company}` : ''}`;
    return option;
  }));
  activityForm.reset();
  contactSelect.value = contacts.some((contact) => contact.id === contactId) ? contactId : contacts[0].id;
  if (activityType) document.querySelector('#activity-type').value = activityType;
  document.querySelector('#activity-date').value = localDateValue(new Date());
  document.querySelector('#activity-callback-date').value = '';
  updateCallFields();
  activityDialog.showModal();
  document.querySelector('#activity-summary').focus();
}

async function saveActivity(event) {
  event.preventDefault();
  const contactId = document.querySelector('#activity-contact').value;
  const contact = state.contacts.find((item) => item.id === contactId);
  const summary = document.querySelector('#activity-summary').value.trim();
  if (!contact || !summary) return;
  const type = document.querySelector('#activity-type').value;
  const outcome = type === 'Call' ? document.querySelector('#activity-outcome').value : '';
  const callbackDate = document.querySelector('#activity-callback-date').value || dateOffset(1);
  if (type === 'Call') {
    if (outcome === 'No answer' || outcome === 'Callback requested') {
      contact.callStatus = 'Callback due';
      contact.nextStep = outcome === 'No answer' ? 'Try calling again' : 'Requested callback';
      contact.dueDate = callbackDate;
    } else if (outcome === 'Interested') {
      contact.callStatus = 'Connected';
      contact.stage = 'Enquiry';
      contact.nextStep = 'Discuss service fit';
      contact.dueDate = callbackDate;
    } else if (outcome === 'Not interested') {
      contact.callStatus = 'Not interested';
      contact.nextStep = '';
      contact.dueDate = '';
    } else if (outcome === 'Do not call') {
      contact.callStatus = 'Do not call';
      contact.nextStep = '';
      contact.dueDate = '';
    } else {
      contact.callStatus = 'Connected';
    }
  }
  state.activities.unshift({
    id: `a-${crypto.randomUUID()}`,
    contactId,
    text: `${type}${outcome ? ` · ${outcome}` : ''}: ${summary}`,
    date: document.querySelector('#activity-date').value || localDateValue(new Date())
  });
  activityDialog.close();
  const saved = await persist();
  render();
  if (saved.saved && !saved.driveBackupFailed) showToast(`${type} logged for ${contact.name}`);
}

async function completeFollowup(id) {
  const contact = state.contacts.find((item) => item.id === id);
  if (!contact) return;
  state.activities.unshift({
    id: `a-${crypto.randomUUID()}`,
    contactId: contact.id,
    text: `Follow-up completed: ${contact.nextStep || 'Check-in'}`,
    date: localDateValue(new Date())
  });
  contact.dueDate = '';
  contact.nextStep = '';
  const saved = await persist();
  render();
  if (saved.saved && !saved.driveBackupFailed) showToast(`Follow-up completed for ${contact.name}`);
}

async function snoozeFollowup(id) {
  const contact = state.contacts.find((item) => item.id === id);
  if (!contact) return;
  contact.dueDate = dateOffset(1);
  state.activities.unshift({
    id: `a-${crypto.randomUUID()}`,
    contactId: contact.id,
    text: `Follow-up moved to tomorrow: ${contact.nextStep || 'Check-in'}`,
    date: localDateValue(new Date())
  });
  const saved = await persist();
  render();
  if (saved.saved && !saved.driveBackupFailed) showToast(`${contact.name} moved to tomorrow`);
}

function addActivity(contact, isNew) {
  const verb = isNew ? 'added to your contacts.' : 'contact details updated.';
  state.activities.unshift({
    id: `a-${crypto.randomUUID()}`,
    contactId: contact.id,
    text: `${contact.name} at ${contact.company} ${verb}`,
    date: localDateValue(new Date())
  });
}

async function saveRecord(event) {
  event.preventDefault();
  const id = document.querySelector('#record-id').value;
  const existing = state.contacts.find((contact) => contact.id === id);
  const contact = {
    id: id || `c-${crypto.randomUUID()}`,
    clientCode: existing?.clientCode || document.querySelector('#field-client-code').value || nextClientCode(),
    name: document.querySelector('#field-name').value.trim(),
    company: document.querySelector('#field-company').value.trim(),
    email: document.querySelector('#field-email').value.trim(),
    phone: document.querySelector('#field-phone').value.trim(),
    clientType: document.querySelector('#field-client-type').value,
    stage: document.querySelector('#field-stage').value,
    source: document.querySelector('#field-source').value,
    callStatus: document.querySelector('#field-call-status').value,
    value: Number(document.querySelector('#field-value').value || 0),
    portfolioValue: Number(document.querySelector('#field-portfolio-value').value || 0),
    services: [...document.querySelectorAll('[name="service-line"]:checked')].map((input) => input.value),
    owner: document.querySelector('#field-owner').value.trim() || (ownerFilter === 'all' ? 'Unassigned' : ownerFilter),
    nextStep: document.querySelector('#field-next-step').value.trim(),
    dueDate: document.querySelector('#field-due-date').value,
    renewalDate: document.querySelector('#field-renewal-date').value,
    createdAt: existing?.createdAt || localDateValue(new Date())
  };
  if (existing) state.contacts = state.contacts.map((item) => item.id === id ? contact : item);
  else state.contacts.unshift(contact);
  addActivity(contact, !existing);
  dialog.close();
  const saved = await persist();
  render();
  if (saved.saved && !saved.driveBackupFailed) showToast(existing ? 'Client updated' : 'Client added');
}

async function deleteRecord(id) {
  const contact = state.contacts.find((record) => record.id === id);
  if (!contact || !window.confirm(`Delete ${contact.name} from your client book?`)) return;
  state.contacts = state.contacts.filter((record) => record.id !== id);
  state.activities = state.activities.filter((item) => item.contactId !== id);
  const saved = await persist();
  render();
  if (saved.saved && !saved.driveBackupFailed) showToast('Client deleted');
}

function exportContacts() {
  const contacts = visibleContacts();
  if (!contacts.length) {
    showToast('There are no contacts to export yet');
    return;
  }
  const columns = ['clientCode', 'name', 'company', 'email', 'phone', 'clientType', 'services', 'stage', 'source', 'callStatus', 'portfolioValue', 'value', 'owner', 'nextStep', 'dueDate', 'renewalDate'];
  const quote = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const csv = [columns.join(','), ...contacts.map((contact) => columns.map((column) => quote(Array.isArray(contact[column]) ? contact[column].join(', ') : contact[column])).join(','))].join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  link.download = ownerFilter === 'all' ? 'AnGH-all-advisors.csv' : `AnGH-${ownerFilter.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
  showToast('Contacts exported as CSV');
}

function openCustomExport() {
  if (!window.crmStorage?.exportCustom) {
    showToast('Custom Excel and CSV export is available in the desktop app');
    return;
  }
  const owners = [...new Set(state.contacts.map((contact) => contact.owner || 'Unassigned'))].sort((a, b) => a.localeCompare(b));
  const ownerSelect = document.querySelector('#export-owner');
  ownerSelect.replaceChildren(new Option('All advisors', 'all'));
  owners.forEach((owner) => ownerSelect.add(new Option(owner, owner)));
  ownerSelect.value = ownerFilter !== 'all' && owners.includes(ownerFilter) ? ownerFilter : 'all';
  document.querySelector('#export-columns').innerHTML = exportColumnDefinitions.map(({ key, header }) =>
    `<label class="export-column-option"><input type="checkbox" name="export-column" value="${escapeHtml(key)}" checked /><span>${escapeHtml(header)}</span></label>`
  ).join('');
  document.querySelector('.sidebar-more').open = false;
  customExportDialog.showModal();
}

async function submitCustomExport(event) {
  event.preventDefault();
  const columns = [...document.querySelectorAll('[name="export-column"]:checked')].map((input) => input.value);
  if (columns.length === 0) {
    showToast('Select at least one column to export');
    return;
  }
  try {
    const result = await window.crmStorage.exportCustom({
      columns,
      owner: document.querySelector('#export-owner').value,
      stage: document.querySelector('#export-stage').value
    });
    if (result.canceled) return;
    customExportDialog.close();
    if (result.count === 0) {
      showToast('No clients match those export filters');
      return;
    }
    showToast(`Exported ${result.count} clients to Excel and CSV`);
  } catch (error) {
    console.error('Could not export custom client data:', error);
    showToast('Could not export client data. Check folder access and try again.');
  }
}

async function importExcel() {
  if (!window.crmStorage?.importExcel) {
    const fileInput = document.querySelector('#excel-import-file');
    fileInput.value = '';
    fileInput.click();
    return;
  }
  try {
    const result = await window.crmStorage.importExcel();
    if (result.canceled) return;
    document.querySelector('.sidebar-more').open = false;
    if (!result.importedContacts && !result.importedActivities) {
      showToast('No new clients or activities were found');
      return;
    }
    const normalized = await window.crmStorage.load();
    state.contacts = assignMissingClientCodes(normalized.contacts.map(normalizeContact));
    state.activities = normalized.activities;
    render();
    refreshDriveStatus();
    showToast(`Imported ${result.importedContacts} clients and ${result.importedActivities} activities`);
  } catch (error) {
    console.error('Could not import Excel data:', error);
    showToast(`Could not import: ${error.message}`);
  }
}

function importCellValue(value, key) {
  if (value instanceof Date && (key === 'date' || key.endsWith('At') || key === 'dueDate' || key === 'renewalDate')) {
    return localDateValue(value);
  }
  if (value && typeof value === 'object') {
    if (value.text != null) return value.text;
    if (value.result != null) return value.result;
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('');
  }
  return value ?? '';
}

function parseImportCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const source = String(text).replace(/^\uFEFF/, '');
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '"') {
      if (quoted && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === ',' && !quoted) {
      row.push(field);
      field = '';
    } else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && source[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some((value) => String(value).trim())) rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  row.push(field);
  if (row.some((value) => String(value).trim())) rows.push(row);
  return rows;
}

function importRowsToRecords(rows, definitions) {
  if (rows.length < 2) return [];
  const normalizeHeader = (value) => String(value).trim().toLowerCase();
  const fields = new Map(definitions.flatMap(({ key, header }) => [
    [normalizeHeader(key), key],
    [normalizeHeader(header), key]
  ]));
  return rows.slice(1).map((row) => {
    const record = {};
    rows[0].forEach((header, index) => {
      const key = fields.get(normalizeHeader(header));
      if (key) record[key] = importCellValue(row[index], key);
    });
    if (record.services && !Array.isArray(record.services)) {
      record.services = String(record.services).split(',').map((service) => service.trim()).filter(Boolean);
    }
    if (record.value !== undefined) record.value = Number(record.value || 0);
    if (record.portfolioValue !== undefined) record.portfolioValue = Number(record.portfolioValue || 0);
    return record;
  }).filter((record) => Object.values(record).some((value) => value !== '' && value != null));
}

async function readBrowserImport(file) {
  const extension = file.name.split('.').pop().toLowerCase();
  if (extension === 'csv') {
    return { contacts: importRowsToRecords(parseImportCsv(await file.text()), exportColumnDefinitions), activities: [] };
  }
  if (extension !== 'xlsx') throw new Error('Choose an .xlsx or .csv file');
  if (!window.ExcelJS) throw new Error('Excel import could not load its workbook reader. Reload the page and try again.');
  const workbook = new window.ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const readSheet = (worksheet, definitions) => {
    if (!worksheet) return [];
    const headers = [];
    worksheet.getRow(1).eachCell({ includeEmpty: true }, (cell, column) => { headers[column - 1] = cell.text; });
    const rows = [headers];
    worksheet.eachRow((row, rowNumber) => {
      if (rowNumber > 1) rows.push(headers.map((_, index) => importCellValue(row.getCell(index + 1).value, '')));
    });
    return importRowsToRecords(rows, definitions);
  };
  const contactsSheet = ['Clients', 'Client', 'Contacts', 'Pipeline', 'Cold Calls', 'Cold Call']
    .map((name) => workbook.getWorksheet(name))
    .find(Boolean);
  const activitiesSheet = workbook.getWorksheet('Activity') || workbook.getWorksheet('Activities');
  return {
    contacts: readSheet(contactsSheet, exportColumnDefinitions),
    activities: readSheet(activitiesSheet, [
      { key: 'id', header: 'ID' },
      { key: 'contactId', header: 'Contact ID' },
      { key: 'text', header: 'Activity' },
      { key: 'date', header: 'Date' }
    ])
  };
}

async function mergeBrowserImport({ contacts: incomingContacts, activities: incomingActivities }) {
  const contacts = state.contacts.map((contact) => ({ ...contact }));
  const activities = state.activities.map((activity) => ({ ...activity }));
  const byId = new Map(contacts.map((contact) => [String(contact.id), contact]));
  const byCode = new Map(contacts.map((contact) => [String(contact.clientCode || '').trim(), contact]));
  const importedIdMap = new Map();
  const usedCodes = new Set(contacts.map((contact) => String(contact.clientCode || '').trim()).filter(Boolean));
  let sequence = 1;
  let importedContactCount = 0;

  for (const incoming of incomingContacts) {
    if (!String(incoming.name || '').trim()) continue;
    const code = String(incoming.clientCode || '').trim();
    const existing = (incoming.id && byId.get(String(incoming.id))) || (code && byCode.get(code));
    if (existing) {
      if (incoming.id) importedIdMap.set(String(incoming.id), existing);
      importedContactCount += 1;
      for (const [key, value] of Object.entries(incoming)) {
        if (key !== 'id' && value !== '' && value != null) existing[key] = value;
      }
      continue;
    }

    let clientCode = code;
    if (!clientCode || usedCodes.has(clientCode)) {
      do {
        clientCode = `ANGH-${String(sequence).padStart(6, '0')}`;
        sequence += 1;
      } while (usedCodes.has(clientCode));
    }
    const contact = normalizeContact({
      ...incoming,
      id: incoming.id && !byId.has(String(incoming.id)) ? String(incoming.id) : `c-${crypto.randomUUID()}`,
      clientCode,
      name: String(incoming.name).trim(),
      value: Number(incoming.value || 0),
      portfolioValue: Number(incoming.portfolioValue || 0),
      createdAt: incoming.createdAt || localDateValue(new Date())
    });
    contacts.unshift(contact);
    importedContactCount += 1;
    if (incoming.id) importedIdMap.set(String(incoming.id), contact);
    byId.set(String(contact.id), contact);
    byCode.set(clientCode, contact);
    usedCodes.add(clientCode);
  }

  const activityIds = new Set(activities.map((activity) => String(activity.id)));
  let importedActivityCount = 0;
  for (const incoming of incomingActivities) {
    const contact = importedIdMap.get(String(incoming.contactId || '')) || byId.get(String(incoming.contactId || ''));
    if (!contact || !String(incoming.text || '').trim() || (incoming.id && activityIds.has(String(incoming.id)))) continue;
    const activity = {
      id: incoming.id && !activityIds.has(String(incoming.id)) ? String(incoming.id) : `a-${crypto.randomUUID()}`,
      contactId: contact.id,
      text: String(incoming.text).trim(),
      date: String(incoming.date || localDateValue(new Date())).slice(0, 10)
    };
    activities.unshift(activity);
    activityIds.add(activity.id);
    importedActivityCount += 1;
  }
  state.contacts = contacts;
  state.activities = activities;
  const saved = await persist();
  if (!saved.saved) throw new Error('Imported data could not be saved in this browser.');
  return { importedContacts: importedContactCount, importedActivities: importedActivityCount };
}

async function importBrowserFile(event) {
  const [file] = event.target.files || [];
  if (!file) return;
  try {
    const counts = await mergeBrowserImport(await readBrowserImport(file));
    document.querySelector('.sidebar-more').open = false;
    render();
    showToast(`Imported ${counts.importedContacts} clients and ${counts.importedActivities} activities`);
  } catch (error) {
    console.error('Could not import Excel data:', error);
    showToast(`Could not import: ${error.message}`);
  }
}

document.querySelectorAll('.nav-item').forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
document.querySelector('#mobile-add-client').addEventListener('click', () => openRecord());
const sidebarBrand = document.querySelector('.sidebar-brand');
const appShell = document.querySelector('.app-shell');
function updateSidebarToggle() {
  const collapsed = window.matchMedia('(min-width: 761px)').matches
    && appShell.classList.contains('sidebar-collapsed');
  sidebarBrand.setAttribute('aria-expanded', String(!collapsed));
  sidebarBrand.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
}
window.addEventListener('resize', updateSidebarToggle);
sidebarBrand.addEventListener('click', () => {
  if (window.matchMedia('(min-width: 761px)').matches) {
    appShell.classList.toggle('sidebar-collapsed');
    updateSidebarToggle();
    return;
  }
  appShell.classList.remove('sidebar-collapsed');
  updateSidebarToggle();
  setView('overview');
});
document.addEventListener('input', (event) => {
  if (!(event.target instanceof HTMLInputElement) || !event.target.hasAttribute('data-global-search')) return;
  const searchInput = event.target;
  const selectionStart = searchInput.selectionStart;
  const selectionEnd = searchInput.selectionEnd;
  searchQuery = searchInput.value;
  if (searchQuery && activeView !== 'contacts') setView('contacts');
  else if (activeView === 'contacts') renderContacts();
  const updatedSearchInput = document.getElementById(searchInput.id);
  document.querySelectorAll('[data-global-search]').forEach((input) => {
    if (input !== updatedSearchInput) input.value = searchQuery;
  });
  if (searchInput !== updatedSearchInput) {
    updatedSearchInput.focus({ preventScroll: true });
    updatedSearchInput.setSelectionRange(selectionStart, selectionEnd);
  }
});
document.querySelector('#export-button').addEventListener('click', exportContacts);
document.querySelector('#import-excel-button').addEventListener('click', importExcel);
document.querySelector('#excel-import-file').addEventListener('change', importBrowserFile);
document.querySelector('#custom-export-button').addEventListener('click', openCustomExport);
document.querySelector('#drive-settings-button').addEventListener('click', openDriveSettings);
document.querySelector('#drive-close').addEventListener('click', () => document.querySelector('#drive-dialog').close());
document.querySelector('#drive-cancel').addEventListener('click', () => document.querySelector('#drive-dialog').close());
document.querySelector('#drive-form').addEventListener('submit', connectGoogleDrive);
document.querySelector('#drive-backup-now').addEventListener('click', backupToGoogleDrive);
document.querySelector('#drive-disconnect').addEventListener('click', disconnectGoogleDrive);
document.querySelector('#custom-export-close').addEventListener('click', () => customExportDialog.close());
document.querySelector('#custom-export-cancel').addEventListener('click', () => customExportDialog.close());
customExportForm.addEventListener('submit', submitCustomExport);
document.querySelector('#export-select-all').addEventListener('click', () => {
  document.querySelectorAll('[name="export-column"]').forEach((input) => { input.checked = true; });
});
document.querySelector('#export-select-none').addEventListener('click', () => {
  document.querySelectorAll('[name="export-column"]').forEach((input) => { input.checked = false; });
});
const schemeToggle = document.querySelector('#scheme-toggle');
const schemeToggleLabel = document.querySelector('#scheme-toggle-label');
const savedScheme = localStorage.getItem('angh-color-scheme');
document.documentElement.dataset.theme = savedScheme === 'dark' ? 'dark' : 'light';
schemeToggle.setAttribute('aria-pressed', String(savedScheme === 'dark'));
schemeToggleLabel.textContent = savedScheme === 'dark' ? 'Use light scheme' : 'Use dark scheme';
schemeToggle.addEventListener('click', () => {
  const isDark = document.documentElement.dataset.theme !== 'dark';
  const scheme = isDark ? 'dark' : 'light';
  document.documentElement.dataset.theme = scheme;
  localStorage.setItem('angh-color-scheme', scheme);
  schemeToggle.setAttribute('aria-pressed', String(isDark));
  schemeToggleLabel.textContent = isDark ? 'Use light scheme' : 'Use dark scheme';
});
document.querySelector('#dialog-close').addEventListener('click', () => dialog.close());
document.querySelector('#cancel-record').addEventListener('click', () => dialog.close());
recordForm.addEventListener('submit', saveRecord);
viewRoot.addEventListener('click', (event) => {
  const viewLink = event.target.closest('[data-view-link]');
  if (viewLink) return setView(viewLink.dataset.viewLink);
  const filter = event.target.closest('[data-filter]');
  if (filter) {
    contactFilter = filter.dataset.filter;
    return renderContacts();
  }
  const action = event.target.closest('[data-action]');
  if (!action) return;
  if (action.dataset.action === 'add') openRecord();
  if (action.dataset.action === 'edit') openRecord(state.contacts.find((contact) => contact.id === action.dataset.id));
  if (action.dataset.action === 'delete') deleteRecord(action.dataset.id);
  if (action.dataset.action === 'log-activity') openActivity(action.dataset.id);
  if (action.dataset.action === 'log-call') openActivity(action.dataset.id, 'Call');
  if (action.dataset.action === 'complete-followup') completeFollowup(action.dataset.id);
  if (action.dataset.action === 'snooze-followup') snoozeFollowup(action.dataset.id);
});
document.querySelector('#activity-close').addEventListener('click', () => activityDialog.close());
document.querySelector('#activity-cancel').addEventListener('click', () => activityDialog.close());
activityForm.addEventListener('submit', saveActivity);
document.querySelector('#activity-type').addEventListener('change', updateCallFields);
document.querySelector('#activity-outcome').addEventListener('change', updateCallFields);
document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    const searchSelector = window.matchMedia('(max-width: 760px)').matches
      ? '#global-search-mobile'
      : '#global-search';
    document.querySelector(searchSelector).focus();
  }
});

loadAppVersion();
initialize();