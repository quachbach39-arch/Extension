// ============================================================
//  UNIFIED SIDEBAR CONTROLLER — Combines Tracker & Sniffer UI
// ============================================================

// ────────────────────────────────────────────────────────────
//  SECTION SWITCHER (Tracker vs Inbox vs AutoPost)
// ────────────────────────────────────────────────────────────
const mainTabTrackerBtn = document.getElementById('main-tab-tracker-btn');
const mainTabInboxBtn = document.getElementById('main-tab-inbox-btn');
const mainTabAutoPostBtn = document.getElementById('main-tab-autopost-btn');
const mainTabSettingsBtn = document.getElementById('main-tab-settings-btn');
const sectionTracker = document.getElementById('section-tracker');
const sectionInbox = document.getElementById('section-inbox');
const sectionAutoPost = document.getElementById('section-autopost');
const sectionSettings = document.getElementById('section-settings');

function switchMainTab(active) {
  [mainTabTrackerBtn, mainTabInboxBtn, mainTabAutoPostBtn, mainTabSettingsBtn].forEach(b => b && b.classList.remove('active'));
  [sectionTracker, sectionInbox, sectionAutoPost, sectionSettings].forEach(s => { if (s) s.style.display = 'none'; });
  if (active === 'tracker') {
    mainTabTrackerBtn && mainTabTrackerBtn.classList.add('active');
    sectionTracker && (sectionTracker.style.display = 'flex');
  } else if (active === 'inbox') {
    mainTabInboxBtn && mainTabInboxBtn.classList.add('active');
    sectionInbox && (sectionInbox.style.display = 'flex');
  } else if (active === 'autopost') {
    mainTabAutoPostBtn && mainTabAutoPostBtn.classList.add('active');
    sectionAutoPost && (sectionAutoPost.style.display = 'flex');
  } else if (active === 'settings') {
    mainTabSettingsBtn && mainTabSettingsBtn.classList.add('active');
    sectionSettings && (sectionSettings.style.display = 'flex');
  }
}

mainTabTrackerBtn && mainTabTrackerBtn.addEventListener('click', () => switchMainTab('tracker'));
mainTabInboxBtn && mainTabInboxBtn.addEventListener('click', () => switchMainTab('inbox'));
mainTabAutoPostBtn && mainTabAutoPostBtn.addEventListener('click', () => switchMainTab('autopost'));
mainTabSettingsBtn && mainTabSettingsBtn.addEventListener('click', () => switchMainTab('settings'));

// ── Messenger Recent Panel ────────────────────────────────────────────────
let messengerRecentConvs = []; // [{threadId, name, preview, avatar, isE2EE, isUnread, userId}]

function renderMessengerRecent() {
  const el = document.getElementById('messenger-recent');
  const statusEl = document.getElementById('messenger-status');
  if (!el) return;

  if (messengerRecentConvs.length === 0) {
    el.innerHTML = `<div style="padding:12px;color:var(--muted);font-size:11px;text-align:center;">⏳ Đang chờ Messenger load...</div>`;
    return;
  }

  if (statusEl) statusEl.textContent = `${messengerRecentConvs.length} cuộc trò chuyện`;

  el.innerHTML = messengerRecentConvs.map(conv => {
    const avatarHtml = conv.avatar
      ? `<img src="${conv.avatar}" style="width:32px;height:32px;border-radius:50%;object-fit:cover;flex-shrink:0;border:1px solid rgba(0,240,255,0.2);" />`
      : `<div style="width:32px;height:32px;border-radius:50%;background:rgba(0,240,255,0.1);display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:14px;font-weight:700;color:var(--accent);">${(conv.name||'?')[0].toUpperCase()}</div>`;
    const badge = conv.isE2EE
      ? `<span style="font-size:8px;background:rgba(251,146,60,0.15);border:1px solid rgba(251,146,60,0.3);color:#fb923c;border-radius:4px;padding:1px 4px;margin-left:4px;">E2EE</span>`
      : '';
    const unreadDot = conv.isUnread
      ? `<span style="width:7px;height:7px;background:var(--accent);border-radius:50%;flex-shrink:0;"></span>` : '';
    const uidBadge = conv.userId
      ? `<span style="font-size:9px;font-family:monospace;color:#10b981;background:rgba(16,185,129,0.1);border:1px solid rgba(16,185,129,0.2);border-radius:3px;padding:1px 4px;">UID: ${conv.userId}</span>`
      : `<span style="font-size:9px;color:var(--muted);">TID: ${conv.threadId}</span>`;
    return `
      <div style="display:flex;align-items:center;gap:10px;padding:9px 14px;border-bottom:1px solid rgba(255,255,255,0.02);cursor:pointer;transition:background 0.2s;" onmouseenter="this.style.background='rgba(22,36,67,0.5)'" onmouseleave="this.style.background='transparent'">
        ${avatarHtml}
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;gap:4px;margin-bottom:2px;">
            <span style="font-size:12px;font-weight:600;color:#f1f5f9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:120px;">${conv.name}</span>
            ${badge}
            ${unreadDot}
          </div>
          <div style="font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${conv.preview || '(Chưa có tin nhắn)'}</div>
          <div style="margin-top:3px;">${uidBadge}</div>
        </div>
      </div>
    `;
  }).join('');

  // Update settings messenger status
  const dot = document.getElementById('settings-messenger-dot');
  const st = document.getElementById('settings-messenger-status');
  if (dot) { dot.style.background = 'var(--green)'; dot.style.boxShadow = '0 0 6px var(--green)'; }
  if (st) st.textContent = `Đang theo dõi ${messengerRecentConvs.length} cuộc trò chuyện`;
}

// ────────────────────────────────────────────────────────────
//  PART 1: SCRAPER TRACKER CONTROLLER (CheckDom)
// ────────────────────────────────────────────────────────────
const itemsMap = {
  NOTIF: new Map(),
  REQUESTS: new Map(),
  FILTERED: new Map()
};

const map = { NOTIF: 'n', REQUESTS: 'r', FILTERED: 's' };

const isInitialLoad = {
  NOTIF: true,
  REQUESTS: true,
  FILTERED: true
};

let currentIp = '127.0.0.1';
let currentPort = '8765';
let myUserId = '';
let myUserVirtualName = '';

let ws = null;
let wsPingInterval = null;
let wsReconnectTimeout = null;

const logActivity = (message) => {
  const logsDiv = document.getElementById('logs');
  if (!logsDiv) return;

  if (logsDiv.innerHTML.includes('Waiting for activity...')) {
    logsDiv.innerHTML = '';
  }

  const now = new Date();
  const timeStr = now.toTimeString().split(' ')[0];

  const logLine = document.createElement('div');
  logLine.style.marginBottom = '2px';
  logLine.innerHTML = `<span style="color: #8a8d91;">[${timeStr}]</span> ${message}`;

  logsDiv.appendChild(logLine);

  while (logsDiv.children.length > 50) {
    logsDiv.removeChild(logsDiv.firstChild);
  }

  logsDiv.scrollTop = logsDiv.scrollHeight;
};

const connectWebSocket = () => {
  if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) {
    return;
  }

  const url = `ws://${currentIp}:${currentPort}/ws`;
  logActivity(`WS: Connecting to ${url}...`);
  ws = new WebSocket(url);

  ws.onopen = () => {
    logActivity(`<span style="color: #39ff14; font-weight: bold;">WS: Connected to client at ${currentIp}:${currentPort}</span>`);
    // Update Settings dot
    const d = document.getElementById('settings-ws-dot');
    const s = document.getElementById('settings-ws-status');
    if (d) { d.style.background = 'var(--green)'; d.style.boxShadow = '0 0 6px var(--green)'; }
    if (s) s.textContent = `Kết nối: ${currentIp}:${currentPort}`;
    // Start Ping-Pong
    if (wsPingInterval) clearInterval(wsPingInterval);
    wsPingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ping" }));
      }
    }, 10000);
  };

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === "pong") {
        // Ping response
      }
    } catch (e) {}
  };

  ws.onclose = () => {
    logActivity('<span style="color: #ff3b30; font-weight: bold;">WS: Disconnected. Retrying in 5s...</span>');
    // Update Settings dot
    const d = document.getElementById('settings-ws-dot');
    const s = document.getElementById('settings-ws-status');
    if (d) { d.style.background = 'var(--red)'; d.style.boxShadow = '0 0 6px var(--red)'; }
    if (s) s.textContent = 'Mất kết nối';
    if (wsPingInterval) {
      clearInterval(wsPingInterval);
      wsPingInterval = null;
    }
    
    if (wsReconnectTimeout) clearTimeout(wsReconnectTimeout);
    wsReconnectTimeout = setTimeout(connectWebSocket, 5000);
  };

  ws.onerror = (error) => {
    logActivity(`<span style="color: #ff3b30;">WS Error: Connection failed.</span>`);
  };
};

const sendToWebSocket = (source, itemObj) => {
  // Handled by background.js automatically now.
};

// Set up Save and Connect button
const wsSaveBtn = document.getElementById('ws-save');
if (wsSaveBtn) {
  wsSaveBtn.onclick = () => {
    const ipInput = document.getElementById('ws-ip').value.trim();
    const portInput = document.getElementById('ws-port').value.trim();

    currentIp = ipInput || 'localhost';
    currentPort = portInput || '8765';

    chrome.storage.local.set({ ws_ip: currentIp, ws_port: currentPort }, () => {
      logActivity(`WS: Config saved. Connecting to ws://${currentIp}:${currentPort}...`);
      
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
        ws = null;
      }
      if (wsPingInterval) {
        clearInterval(wsPingInterval);
        wsPingInterval = null;
      }
      if (wsReconnectTimeout) {
        clearTimeout(wsReconnectTimeout);
        wsReconnectTimeout = null;
      }

      connectWebSocket();
      chrome.runtime.sendMessage({ action: 'RECONNECT_TRACKER' });
    });
  };
}

// Load saved config on startup
chrome.storage.local.get(['ws_ip', 'ws_port', 'myUserId', 'myUserVirtualName', 'broker_address'], (res) => {
  if (res.ws_ip) {
    currentIp = res.ws_ip === 'localhost' ? '127.0.0.1' : res.ws_ip;
  } else {
    currentIp = '127.0.0.1';
  }
  if (res.ws_port) currentPort = res.ws_port;
  if (res.myUserId) myUserId = res.myUserId;
  if (res.myUserVirtualName) myUserVirtualName = res.myUserVirtualName;

  const ipEl = document.getElementById('ws-ip');
  const portEl = document.getElementById('ws-port');
  if (ipEl) ipEl.value = currentIp;
  if (portEl) portEl.value = currentPort;

  // Sync Settings tab IP input
  const settingsIp = document.getElementById('settings-ip');
  if (settingsIp) settingsIp.value = currentIp;
  updateSettingsPreviews(currentIp);

  connectWebSocket();
});

// ── Settings Tab Logic ─────────────────────────────────────────────────
function updateSettingsPreviews(ip) {
  const wsPreview = document.getElementById('settings-ws-preview');
  const brokerPreview = document.getElementById('settings-broker-preview');
  const displayIp = ip || 'localhost';
  if (wsPreview) wsPreview.textContent = `${displayIp}:8765`;
  if (brokerPreview) brokerPreview.textContent = `${displayIp}:8002`;
}

const settingsIpInput = document.getElementById('settings-ip');
if (settingsIpInput) {
  settingsIpInput.addEventListener('input', () => {
    updateSettingsPreviews(settingsIpInput.value.trim() || 'localhost');
  });
}

const settingsSaveBtn = document.getElementById('settings-save-btn');
if (settingsSaveBtn) {
  settingsSaveBtn.onclick = () => {
    const rawIp = (settingsIpInput ? settingsIpInput.value.trim() : '') || 'localhost';
    const wsIp = rawIp === 'localhost' ? '127.0.0.1' : rawIp;
    const wsPort = '8765';
    const brokerAddr = `${rawIp}:8002`;

    // Update runtime vars
    currentIp = wsIp;
    currentPort = wsPort;

    // Save to storage
    chrome.storage.local.set({
      ws_ip: wsIp,
      ws_port: wsPort,
      broker_address: brokerAddr
    }, () => {
      logActivity(`<span style="color:#00f0ff;">SETTINGS: Đã lưu — WS: ${wsIp}:${wsPort} | Broker: ${brokerAddr}</span>`);

      // Update old input fields too (hidden in tracker section)
      const ipEl = document.getElementById('ws-ip');
      const portEl = document.getElementById('ws-port');
      if (ipEl) ipEl.value = wsIp;
      if (portEl) portEl.value = wsPort;

      // Reconnect Tracker WS
      connectWebSocket();
      chrome.runtime.sendMessage({ action: 'RECONNECT_TRACKER' });

      // Reconnect Broker
      chrome.runtime.sendMessage({ action: 'RECONNECT_BROKER', address: brokerAddr }, () => {});

      // Visual feedback
      settingsSaveBtn.textContent = '✅ Đã lưu!';
      setTimeout(() => { settingsSaveBtn.textContent = '💾 Lưu & Kết nối'; }, 2000);
    });
  };
}


// Set up Clear Logs button click handler
const clearLogsBtn = document.getElementById('clear-logs');
if (clearLogsBtn) {
  clearLogsBtn.onclick = () => {
    const logsDiv = document.getElementById('logs');
    if (logsDiv) logsDiv.innerHTML = '<div style="color: #8a8d91;">Cleared.</div>';
  };
}

const triggerTabScrapes = () => {
  const targets = [
    { pattern: '*://*.facebook.com/notifications*', label: 'Facebook' },
    { pattern: '*://*.messenger.com/requests*', label: 'Messenger Requests' },
    { pattern: '*://*.messenger.com/message_requests*', label: 'Messenger Requests' }
  ];

  const messagedTabIds = new Set();

  targets.forEach(target => {
    chrome.tabs.query({ url: target.pattern }, (tabs) => {
      tabs.forEach(tab => {
        if (messagedTabIds.has(tab.id)) return;
        messagedTabIds.add(tab.id);

        chrome.tabs.sendMessage(tab.id, { type: "TRIGGER_SCRAPE" }, (response) => {
          if (chrome.runtime.lastError) {
            logActivity(`SYSTEM: Tab for ${target.label} is still loading or sleeping...`);
          }
        });
      });
    });
  });
};

const triggerMessengerScan = () => {
  chrome.tabs.query({ url: '*://*.messenger.com/*' }, (tabs) => {
    tabs.forEach(tab => {
      chrome.tabs.sendMessage(tab.id, { type: "TRIGGER_MESSENGER_SCAN" }, () => {
        // Suppress errors for sleeping or loading tabs
        if (chrome.runtime.lastError) {}
      });
    });
  });
};

const goBtn = document.getElementById('go');
if (goBtn) {
  goBtn.onclick = () => {
    goBtn.innerText = 'SCANNING...';
    goBtn.disabled = true;

    logActivity('<span style="color: #0866ff; font-weight: bold;">SYSTEM: Manual scan started. Triggers tab checks via background.</span>');

    // Reset initial load state
    isInitialLoad.NOTIF = true;
    isInitialLoad.REQUESTS = true;
    isInitialLoad.FILTERED = true;

    // Clear previous results
    itemsMap.NOTIF.clear();
    itemsMap.REQUESTS.clear();
    itemsMap.FILTERED.clear();

    const nEl = document.getElementById('n');
    const rEl = document.getElementById('r');
    const sEl = document.getElementById('s');
    if (nEl) nEl.innerHTML = '<i>Scanning...</i>';
    if (rEl) rEl.innerHTML = '<i>Scanning...</i>';
    if (sEl) sEl.innerHTML = '<i>Scanning...</i>';

    // Trigger tab checks via background
    chrome.runtime.sendMessage({ action: 'ENSURE_SCANNING_TABS' }, () => {
      setTimeout(() => {
        triggerTabScrapes();
        triggerMessengerScan();
      }, 1500);
    });

    setTimeout(() => {
      goBtn.innerText = 'START SCAN';
      goBtn.disabled = false;
    }, 5000);
  };
}

const renderSource = (source) => {
  const el = document.getElementById(map[source]);
  if (!el) return;

  const items = Array.from(itemsMap[source].values());
  if (items.length === 0) {
    el.innerHTML = '<i>No items found</i>';
    return;
  }

  const html = items.map(itemObj => {
    if (typeof itemObj === 'string') {
        return `<div class="item"><div class="item-content"><div class="item-title">${itemObj}</div></div></div>`;
    }
    
    const avatarSrc = ensureAbsoluteUrl(itemObj.avatar);
    const avatarHtml = avatarSrc ? `<img class="item-avatar" src="${avatarSrc}" />` : `<div class="item-avatar"></div>`;
    const dotHtml = itemObj.isUnread !== false ? `<div class="item-dot"></div>` : '';
    const timeHtml = itemObj.time ? `<span style="font-weight:normal">· ${itemObj.time}</span>` : '';
    const msgClass = source === 'NOTIF' ? 'notif-item' : '';
    
    let messagePart = '';
    if (itemObj.message) {
        messagePart = `<div class="item-message">${itemObj.message} ${timeHtml}</div>`;
    } else if (itemObj.time) {
        messagePart = `<div class="item-meta">${itemObj.time}</div>`;
    }

    let titleHtml = `<div class="item-title">${itemObj.title}</div>`;
    if (source !== 'NOTIF') {
        let idBadgeHtml = '';
        if (itemObj.id && !itemObj.id.includes('::')) {
            idBadgeHtml = `<span style="font-size: 10px; background: #e4e6eb; color: #1877f2; border: 1px solid #ced0d4; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-family: monospace; flex-shrink: 0;">ID: ${itemObj.id}</span>`;
        }
        titleHtml = `
          <div class="item-title" style="display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%;">
            <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${itemObj.title}</span>
            ${idBadgeHtml}
          </div>
        `;
    }

    return `
      <div class="item ${msgClass}">
        ${avatarHtml}
        <div class="item-content">
          ${titleHtml}
          ${messagePart}
        </div>
        ${dotHtml}
      </div>
    `;
  }).join('');

  el.innerHTML = html;
};

// ────────────────────────────────────────────────────────────
//  PART 2: INTERCEPTED CHAT CONTROLLER (ExtensionTesst1)
// ────────────────────────────────────────────────────────────
let inboxMap     = {};
let rawLogs      = [];
let currentTarget = null; // { threadId, actorId, name } (active inbox item)
let selectedLog   = null;   // active log item
let currentTab    = 'inbox'; // 'inbox' or 'logs' or 'spam'

const inboxDiv        = document.getElementById('inbox-list');
const logsListDiv     = document.getElementById('logs-list');
const spamPymkDiv     = document.getElementById('spam-pymk-list');
const replyTargetSpan = document.getElementById('replyTarget');
const msgInput        = document.getElementById('msgInput');
const sendBtn         = document.getElementById('sendBtn');
const statusDiv       = document.getElementById('status');
const searchInput     = document.getElementById('searchInput');

// ── Detail Pane Elements
const detailEmpty          = document.getElementById('detailEmpty');
const detailContent        = document.getElementById('detailContent');
const detailAvatar         = document.getElementById('detailAvatar');
const detailAvatarFallback = document.getElementById('detailAvatarFallback');
const detailName           = document.getElementById('detailName');
const detailUid            = document.getElementById('detailUid');
const detailThreadId       = document.getElementById('detailThreadId');
const detailThreadRow      = document.getElementById('detailThreadRow');
const openFbChatBtn        = document.getElementById('openFbChatBtn');
const copyUidBtn           = document.getElementById('copyUidBtn');
const copyThreadBtn        = document.getElementById('copyThreadBtn');

// ── Log Detail Elements
const detailLogContent     = document.getElementById('detailLogContent');
const logDetailTime        = document.getElementById('logDetailTime');
const logDetailSource      = document.getElementById('logDetailSource');
const logDetailTopic       = document.getElementById('logDetailTopic');
const logDetailJson        = document.getElementById('logDetailJson');
const copyRawLogBtn        = document.getElementById('copyRawLogBtn');

// Handle avatar loading errors gracefully
if (detailAvatar) {
  detailAvatar.onerror = () => {
    detailAvatar.style.display = 'none';
    if (detailAvatarFallback) detailAvatarFallback.style.display = 'flex';
  };
}

// Escape HTML utility
function esc(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Get Avatar URL utility
function getAvatarUrl(actorId, threadId) {
  const id = actorId || threadId;
  if (id && /^\d+$/.test(id) && id.length > 5) {
    return `https://graph.facebook.com/${id}/picture?type=large`;
  }
  return null;
}

function ensureAbsoluteUrl(url) {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) {
    return url;
  }
  const prefix = url.startsWith('/') ? '' : '/';
  return 'https://www.facebook.com' + prefix + url;
}

// Load inbox from background
async function loadInbox() {
  try {
    const res = await chrome.runtime.sendMessage({ action: 'GET_INBOX' });
    inboxMap  = res?.inbox || {};
  } catch {
    inboxMap = {};
  }
  renderInbox(currentTab === 'inbox' ? searchInput.value : '');
}

// Load logs from local storage
async function loadLogs() {
  return new Promise((resolve) => {
    chrome.storage.local.get({ messages: [] }, (res) => {
      rawLogs = res.messages || [];
      resolve();
    });
  });
}

// Render full inbox list
function renderInbox(filter = '') {
  if (!inboxDiv) return;
  
  let entries = Object.values(inboxMap)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  if (filter) {
    const q = filter.toLowerCase();
    entries = entries.filter(e =>
      (e.senderName || '').toLowerCase().includes(q) ||
      (e.body || '').toLowerCase().includes(q)
    );
  }

  if (entries.length === 0) {
    inboxDiv.innerHTML = `
      <div class="empty">
        <span class="pulse-dot"></span>
        Đang lắng nghe traffic Facebook / Messenger...
      </div>`;
    return;
  }

  inboxDiv.innerHTML = '';
  entries.forEach(entry => renderCard(entry));
}

// Render one inbox card
function renderCard(entry) {
  const isOut   = entry.direction === 'OUTBOUND';
  const name    = entry.senderName || (isOut ? 'Bạn' : `Thread ${entry.threadId || '?'}`);
  const initial = (name.charAt(0) || '?').toUpperCase();
  const isSelected = currentTarget && currentTarget.threadId === entry.threadId;

  const card = document.createElement('div');
  card.className = 'inbox-card' + (isOut ? ' outbound' : '') + (isSelected ? ' selected' : '');
  card.dataset.thread = entry.threadId || '';

  const avatarUrl = ensureAbsoluteUrl(entry.customerAvatar) || getAvatarUrl(entry.actorId, entry.threadId);
  const avatarHtml = avatarUrl 
    ? `<div class="avatar">
         <img class="avatar-img" src="${avatarUrl}" alt="Avatar" />
         <div class="avatar-fallback" style="display:none;">${esc(initial)}</div>
       </div>`
    : `<div class="avatar">
         <div class="avatar-fallback">${esc(initial)}</div>
       </div>`;

  card.innerHTML = `
    ${avatarHtml}
    <div class="content">
      <div class="name-time">
        <span class="name">${esc(name)}</span>
        <span class="time">${esc(entry.time || '')}</span>
      </div>
      <div class="msg-preview">${isOut ? '📤' : '💬'} ${esc(entry.body || '(media)')}</div>
      <div class="meta">
        ${entry.threadId  ? `<span class="uid">Thread: ${esc(entry.threadId)}</span>` : ''}
        ${entry.actorId   ? `<span class="uid">UID: ${esc(entry.actorId)}</span>` : ''}
        <span class="tag source">${esc(entry.label || '')}</span>
      </div>
    </div>
  `;

  const img = card.querySelector('.avatar-img');
  if (img) {
    img.addEventListener('error', () => {
      img.style.display = 'none';
      if (img.nextElementSibling) img.nextElementSibling.style.display = 'flex';
    });
  }

  card.addEventListener('click', () => {
    selectConversation(entry);
  });

  inboxDiv.appendChild(card);
}

// Render logs list
function renderLogs(filter = '') {
  if (!logsListDiv) return;
  
  let entries = [...rawLogs];

  if (filter) {
    const q = filter.toLowerCase();
    entries = entries.filter(e =>
      (e.senderName || '').toLowerCase().includes(q) ||
      (e.content || '').toLowerCase().includes(q) ||
      (e.threadId || '').toLowerCase().includes(q) ||
      (e.topic || '').toLowerCase().includes(q) ||
      (e.sourceLabel || '').toLowerCase().includes(q)
    );
  }

  if (entries.length === 0) {
    logsListDiv.innerHTML = `
      <div class="empty">
        <span class="pulse-dot"></span>
        Chưa có dữ liệu thô nào được ghi lại...
      </div>`;
    return;
  }

  logsListDiv.innerHTML = '';
  entries.forEach(log => {
    const card = document.createElement('div');
    const isSelected = selectedLog && selectedLog.ts === log.ts;
    card.className = 'log-card' + (isSelected ? ' selected' : '');
    card.dataset.ts = log.ts;

    card.innerHTML = `
      <div class="log-card-header">
        <span class="log-card-time">⏱ ${esc(log.time)}</span>
        <span class="tag source">${esc(log.sourceLabel || '')}</span>
      </div>
      <div class="log-card-title">${esc(log.senderName || `Khách hàng (${log.actorId || log.threadId})`)}</div>
      <div class="log-card-content">${esc(log.content || '(Không có nội dung)')}</div>
      <div class="log-card-meta">Thread: ${esc(log.threadId || 'Unknown')}</div>
    `;

    card.addEventListener('click', () => {
      selectLog(log);
    });

    logsListDiv.appendChild(card);
  });
}

// Select and display conversation details
function selectConversation(entry) {
  const isOut = entry.direction === 'OUTBOUND';
  const name = entry.senderName || (isOut ? 'Bạn' : `Thread ${entry.threadId || '?'}`);
  const initial = (name.charAt(0) || '?').toUpperCase();

  currentTarget = {
    threadId: entry.threadId,
    actorId:  entry.actorId,
    name,
  };

  // Switch display state
  if (detailEmpty) detailEmpty.style.display = 'none';
  if (detailLogContent) detailLogContent.style.display = 'none';
  if (detailContent) detailContent.style.display = 'flex';

  if (detailName) detailName.textContent = name;
  if (replyTargetSpan) replyTargetSpan.innerHTML = `👉 Phản hồi nhanh: <strong>${esc(name)}</strong>`;

  // UID / Actor ID display
  if (detailUid) {
    if (entry.actorId) {
      detailUid.textContent = entry.actorId;
      detailUid.closest('.info-row').style.display = 'flex';
    } else {
      detailUid.textContent = '';
      detailUid.closest('.info-row').style.display = 'none';
    }
  }

  // Thread ID display
  if (detailThreadId) {
    if (entry.threadId) {
      detailThreadId.textContent = entry.threadId;
      if (detailThreadRow) detailThreadRow.style.display = 'flex';
      if (openFbChatBtn) {
        openFbChatBtn.href = `https://www.facebook.com/messages/t/${entry.threadId}`;
        openFbChatBtn.style.display = 'inline-flex';
      }
    } else {
      detailThreadId.textContent = '';
      if (detailThreadRow) detailThreadRow.style.display = 'none';
      if (openFbChatBtn) openFbChatBtn.style.display = 'none';
    }
  }

  // Set avatar image or fallback
  const avatarUrl = ensureAbsoluteUrl(entry.customerAvatar) || getAvatarUrl(entry.actorId, entry.threadId);
  if (detailAvatar && detailAvatarFallback) {
    if (avatarUrl) {
      detailAvatar.src = avatarUrl;
      detailAvatar.style.display = 'block';
      detailAvatarFallback.style.display = 'none';
    } else {
      detailAvatar.src = '';
      detailAvatar.style.display = 'none';
      detailAvatarFallback.style.display = 'flex';
    }
    detailAvatarFallback.textContent = initial;
  }

  // Focus message input
  if (msgInput) msgInput.focus();

  // Highlight selected card
  document.querySelectorAll('.inbox-card').forEach(c => {
    if (c.dataset.thread === entry.threadId) {
      c.classList.add('selected');
    } else {
      c.classList.remove('selected');
    }
  });
}

// Select and display raw log details
function selectLog(log) {
  selectedLog = log;

  if (detailEmpty) detailEmpty.style.display = 'none';
  if (detailContent) detailContent.style.display = 'none';
  if (detailLogContent) detailLogContent.style.display = 'flex';

  if (logDetailTime) logDetailTime.textContent = log.time || '';
  if (logDetailSource) logDetailSource.textContent = log.sourceLabel || '';
  if (logDetailTopic) logDetailTopic.textContent = log.topic || 'Không có';
  
  if (logDetailJson) logDetailJson.textContent = log.rawPayload || JSON.stringify(log, null, 2);

  document.querySelectorAll('.log-card').forEach(c => {
    if (c.dataset.ts === String(log.ts)) {
      c.classList.add('selected');
    } else {
      c.classList.remove('selected');
    }
  });
}

// Copy buttons listeners
if (copyUidBtn) {
  copyUidBtn.addEventListener('click', () => {
    const uid = detailUid ? detailUid.textContent : null;
    if (uid) {
      navigator.clipboard.writeText(uid);
      showStatus('📋 Đã copy UID!', 'ok');
      setTimeout(() => showStatus('', ''), 2000);
    }
  });
}

if (copyThreadBtn) {
  copyThreadBtn.addEventListener('click', () => {
    const tid = detailThreadId ? detailThreadId.textContent : null;
    if (tid) {
      navigator.clipboard.writeText(tid);
      showStatus('📋 Đã copy Thread ID!', 'ok');
      setTimeout(() => showStatus('', ''), 2000);
    }
  });
}

if (copyRawLogBtn) {
  copyRawLogBtn.addEventListener('click', () => {
    if (selectedLog) {
      const rawData = selectedLog.rawPayload || JSON.stringify(selectedLog, null, 2);
      navigator.clipboard.writeText(rawData);
      showStatus('📋 Đã copy dữ liệu thô!', 'ok');
      setTimeout(() => showStatus('', ''), 2000);
    }
  });
}

// Send reply
async function sendReply() {
  if (!msgInput) return;
  const text = msgInput.value.trim();
  if (!text) return;
  if (!currentTarget) {
    showStatus('⚠️ Chưa chọn ai để nhắn. Click vào một người.', 'warn');
    return;
  }

  if (sendBtn) sendBtn.disabled = true;
  showStatus('⏳ Đang gửi...', '');

  try {
    const response = await chrome.runtime.sendMessage({
      action:   'SEND_REPLY',
      threadId: currentTarget.threadId,
      actorId:  currentTarget.actorId,
      text,
    });

    if (response?.ok) {
      showStatus('✅ Đã gửi!', 'ok');
      msgInput.value = '';

      // Optimistic update
      const key = currentTarget.threadId || ('out_' + Date.now());
      inboxMap[key] = {
        key,
        direction:  'OUTBOUND',
        body:       text,
        senderName: 'Bạn',
        actorId:    currentTarget.actorId,
        threadId:   currentTarget.threadId,
        time:       new Date().toLocaleTimeString('vi-VN', { hour12: false }),
        updatedAt:  Date.now(),
        label:      'sent',
      };
      renderInbox(searchInput ? searchInput.value : '');
      setTimeout(() => showStatus('', ''), 2500);
    } else {
      showStatus('❌ ' + (response?.error || 'Không có tab Messenger đang mở'), 'err');
    }
  } catch (e) {
    showStatus('❌ Mất kết nối với background', 'err');
  }

  if (sendBtn) sendBtn.disabled = false;
}

function showStatus(text, type) {
  if (statusDiv) {
    statusDiv.textContent = text;
    statusDiv.className   = 'status ' + (type || '');
  }
}

// Update Broker Connection Status Badge
function updateBrokerStatus(status, actorId, senderName, isPing = false) {
  const container = document.getElementById('connectionStatus');
  if (!container) return;
  const text = container.querySelector('.status-text');
  const pingBadge = container.querySelector('.ping-indicator');

  if (status === 'CONNECTED') {
    container.className = 'connection-status connected';
    const activeName = senderName || 'Đang đồng bộ...';
    const shortActor = actorId ? `...${actorId.slice(-6)}` : '827361';
    
    chrome.storage.local.get(['broker_address'], (res) => {
      const addr = res.broker_address || 'localhost:8002';
      if (text) text.textContent = `Đã kết nối Broker [${addr}] (${activeName} - ${shortActor})`;
    });

    if (isPing && pingBadge) {
      pingBadge.classList.add('flash');
      setTimeout(() => pingBadge.classList.remove('flash'), 500);
    }
  } else {
    chrome.storage.local.get(['broker_address'], (res) => {
      const addr = res.broker_address || 'localhost:8002';
      if (text) text.textContent = `Mất kết nối Broker [${addr}]`;
    });
    container.className = 'connection-status disconnected';
  }
}

async function checkBrokerStatus() {
  try {
    const res = await chrome.runtime.sendMessage({ action: 'GET_BROKER_STATUS' });
    updateBrokerStatus(res?.status, res?.actorId, res?.senderName);
  } catch {
    updateBrokerStatus('DISCONNECTED');
  }
}


// ────────────────────────────────────────────────────────────
//  PART 3: MERGED MESSAGE ROUTER / EVENT REGISTRATION
// ────────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg) => {
  // --- Scraper Tracker Messages ---
  if (msg.type === 'DATA_SCRAPED') {
    if (!map[msg.source]) return;

    const currentMap = itemsMap[msg.source];
    const newMap = new Map();
    const isInitial = isInitialLoad[msg.source];

    msg.data.forEach(item => {
      const itemId = typeof item === 'string' ? item : (item.id || item.title);
      const hasBeenSeen = currentMap.has(itemId);
      
      const existing = currentMap.get(itemId) || {};
      const mergedItem = typeof item === 'string' ? item : { ...existing, ...item };
      newMap.set(itemId, mergedItem);

      const isNew = !hasBeenSeen || (typeof item !== 'string' && item.message !== existing.message);

      if (!isInitial && isNew) {
        if (msg.source !== 'NOTIF' && itemId && !itemId.includes('::')) {
          chrome.runtime.sendMessage({ action: 'FETCH_PROFILE_FOR_USER', userId: itemId }, (response) => {
            if (response && response.ok && response.profile) {
              const p = response.profile;
              mergedItem.customerGender = p.gender || 'N/A';
              mergedItem.customerBirthday = p.birthday || 'N/A';
              mergedItem.customerHometown = p.hometown || 'N/A';
              mergedItem.customerLocation = p.location || 'N/A';
              mergedItem.customerEmail = p.email || 'N/A';
              if (p.name && p.name !== 'N/A') mergedItem.title = p.name;
              if (p.avatar) mergedItem.avatar = p.avatar;
            }
            sendToWebSocket(msg.source, mergedItem);
          });
        } else {
          sendToWebSocket(msg.source, mergedItem);
        }
      }
    });

    // NOTIF: thay hoàn toàn bằng data mới (không giữ rác cũ)
    // REQUESTS/FILTERED: merge để giữ lịch sử
    if (msg.source !== 'NOTIF') {
      currentMap.forEach((val, key) => {
        if (!newMap.has(key)) {
          newMap.set(key, val);
        }
      });
    }

    itemsMap[msg.source] = newMap;

    if (isInitial) {
      isInitialLoad[msg.source] = false;
      const sourceLabel = msg.source === 'NOTIF' ? 'Notifications' : (msg.source === 'REQUESTS' ? 'Message Requests' : 'Spam');
      logActivity(`SYSTEM: Initial load completed for ${sourceLabel}. Now listening for new entries.`);
    }

    renderSource(msg.source);

    const labelMap = { NOTIF: 'Notifications', REQUESTS: 'Message Requests', FILTERED: 'Spam' };
    const label = labelMap[msg.source] || msg.source;
    logActivity(`<span style="color: #39ff14;">CHECK:</span> Scraped <b>${msg.data.length}</b> items from ${label}.`);
  }

  // --- Intercepted Sniffer Messages ---
  if (msg.action === 'INBOX_UPDATE' && msg.entry) {
    const entry = msg.entry;
    inboxMap[entry.key] = entry;

    if (inboxDiv) {
      const empty = inboxDiv.querySelector('.empty');
      if (empty) inboxDiv.innerHTML = '';
    }

    if (currentTab === 'inbox') {
      renderInbox(searchInput ? searchInput.value : '');
    }

    if (currentTarget && currentTarget.threadId === entry.threadId && currentTab === 'inbox') {
      selectConversation(entry);
    }

    document.title = '🔔 Tin nhắn mới — Messenger';
    setTimeout(() => { document.title = '📨 Messenger Inbox'; }, 3000);
  }

  if (msg.action === 'NEW_MESSAGE' && msg.data) {
    rawLogs.unshift(msg.data);
    if (rawLogs.length > 60) rawLogs.length = 60;
    
    if (logsListDiv) {
      const empty = logsListDiv.querySelector('.empty');
      if (empty) logsListDiv.innerHTML = '';
    }
    
    if (currentTab === 'logs') {
      renderLogs(searchInput ? searchInput.value : '');
    }
  }

  if (msg.action === 'BROKER_STATUS') {
    updateBrokerStatus(msg.status, msg.actorId, msg.senderName, msg.isPing);
    // Update Settings page broker dot
    const dot = document.getElementById('settings-broker-dot');
    const st = document.getElementById('settings-broker-status');
    if (msg.status === 'CONNECTED') {
      if (dot) { dot.style.background = 'var(--green)'; dot.style.boxShadow = '0 0 6px var(--green)'; }
      if (st) st.textContent = 'Đã kết nối';
    } else {
      if (dot) { dot.style.background = 'var(--red)'; dot.style.boxShadow = '0 0 6px var(--red)'; }
      if (st) st.textContent = 'Mất kết nối';
    }
  }

  if (msg.action === 'DISPLAY_PROFILE_TEXT') {
    const msgInputEl = document.getElementById('msgInput');
    if (msgInputEl && msg.text) {
      msgInputEl.value = msg.text;
    }
  }

  // ── Messenger Recent Monitor ──────────────────────────────────────────
  if (msg.action === 'MESSENGER_RECENT_UPDATE') {
    messengerRecentConvs = msg.conversations || [];
    renderMessengerRecent();
    logActivity(`<span style="color:#fb923c;">📱 MESSENGER:</span> Đã load ${messengerRecentConvs.length} cuộc trò chuyện gần nhất.`);
  }

  if (msg.action === 'MESSENGER_USER_MAPPED') {
    // Update userId in our local list
    const conv = messengerRecentConvs.find(c => c.threadId === msg.threadId);
    if (conv) {
      conv.userId = msg.userId;
      renderMessengerRecent();
      logActivity(`<span style="color:#10b981;">🔑 MESSENGER:</span> Mapped ${msg.threadId} → UID: ${msg.userId}`);
    }
  }
});


// Keypress listener for reply box
if (msgInput) {
  msgInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendReply(); }
  });
}

if (sendBtn) {
  sendBtn.addEventListener('click', sendReply);
}

// Live search listener
if (searchInput) {
  searchInput.addEventListener('input', () => {
    if (currentTab === 'inbox') {
      renderInbox(searchInput.value);
    } else {
      renderLogs(searchInput.value);
    }
  });
}

// Sniffer Sub-Tabs switching
const tabInboxBtn = document.getElementById('tabInboxBtn');
const tabLogsBtn  = document.getElementById('tabLogsBtn');
const tabSpamBtn  = document.getElementById('tabSpamBtn');
const tabTestSendBtn = document.getElementById('tabTestSendBtn');
const testSendView = document.getElementById('test-send-view');

if (tabInboxBtn) {
  tabInboxBtn.addEventListener('click', () => {
    if (currentTab === 'inbox') return;
    currentTab = 'inbox';
    tabInboxBtn.classList.add('active');
    if (tabLogsBtn) tabLogsBtn.classList.remove('active');
    if (tabSpamBtn) tabSpamBtn.classList.remove('active');
    if (tabTestSendBtn) tabTestSendBtn.classList.remove('active');
    if (inboxDiv) inboxDiv.style.display = 'block';
    if (logsListDiv) logsListDiv.style.display = 'none';
    if (spamPymkDiv) spamPymkDiv.style.display = 'none';
    if (testSendView) testSendView.style.display = 'none';

    if (detailEmpty && detailLogContent && detailContent) {
      if (currentTarget) {
        detailEmpty.style.display = 'none';
        detailLogContent.style.display = 'none';
        detailContent.style.display = 'flex';
      } else {
        detailEmpty.style.display = 'flex';
        detailLogContent.style.display = 'none';
        detailContent.style.display = 'none';
      }
    }
    renderInbox(searchInput ? searchInput.value : '');
  });
}

if (tabLogsBtn) {
  tabLogsBtn.addEventListener('click', async () => {
    if (currentTab === 'logs') return;
    currentTab = 'logs';
    tabLogsBtn.classList.add('active');
    if (tabInboxBtn) tabInboxBtn.classList.remove('active');
    if (tabSpamBtn) tabSpamBtn.classList.remove('active');
    if (tabTestSendBtn) tabTestSendBtn.classList.remove('active');
    if (inboxDiv) inboxDiv.style.display = 'none';
    if (logsListDiv) logsListDiv.style.display = 'block';
    if (spamPymkDiv) spamPymkDiv.style.display = 'none';
    if (testSendView) testSendView.style.display = 'none';

    if (detailEmpty && detailContent && detailLogContent) {
      if (selectedLog) {
        detailEmpty.style.display = 'none';
        detailContent.style.display = 'none';
        detailLogContent.style.display = 'flex';
      } else {
        detailEmpty.style.display = 'flex';
        detailContent.style.display = 'none';
        detailLogContent.style.display = 'none';
      }
    }
    await loadLogs();
    renderLogs(searchInput ? searchInput.value : '');
  });
}

if (tabSpamBtn) {
  tabSpamBtn.addEventListener('click', () => {
    if (currentTab === 'spam') return;
    currentTab = 'spam';
    tabSpamBtn.classList.add('active');
    if (tabInboxBtn) tabInboxBtn.classList.remove('active');
    if (tabLogsBtn) tabLogsBtn.classList.remove('active');
    if (tabTestSendBtn) tabTestSendBtn.classList.remove('active');
    if (inboxDiv) inboxDiv.style.display = 'none';
    if (logsListDiv) logsListDiv.style.display = 'none';
    if (spamPymkDiv) spamPymkDiv.style.display = 'block';
    if (testSendView) testSendView.style.display = 'none';

    if (detailEmpty && detailContent && detailLogContent) {
      detailEmpty.style.display = 'flex';
      detailContent.style.display = 'none';
      detailLogContent.style.display = 'none';
    }
  });
}

if (tabTestSendBtn) {
  tabTestSendBtn.addEventListener('click', () => {
    if (currentTab === 'testsend') return;
    currentTab = 'testsend';
    tabTestSendBtn.classList.add('active');
    if (tabInboxBtn) tabInboxBtn.classList.remove('active');
    if (tabLogsBtn) tabLogsBtn.classList.remove('active');
    if (tabSpamBtn) tabSpamBtn.classList.remove('active');
    
    if (inboxDiv) inboxDiv.style.display = 'none';
    if (logsListDiv) logsListDiv.style.display = 'none';
    if (spamPymkDiv) spamPymkDiv.style.display = 'none';
    if (testSendView) testSendView.style.display = 'block';

    if (detailEmpty && detailContent && detailLogContent) {
      detailEmpty.style.display = 'flex';
      detailContent.style.display = 'none';
      detailLogContent.style.display = 'none';
    }
  });
}

// Logic for sending test message
const btnTestSendMsg = document.getElementById('btnTestSendMsg');
const testTargetId = document.getElementById('testTargetId');
const testMsgContent = document.getElementById('testMsgContent');
const testSendStatus = document.getElementById('testSendStatus');

if (btnTestSendMsg) {
  btnTestSendMsg.addEventListener('click', () => {
    const threadId = testTargetId.value.trim();
    const text = testMsgContent.value.trim();
    
    if (!threadId || !text) {
      testSendStatus.textContent = '❌ Vui lòng nhập đủ ID và Nội dung tin nhắn!';
      testSendStatus.style.color = 'var(--red)';
      return;
    }
    
    btnTestSendMsg.disabled = true;
    testSendStatus.textContent = '⏳ Đang xử lý lệnh gửi tin...';
    testSendStatus.style.color = 'var(--orange)';
    
    chrome.runtime.sendMessage({
      action: 'SEND_REPLY',
      threadId: threadId,
      text: text
    }, (res) => {
      btnTestSendMsg.disabled = false;
      if (res && res.ok) {
        testSendStatus.textContent = '✅ Đã gửi lệnh nhắn tin thành công!';
        testSendStatus.style.color = 'var(--green)';
        setTimeout(() => { testSendStatus.textContent = ''; }, 3000);
        testMsgContent.value = '';
      } else {
        testSendStatus.textContent = '❌ Lỗi: Có thể ID sai hoặc chưa kết nối nền FB.';
        testSendStatus.style.color = 'var(--red)';
      }
    });
  });
}

// Clear all logs & storage button
const clearBtn = document.getElementById('clearBtn');
if (clearBtn) {
  clearBtn.addEventListener('click', async () => {
    await chrome.storage.local.set({ inbox: {}, messages: [] });
    inboxMap      = {};
    rawLogs       = [];
    currentTarget = null;
    selectedLog   = null;
    if (detailContent) detailContent.style.display = 'none';
    if (detailLogContent) detailLogContent.style.display = 'none';
    if (detailEmpty) detailEmpty.style.display = 'flex';
    if (replyTargetSpan) replyTargetSpan.textContent = '👉 Phản hồi nhanh:';
    showStatus('Đã xóa lịch sử', '');
    if (currentTab === 'inbox') {
      renderInbox();
    } else {
      renderLogs();
    }
  });
}

// Config fields logic
const addressInput = document.getElementById('addressInput');
const connectBtn = document.getElementById('connectBtn');

if (addressInput && connectBtn) {
  chrome.storage.local.get(['broker_address', 'fb_token'], (res) => {
    if (res.broker_address) {
      addressInput.value = res.broker_address;
    } else {
      addressInput.value = 'localhost:8002';
    }
    
    if (res.fb_token) {
      const tokenInput = document.getElementById('tokenInput');
      if (tokenInput) tokenInput.value = res.fb_token;
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local') {
          if (changes.fb_token) {
              const tokenInput = document.getElementById('tokenInput');
              if (tokenInput) tokenInput.value = changes.fb_token.newValue || '';
          }
          if (changes.myUserId) {
              myUserId = changes.myUserId.newValue || '';
          }
          if (changes.myUserVirtualName) {
              myUserVirtualName = changes.myUserVirtualName.newValue || '';
          }
      }
  });

  connectBtn.addEventListener('click', async () => {
    const address = addressInput.value.trim();
    if (!address) {
      showStatus('⚠️ Vui lòng nhập IP:Port', 'warn');
      return;
    }
    connectBtn.disabled = true;
    showStatus('🔌 Đang kết nối tới ' + address + '...', '');

    await chrome.storage.local.set({ broker_address: address });

    try {
      const response = await chrome.runtime.sendMessage({
        action: 'RECONNECT_BROKER',
        address: address
      });
      if (response && response.ok) {
        showStatus('✅ Đã gửi yêu cầu kết nối!', 'ok');
      } else {
        showStatus('❌ Yêu cầu kết nối thất bại', 'err');
      }
    } catch (e) {
      showStatus('❌ Lỗi kết nối tới background service', 'err');
    }

    setTimeout(() => {
      connectBtn.disabled = false;
      showStatus('', '');
    }, 2000);
  });
}

const fetchTokenBtn = document.getElementById('fetchTokenBtn');
if (fetchTokenBtn) {
  fetchTokenBtn.addEventListener('click', async () => {
      fetchTokenBtn.disabled = true;
      const originalText = fetchTokenBtn.textContent;
      fetchTokenBtn.textContent = 'Đang lấy...';
      
      try {
          const response = await chrome.runtime.sendMessage({ action: 'FETCH_TOKEN_MANUAL' });
          if (response && response.ok) {
              showStatus('✅ Đã gửi yêu cầu lấy token!', 'ok');
          } else {
              showStatus('❌ Lỗi: ' + (response?.error || 'Không xác định'), 'err');
          }
      } catch (e) {
          showStatus('❌ Lỗi kết nối tới background service', 'err');
      }

      setTimeout(() => {
          fetchTokenBtn.disabled = false;
          fetchTokenBtn.textContent = originalText;
      }, 2000);
  });
}

const refreshTokenBtn = document.getElementById('refreshTokenBtn');
if (refreshTokenBtn) {
  refreshTokenBtn.addEventListener('click', async () => {
      refreshTokenBtn.disabled = true;
      const originalText = refreshTokenBtn.textContent;
      refreshTokenBtn.textContent = 'Đang gửi...';
      
      try {
          const response = await chrome.runtime.sendMessage({ action: 'REFRESH_TOKEN_MANUAL' });
          if (response && response.ok) {
              showStatus('✅ Đã gửi lệnh làm mới token!', 'ok');
          } else {
              showStatus('❌ Lỗi: ' + (response?.error || 'Không xác định'), 'err');
          }
      } catch (e) {
          showStatus('❌ Lỗi kết nối tới background service', 'err');
      }

      setTimeout(() => {
          refreshTokenBtn.disabled = false;
          refreshTokenBtn.textContent = originalText;
      }, 2000);
  });
}

// Spam PyMK manual scan
const scanBtn = document.getElementById('scanBtn');
const scanStatus = document.getElementById('scanStatus');
const spamListDiv = document.getElementById('spamList');
const youmayknowListDiv = document.getElementById('youmayknowList');

if (scanBtn) {
  scanBtn.addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.url || !tab.url.includes('facebook.com')) {
      if (scanStatus) scanStatus.innerHTML = '⚠️ Vui lòng mở tab Facebook (messenger spam hoặc trang chủ)';
      return;
    }
    if (scanStatus) scanStatus.innerHTML = '🔄 Đang quét...';
    if (spamListDiv) spamListDiv.innerHTML = '';
    if (youmayknowListDiv) youmayknowListDiv.innerHTML = '';

    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: extractSpamAndPYMK
      });
      const data = results[0].result;
      if (!data) throw new Error('Không thể trích xuất');

      if (spamListDiv) {
        if (data.spam.length === 0) {
          spamListDiv.innerHTML = '<div class="empty">Không tìm thấy tin nhắn spam. Hãy mở thư mục Spam trong Messenger.</div>';
        } else {
          data.spam.forEach((msg, i) => {
            const el = document.createElement('div');
            el.className = 'log-card';
            el.style.cursor = 'default';
            el.innerHTML = `<div class="log-card-header"><span class="tag source">📩 Spam #${i+1}</span></div><div class="log-card-content" style="white-space: normal; color: #f8fafc; font-size: 13px;">${esc(msg)}</div>`;
            spamListDiv.appendChild(el);
          });
        }
      }

      if (youmayknowListDiv) {
        if (data.pymk.length === 0) {
          youmayknowListDiv.innerHTML = '<div class="empty">Không thấy gợi ý "Bạn có thể biết". Hãy cuộn trang chủ.</div>';
        } else {
          data.pymk.forEach((name, i) => {
            const el = document.createElement('div');
            el.className = 'log-card';
            el.style.cursor = 'default';
            el.innerHTML = `<div class="log-card-header"><span class="tag source" style="color: var(--green); border-color: rgba(16, 185, 129, 0.3); background: rgba(16, 185, 129, 0.05);">👤 Gợi ý #${i+1}</span></div><div class="log-card-content" style="white-space: normal; color: #f8fafc; font-size: 13px;">${esc(name)}</div>`;
            youmayknowListDiv.appendChild(el);
          });
        }
      }

      if (scanStatus) scanStatus.innerHTML = `✅ Xong: ${data.spam.length} spam, ${data.pymk.length} you-may-know.`;
    } catch (err) {
      if (scanStatus) scanStatus.innerHTML = '❌ Lỗi: ' + err.message;
    }
  });
}

function extractSpamAndPYMK() {
  const spamMessages = new Set();
  const pymkNames = new Set();

  const messageDivs = document.querySelectorAll('[role="article"], .x1n2onr6, .x1jchvi3, [aria-label*="message"], .message, .msg');
  messageDivs.forEach(el => {
    let text = el.innerText?.trim();
    if (text && text.length > 1 && text.length < 2000 && !text.match(/^[\d\W]+$/)) {
      spamMessages.add(text);
    }
  });

  if (window.location.href.includes('/messages/spam/')) {
    const extra = document.querySelectorAll('.x1lliihq, .x1iorvi4, .x1yc453h');
    extra.forEach(el => {
      let text = el.innerText?.trim();
      if (text && text.length > 1) spamMessages.add(text);
    });
  }

  const headers = Array.from(document.querySelectorAll('*')).filter(el =>
    el.innerText?.includes('People You May Know') || el.innerText?.includes('Bạn có thể biết')
  );
  if (headers.length) {
    let container = headers[0].closest('[role="region"], [data-pagelet="FeedUnit_0"], [class*="suggestions"]') || headers[0].parentElement;
    if (container) {
      const links = container.querySelectorAll('a[role="link"], span[dir="auto"]');
      links.forEach(link => {
        let name = link.innerText?.trim();
        if (name && name.length > 2 && name.length < 100 && !name.includes('Add Friend') && !name.includes('Thêm bạn')) {
          pymkNames.add(name);
        }
      });
    }
  }
  const cards = document.querySelectorAll('[aria-label*="suggested"], [aria-label*="gợi ý"], [class*="friends-suggestions"]');
  cards.forEach(card => {
    let text = card.innerText?.trim();
    if (text && text.length < 200) pymkNames.add(text);
  });

  return {
    spam: Array.from(spamMessages),
    pymk: Array.from(pymkNames)
  };
}

// ── Auto-check & initialization routines ──
const autoCheckScanningTabs = () => {
  logActivity(`SYSTEM: Auto-checking scanning tabs...`);
  chrome.runtime.sendMessage({ action: 'ENSURE_SCANNING_TABS' }, () => {
    if (chrome.runtime.lastError) {
      console.warn("Error checking scanning tabs:", chrome.runtime.lastError.message);
    }
  });
};

// Initial triggers
loadInbox();
loadLogs();
checkBrokerStatus();
autoCheckScanningTabs();

// Load cached conversations from background, fallback to trigger a tab scan
chrome.runtime.sendMessage({ type: 'GET_MESSENGER_RECENT' }, (res) => {
  if (res && res.conversations && res.conversations.length > 0) {
    messengerRecentConvs = res.conversations || [];
    renderMessengerRecent();
  } else {
    setTimeout(triggerMessengerScan, 1500);
  }
});

// Run triggers continuously every 5 seconds (active polling to bypass background tab throttling)
setInterval(triggerTabScrapes, 5000);

// ============================================================
//  AUTO POST PANEL CONTROLLER
// ============================================================
(function initAutoPost() {
  const startBtn = document.getElementById('ap-start-btn');
  const stopBtn = document.getElementById('ap-stop-btn');
  const delaySlider = document.getElementById('ap-delay');
  const delayVal = document.getElementById('ap-delay-val');
  const contentTA = document.getElementById('ap-content');
  const groupsTA = document.getElementById('ap-groups');
  const summaryDiv = document.getElementById('ap-summary');
  const progressText = document.getElementById('ap-progress-text');
  const progressBar = document.getElementById('ap-progress-bar');
  const successCount = document.getElementById('ap-success-count');
  const failCount = document.getElementById('ap-fail-count');
  const logDiv = document.getElementById('ap-log');
  const currentGroupPanel = document.getElementById('ap-current-group-panel');
  const currentGroupContent = document.getElementById('ap-current-group-content');
  const currentGroupActions = document.getElementById('ap-current-group-actions');
  const currentGroupStatusBadge = document.getElementById('ap-current-group-status-badge');
  const currentCaptureBtn = document.getElementById('ap-current-capture-btn');
  const currentCaptureCancelBtn = document.getElementById('ap-current-capture-cancel-btn');
  const detectCurrentGroupBtn = document.getElementById('ap-detect-current-group-btn');
  const selectAllGroupsBtn = document.getElementById('ap-select-all-groups-btn');
  const groupsClearBtn = document.getElementById('ap-groups-clear');
  const groupsDedupBtn = document.getElementById('ap-groups-dedup');

  if (!startBtn) return;

  // Render information about the currently detected group
  function renderCurrentGroup() {
    if (!currentGroupPanel) return;
    
    // Fetch the last active group details
    chrome.runtime.sendMessage({ type: 'GET_LAST_ACTIVE_GROUP' }, (resGroup) => {
      const g = resGroup?.lastActiveGroup;
      if (!g || !g.groupId) {
        // Show placeholder
        currentGroupPanel.style.borderColor = 'var(--border)';
        currentGroupPanel.style.boxShadow = 'none';
        if (currentGroupStatusBadge) currentGroupStatusBadge.style.display = 'none';
        if (currentGroupContent) {
          currentGroupContent.innerHTML = `
            <div style="color:var(--muted); font-size:11px; text-align:center; width:100%;">
              Mở hoặc click vào một trang Nhóm Facebook để tự động nhận diện tại đây.
            </div>`;
        }
        if (currentGroupActions) currentGroupActions.style.display = 'none';
        return;
      }

      // Check capture state from background
      chrome.runtime.sendMessage({ type: 'GET_CAPTURE_STATE' }, (resCapture) => {
        const isCapturing = resCapture?.schemaCaptureMode && (resCapture?.capturingGroupId === g.groupId);
        
        // Get stored groupDocIds
        chrome.storage.local.get({ groupDocIds: {} }, (resStorage) => {
          const groupDocIds = resStorage.groupDocIds || {};
          const hasDocId = !!(groupDocIds[g.groupId]?.docId);
          const docIdVal = groupDocIds[g.groupId]?.docId;

          const avatar = g.avatar || 'icon/48.png';
          const name = g.name || `Nhóm ${g.groupId}`;
          
          if (currentGroupContent) {
            let contentHtml = `
              <img src="${avatar}" style="width:36px; height:36px; border-radius:50%; object-fit:cover; background:rgba(255, 255, 255, 0.05);" onerror="this.src='icon/48.png'" />
              <div style="flex:1; min-width:0;">
                <div style="font-weight:600; font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${name}">${name}</div>
                <div style="font-size:10px; color:var(--muted); margin-top:2px;">
                  ID: <span style="color:var(--accent2); font-family:monospace; font-weight:600;">${g.groupId}</span>
                </div>
            `;
            if (hasDocId) {
              contentHtml += `
                <div style="font-size:10px; color:var(--muted); margin-top:2px;">
                  DocID: <span style="color:var(--orange); font-family:monospace; font-weight:600;">${docIdVal}</span>
                </div>
              `;
            }
            contentHtml += `</div>`;
            currentGroupContent.innerHTML = contentHtml;
          }

          if (currentGroupActions) currentGroupActions.style.display = 'flex';
          
          if (isCapturing) {
            currentGroupPanel.style.border = '1px dashed var(--orange)';
            currentGroupPanel.style.boxShadow = '0 0 10px rgba(251, 146, 60, 0.2)';
            
            if (currentGroupStatusBadge) {
              currentGroupStatusBadge.style.display = 'inline-block';
              currentGroupStatusBadge.style.background = 'rgba(251, 146, 60, 0.15)';
              currentGroupStatusBadge.style.color = 'var(--orange)';
              currentGroupStatusBadge.style.border = '1px solid rgba(251, 146, 60, 0.3)';
              currentGroupStatusBadge.textContent = 'Đang lắng nghe...';
            }

            if (currentCaptureBtn) {
              currentCaptureBtn.innerHTML = '🎙 Đang lắng nghe...';
              currentCaptureBtn.disabled = true;
              currentCaptureBtn.style.opacity = '0.7';
              currentCaptureBtn.style.background = 'rgba(255, 255, 255, 0.04)';
              currentCaptureBtn.style.border = '1px solid var(--border)';
              currentCaptureBtn.style.color = 'var(--muted)';
            }
            if (currentCaptureCancelBtn) currentCaptureCancelBtn.style.display = 'block';
          } else {
            if (currentCaptureBtn) {
              currentCaptureBtn.disabled = false;
              currentCaptureBtn.style.opacity = '1';
            }
            if (currentCaptureCancelBtn) currentCaptureCancelBtn.style.display = 'none';

            if (hasDocId) {
              currentGroupPanel.style.border = '1px solid var(--green)';
              currentGroupPanel.style.boxShadow = '0 0 10px rgba(16, 185, 129, 0.15)';

              if (currentGroupStatusBadge) {
                currentGroupStatusBadge.style.display = 'inline-block';
                currentGroupStatusBadge.style.background = 'rgba(16, 185, 129, 0.15)';
                currentGroupStatusBadge.style.color = 'var(--green)';
                currentGroupStatusBadge.style.border = '1px solid rgba(16, 185, 129, 0.3)';
                currentGroupStatusBadge.textContent = 'Đã có DocID';
              }

              if (currentCaptureBtn) {
                currentCaptureBtn.innerHTML = '🔄 Quét Lại DocID (Lắng nghe)';
                currentCaptureBtn.style.background = 'rgba(255, 255, 255, 0.04)';
                currentCaptureBtn.style.border = '1px solid var(--border)';
                currentCaptureBtn.style.color = 'var(--text)';
              }
            } else {
              currentGroupPanel.style.border = '1px solid var(--orange)';
              currentGroupPanel.style.boxShadow = '0 0 10px rgba(251, 146, 60, 0.15)';

              if (currentGroupStatusBadge) {
                currentGroupStatusBadge.style.display = 'inline-block';
                currentGroupStatusBadge.style.background = 'rgba(251, 146, 60, 0.15)';
                currentGroupStatusBadge.style.color = 'var(--orange)';
                currentGroupStatusBadge.style.border = '1px solid rgba(251, 146, 60, 0.3)';
                currentGroupStatusBadge.textContent = 'Chưa có DocID';
              }

              if (currentCaptureBtn) {
                currentCaptureBtn.innerHTML = '🎯 Bắt đầu Lắng nghe';
                currentCaptureBtn.style.background = 'linear-gradient(135deg, #fb923c 0%, #ea580c 100%)';
                currentCaptureBtn.style.border = 'none';
                currentCaptureBtn.style.color = '#fff';
              }
            }
          }
        });
      });
    });
  }

  const historyList = document.getElementById('ap-history-list');
  const clearHistoryBtn = document.getElementById('ap-clear-history-btn');

  function renderHistory() {
    if (!historyList) return;
    chrome.storage.local.get({ postHistory: [] }, (res) => {
      const history = res.postHistory || [];
      if (history.length === 0) {
        historyList.innerHTML = `<div style="color:var(--muted);font-size:11px;text-align:center;padding:12px 0;">Chưa có lịch sử đăng bài</div>`;
        return;
      }

      historyList.innerHTML = history.map(item => {
        const date = new Date(item.timestamp);
        const timeStr = date.toLocaleTimeString('vi-VN', { hour12: false }) + ' ' + date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
        
        const statusColor = item.status === 'success' ? '#10b981' : '#f43f5e';
        const statusLabel = item.status === 'success' ? 'Thành công' : 'Thất bại';
        
        const sourceBg = item.source === 'server' ? 'linear-gradient(135deg, #f59e0b, #ea580c)' : 'linear-gradient(135deg, #3b82f6, #1d4ed8)';
        const sourceLabel = item.source === 'server' ? 'Server' : 'Thủ công';

        const linkHtml = (item.status === 'success' && item.url) 
          ? `<a href="${item.url}" target="_blank" style="color:var(--accent);text-decoration:none;font-size:10px;margin-top:4px;display:inline-block;word-break:break-all;">🌐 Xem bài viết</a>`
          : (item.error ? `<div style="color:#f43f5e;font-size:10px;margin-top:2px;word-break:break-all;">❌ ${item.error}</div>` : '');

        const excerpt = item.message ? (item.message.length > 60 ? item.message.substring(0, 60) + '...' : item.message) : '';

        return `
          <div style="background:rgba(255,255,255,0.02);border:1px solid var(--border);border-radius:8px;padding:8px 10px;font-size:11px;display:flex;flex-direction:column;gap:3px;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span style="color:var(--muted);font-size:10px;">${timeStr}</span>
              <div style="display:flex;gap:4px;">
                <span style="background:${sourceBg};color:#fff;font-size:9px;padding:1px 5px;border-radius:4px;font-weight:bold;text-transform:uppercase;">${sourceLabel}</span>
                <span style="color:${statusColor};font-weight:bold;font-size:10px;">${statusLabel}</span>
              </div>
            </div>
            <div style="margin-top:2px;display:flex;flex-direction:column;gap:1px;">
              <span style="font-weight:bold;color:#e2e8f0;">Nhóm: <span style="color:var(--accent);font-family:monospace;">${item.groupId}</span></span>
              ${excerpt ? `<span style="color:var(--muted);margin-top:2px;display:block;font-style:italic;">"${excerpt}"</span>` : ''}
              ${linkHtml}
            </div>
          </div>
        `;
      }).join('');
    });
  }

  // Group DocID management elements
  const addGroupBtn = document.getElementById('ap-add-group-btn');
  const groupForm = document.getElementById('ap-group-form');
  const inputGroupId = document.getElementById('ap-input-group-id');
  const inputGroupName = document.getElementById('ap-input-group-name');
  const inputGroupDocId = document.getElementById('ap-input-group-docid');
  const inputGroupAvatar = document.getElementById('ap-input-group-avatar');
  const groupFormCancel = document.getElementById('ap-group-form-cancel');
  const groupFormSave = document.getElementById('ap-group-form-save');
  const groupDocIdList = document.getElementById('ap-group-docid-list');

  function renderGroupDocIds() {
    if (!groupDocIdList) return;
    chrome.storage.local.get({ groupDocIds: {} }, (res) => {
      const groupDocIds = res.groupDocIds || {};
      const groups = Object.values(groupDocIds);
      if (groups.length === 0) {
        groupDocIdList.innerHTML = `
          <div style="padding:12px;color:var(--muted);font-size:11px;text-align:center;">
            Chưa có nhóm nào được lưu DocID. Truy cập nhóm Facebook để tự động thêm hoặc bấm "+ Thêm".
          </div>`;
        if (selectAllGroupsBtn) selectAllGroupsBtn.style.display = 'none';
        return;
      }

      if (selectAllGroupsBtn) selectAllGroupsBtn.style.display = 'inline-block';
      groups.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

      const currentInputtedIds = groupsTA ? groupsTA.value.split('\n').map(s => s.trim()).filter(Boolean) : [];

      groupDocIdList.innerHTML = groups.map(g => {
        const avatar = g.avatar || 'icon/48.png';
        const name = g.name || `Nhóm ${g.groupId}`;
        const isChecked = currentInputtedIds.includes(g.groupId) ? 'checked' : '';
        return `
          <div class="item" style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,0.03);">
            <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:0;">
              <input type="checkbox" class="ap-group-select-checkbox" data-id="${g.groupId}" ${isChecked} style="accent-color:var(--accent); cursor:pointer; width:15px; height:15px; flex-shrink:0;" />
              <img src="${avatar}" style="width:32px;height:32px;border-radius:50%;object-fit:cover;background:rgba(255,255,255,0.05);flex-shrink:0;" onerror="this.src='icon/48.png'" />
              <div style="flex:1;min-width:0;">
                <div style="font-weight:600;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${name}">${name}</div>
                <div style="font-size:10px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                  ID: <span style="color:var(--accent2); font-family:monospace;">${g.groupId}</span> | DocID: <span style="color:var(--orange); font-family:monospace;">${g.docId}</span>
                </div>
              </div>
            </div>
            <div style="display:flex;gap:4px;flex-shrink:0;">
              <button class="btn-edit-group" data-id="${g.groupId}" style="background:transparent;border:none;color:var(--muted);cursor:pointer;padding:2px 4px;font-size:11px;" title="Sửa">✏️</button>
              <button class="btn-delete-group" data-id="${g.groupId}" style="background:transparent;border:none;color:var(--red);cursor:pointer;padding:2px 4px;font-size:11px;" title="Xóa">🗑</button>
            </div>
          </div>
        `;
      }).join('');

      // Update Select All button label
      updateSelectAllButtonText();

      // Bind checkbox change handler
      groupDocIdList.querySelectorAll('.ap-group-select-checkbox').forEach(cb => {
        cb.addEventListener('change', () => {
          updateTextareaFromCheckboxes();
          updateSelectAllButtonText();
        });
      });

      // Bind edit/delete handlers
      groupDocIdList.querySelectorAll('.btn-edit-group').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const id = btn.getAttribute('data-id');
          const group = groupDocIds[id];
          if (group) {
            inputGroupId.value = group.groupId;
            inputGroupId.disabled = true;
            inputGroupName.value = group.name || '';
            inputGroupDocId.value = group.docId || '';
            inputGroupAvatar.value = group.avatar || '';
            groupForm.style.display = 'block';
          }
        });
      });

      groupDocIdList.querySelectorAll('.btn-delete-group').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const id = btn.getAttribute('data-id');
          if (confirm(`Bạn có chắc chắn muốn xóa DocID của nhóm ${id}?`)) {
            chrome.storage.local.get({ groupDocIds: {} }, (res2) => {
              const currentGroups = res2.groupDocIds || {};
              delete currentGroups[id];
              chrome.storage.local.set({ groupDocIds: currentGroups }, () => {
                renderGroupDocIds();
              });
            });
          }
        });
      });
    });
  }

  function updateTextareaFromCheckboxes() {
    if (!groupsTA) return;
    const checkedCheckboxes = groupDocIdList.querySelectorAll('.ap-group-select-checkbox:checked');
    const checkedIds = Array.from(checkedCheckboxes).map(cb => cb.getAttribute('data-id'));
    groupsTA.value = checkedIds.join('\n');
  }

  function updateSelectAllButtonText() {
    if (!selectAllGroupsBtn) return;
    const checkboxes = groupDocIdList.querySelectorAll('.ap-group-select-checkbox');
    if (checkboxes.length === 0) {
      selectAllGroupsBtn.textContent = 'Chọn Hết';
      return;
    }
    const allChecked = Array.from(checkboxes).every(cb => cb.checked);
    selectAllGroupsBtn.textContent = allChecked ? 'Bỏ Chọn' : 'Chọn Hết';
  }

  // Initial load
  renderCurrentGroup();
  renderHistory();
  renderGroupDocIds();

  mainTabAutoPostBtn && mainTabAutoPostBtn.addEventListener('click', () => {
    renderCurrentGroup();
    renderHistory();
    renderGroupDocIds();
  });

  clearHistoryBtn && clearHistoryBtn.addEventListener('click', () => {
    if (confirm('Bạn có chắc chắn muốn xóa toàn bộ lịch sử đăng bài?')) {
      chrome.storage.local.set({ postHistory: [] }, () => {
        renderHistory();
      });
    }
  });

  // ── Sync textarea to checkboxes on direct edit ──
  groupsTA && groupsTA.addEventListener('input', () => {
    const ids = groupsTA.value.split('\n').map(s => s.trim()).filter(Boolean);
    const checkboxes = groupDocIdList.querySelectorAll('.ap-group-select-checkbox');
    checkboxes.forEach(cb => {
      const gid = cb.getAttribute('data-id');
      cb.checked = ids.includes(gid);
    });
    updateSelectAllButtonText();
  });

  // ── Select All Groups Click Handler ──
  selectAllGroupsBtn && selectAllGroupsBtn.addEventListener('click', () => {
    const checkboxes = groupDocIdList.querySelectorAll('.ap-group-select-checkbox');
    if (checkboxes.length === 0) return;
    
    const allChecked = Array.from(checkboxes).every(cb => cb.checked);
    
    checkboxes.forEach(cb => {
      cb.checked = !allChecked;
    });
    
    selectAllGroupsBtn.textContent = allChecked ? 'Chọn Hết' : 'Bỏ Chọn';
    
    const checkedCheckboxes = groupDocIdList.querySelectorAll('.ap-group-select-checkbox:checked');
    const checkedIds = Array.from(checkedCheckboxes).map(cb => cb.getAttribute('data-id'));
    if (groupsTA) {
      groupsTA.value = checkedIds.join('\n');
    }
  });

  // ── Textarea utility buttons ──
  groupsClearBtn && groupsClearBtn.addEventListener('click', () => {
    if (confirm('Bạn có chắc chắn muốn xóa toàn bộ danh sách Group ID?')) {
      if (groupsTA) {
        groupsTA.value = '';
        const checkboxes = groupDocIdList.querySelectorAll('.ap-group-select-checkbox');
        checkboxes.forEach(cb => cb.checked = false);
        updateSelectAllButtonText();
      }
    }
  });

  groupsDedupBtn && groupsDedupBtn.addEventListener('click', () => {
    if (groupsTA) {
      const ids = groupsTA.value.split('\n').map(s => s.trim()).filter(Boolean);
      const uniqueIds = [...new Set(ids)];
      groupsTA.value = uniqueIds.join('\n');
      apLog(`🧹 Đã lọc trùng danh sách: từ ${ids.length} xuống còn ${uniqueIds.length} ID nhóm.`, '#00f0ff');
    }
  });

  // Inline form event handlers
  addGroupBtn && addGroupBtn.addEventListener('click', () => {
    const isShowing = groupForm.style.display === 'block';
    if (isShowing) {
      groupForm.style.display = 'none';
      return;
    }

    inputGroupId.value = '';
    inputGroupId.disabled = false;
    inputGroupName.value = '';
    inputGroupDocId.value = '';
    inputGroupAvatar.value = '';

    // Fetch the last active group details from background to auto-detect ID/Name/Avatar
    chrome.runtime.sendMessage({ type: 'GET_LAST_ACTIVE_GROUP' }, (res) => {
      if (res && res.lastActiveGroup) {
        const g = res.lastActiveGroup;
        inputGroupId.value = g.groupId || '';
        inputGroupName.value = g.name || '';
        inputGroupAvatar.value = g.avatar || '';
        
        // Pre-fill DocID if it already exists in storage
        chrome.storage.local.get({ groupDocIds: {} }, (res2) => {
          const currentGroups = res2.groupDocIds || {};
          if (currentGroups[g.groupId] && currentGroups[g.groupId].docId) {
            inputGroupDocId.value = currentGroups[g.groupId].docId;
          }
        });
      }
      groupForm.style.display = 'block';
    });
  });

  groupFormCancel && groupFormCancel.addEventListener('click', () => {
    groupForm.style.display = 'none';
  });

  groupFormSave && groupFormSave.addEventListener('click', () => {
    const gid = inputGroupId.value.trim();
    const gname = inputGroupName.value.trim();
    const gdocid = inputGroupDocId.value.trim();
    const gavatar = inputGroupAvatar.value.trim();

    if (!gid) {
      alert('Vui lòng nhập Group ID!');
      return;
    }
    if (!gdocid) {
      alert('Vui lòng nhập DocID!');
      return;
    }

    chrome.storage.local.get({ groupDocIds: {} }, (res) => {
      const currentGroups = res.groupDocIds || {};
      const existing = currentGroups[gid] || {};
      currentGroups[gid] = {
        groupId: gid,
        name: gname || existing.name || `Nhóm ${gid}`,
        avatar: gavatar || existing.avatar || '',
        docId: gdocid,
        variables: existing.variables || null,
        timestamp: Date.now()
      };

      chrome.storage.local.set({ groupDocIds: currentGroups }, () => {
        groupForm.style.display = 'none';
        renderGroupDocIds();
      });
    });
  });

  // ── Current Group Capture button ──
  currentCaptureBtn && currentCaptureBtn.addEventListener('click', () => {
    const originalText = currentCaptureBtn.innerHTML;
    currentCaptureBtn.innerHTML = '⏳ Đang quét tab...';
    currentCaptureBtn.disabled = true;

    // Detect the current group from active tab URL path first
    chrome.runtime.sendMessage({ type: 'DETECT_ACTIVE_TAB_GROUP_MANUALLY' }, (res) => {
      currentCaptureBtn.innerHTML = originalText;
      currentCaptureBtn.disabled = false;

      if (res && res.ok) {
        apLog(`🎙 Đã nhận diện nhóm và bắt đầu lắng nghe DocID: ${res.lastActiveGroup.name} (${res.lastActiveGroup.groupId})`, '#10b981');
        renderCurrentGroup();
      } else {
        // Fallback to last active group if active tab detection fails
        chrome.runtime.sendMessage({ type: 'GET_LAST_ACTIVE_GROUP' }, (resLast) => {
          const g = resLast?.lastActiveGroup;
          if (g && g.groupId) {
            chrome.runtime.sendMessage({
              type: 'START_CAPTURE_GROUP_SCHEMA',
              groupId: g.groupId,
              groupName: g.name,
              groupAvatar: g.avatar
            }, () => {
              apLog(`🎙 Bắt đầu lắng nghe DocID cho nhóm hoạt động gần nhất: ${g.name} (${g.groupId})`, '#fb923c');
              renderCurrentGroup();
            });
          } else {
            alert('Không thể nhận diện nhóm tự động. Vui lòng mở trang nhóm Facebook trên tab đang hoạt động trước.');
          }
        });
      }
    });
  });

  currentCaptureCancelBtn && currentCaptureCancelBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'CANCEL_CAPTURE_SCHEMA' }, () => {
      renderCurrentGroup();
    });
  });

  // ── Manual Detect Current Group button ──
  detectCurrentGroupBtn && detectCurrentGroupBtn.addEventListener('click', () => {
    const originalText = detectCurrentGroupBtn.innerHTML;
    detectCurrentGroupBtn.innerHTML = '⏳ Đang quét...';
    detectCurrentGroupBtn.disabled = true;
    
    chrome.runtime.sendMessage({ type: 'DETECT_ACTIVE_TAB_GROUP_MANUALLY' }, (res) => {
      detectCurrentGroupBtn.innerHTML = originalText;
      detectCurrentGroupBtn.disabled = false;
      
      if (res && res.ok) {
        apLog(`✅ Đã nhận diện thủ công nhóm: ${res.lastActiveGroup.name} (${res.lastActiveGroup.groupId}) và tự động bật lắng nghe DocID!`, '#10b981');
        renderCurrentGroup();
      } else {
        alert(res?.error || 'Không thể nhận diện nhóm. Hãy chắc chắn bạn đang mở trang Facebook Group trên tab hoạt động của trình duyệt.');
      }
    });
  });

  // Delay slider
  delaySlider && delaySlider.addEventListener('input', () => {
    delayVal.textContent = `${delaySlider.value}s`;
  });

  function apLog(msg, color) {
    if (!logDiv) return;
    const line = document.createElement('div');
    line.style.marginBottom = '2px';
    if (color) line.style.color = color;
    const now = new Date().toTimeString().split(' ')[0];
    line.innerHTML = `<span style="color:#4a5568;">[${now}]</span> ${msg}`;
    logDiv.appendChild(line);
    logDiv.scrollTop = logDiv.scrollHeight;
  }

  let totalGroups = 0;
  let successCnt = 0;
  let failCnt = 0;

  function resetProgress(total) {
    totalGroups = total;
    successCnt = 0;
    failCnt = 0;
    progressText.textContent = `0/${total}`;
    progressBar.style.width = '0%';
    successCount.textContent = '0';
    failCount.textContent = '0';
    summaryDiv.style.display = 'block';
    logDiv.innerHTML = '';
  }

  function updateProgress(current, status) {
    progressText.textContent = `${current}/${totalGroups}`;
    progressBar.style.width = `${Math.round((current / totalGroups) * 100)}%`;
    if (status === 'success') successCount.textContent = ++successCnt;
    if (status === 'failed') failCount.textContent = ++failCnt;
  }

  // Listen for messages from background
  chrome.runtime.onMessage.addListener((msg) => {
    // ── Post progress ──
    if (msg.type === 'POST_PROGRESS') {
      if (msg.status === 'posting') {
        apLog(`▶ Đang post vào nhóm ${msg.groupId} (${msg.current}/${msg.total})...`, '#94a3b8');
      } else if (msg.status === 'success') {
        apLog(`✅ Thành công nhóm ${msg.groupId}${msg.url ? ' – ' + msg.url : ''}`, '#10b981');
        updateProgress(msg.current, 'success');
      } else if (msg.status === 'failed') {
        apLog(`❌ Thất bại nhóm ${msg.groupId}: ${msg.error || 'Lỗi không xác định'}`, '#f43f5e');
        updateProgress(msg.current, 'failed');
      } else if (msg.status === 'stopped') {
        apLog('⏹ Đã dừng bởi người dùng.', '#fb923c');
        startBtn.style.display = 'block';
        stopBtn.style.display = 'none';
      }
    }

    // ── Schema captured ──
    if (msg.type === 'SCHEMA_CAPTURED_ALERT') {
      renderCurrentGroup();
      renderGroupDocIds();
    }

    // ── Group Schema captured ──
    if (msg.type === 'GROUP_SCHEMA_CAPTURED') {
      renderGroupDocIds();
      apLog(`✅ Đã tự động bắt & lưu DocID cho nhóm ${msg.groupId}: ${msg.docId}`, '#10b981');
      if (currentGroupPanel) {
        currentGroupPanel.style.background = 'rgba(16, 185, 129, 0.15)';
        setTimeout(() => {
          currentGroupPanel.style.background = '';
          renderCurrentGroup();
        }, 1000);
      } else {
        renderCurrentGroup();
      }
    }

    // ── Capture timed out ──
    if (msg.type === 'CAPTURE_TIMEOUT') {
      renderCurrentGroup();
    }

    // ── Active Group Changed ──
    if (msg.type === 'ACTIVE_GROUP_CHANGED') {
      renderCurrentGroup();
    }

    // ── Post history updated ──
    if (msg.type === 'POST_HISTORY_UPDATED') {
      renderHistory();
    }
  });

  startBtn.addEventListener('click', async () => {
    const content = contentTA.value.trim();
    const groups = groupsTA.value.split('\n').map(s => s.trim()).filter(Boolean);

    if (!content) { apLog('⚠️ Chưa nhập nội dung bài viết!', '#fb923c'); return; }
    if (groups.length === 0) { apLog('⚠️ Chưa nhập Group ID nào!', '#fb923c'); return; }

    const delayMs = parseInt(delaySlider.value, 10) * 1000;
    resetProgress(groups.length);
    startBtn.style.display = 'none';
    stopBtn.style.display = 'block';
    apLog(`🚀 Bắt đầu post ${groups.length} nhóm với delay ${delaySlider.value}s...`, '#00f0ff');

    try {
      const result = await chrome.runtime.sendMessage({
        type: 'DIRECT_POST',
        groups,
        message: content,
        delayMs,
      });

      if (result?.ok) {
        apLog(`🏁 Hoàn tất! Thành công: ${result.successCount}, Thất bại: ${result.failCount}`, '#00f0ff');
      } else {
        apLog(`❌ Lỗi: ${result?.error || 'Không xác định'}`, '#f43f5e');
      }
    } catch (err) {
      apLog(`❌ Exception: ${err.message}`, '#f43f5e');
    }

    startBtn.style.display = 'block';
    stopBtn.style.display = 'none';
  });

  stopBtn && stopBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'STOP_POSTING' });
    apLog('⏸ Yêu cầu dừng được gửi...', '#fb923c');
    stopBtn.style.display = 'none';
    startBtn.style.display = 'block';
  });
})();
