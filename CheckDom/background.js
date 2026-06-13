// ============================================================
//  WER CENTRAL BACKEND SERVICE WORKER (Combined Service Worker)
// ============================================================

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

const TAB_MODES = {};

// Keep track of the initial URL to determine tab modes (spam vs requests)
chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  if (details.url && (details.url.includes('messenger.com/requests') || details.url.includes('messenger.com/message_requests'))) {
    if (details.url.includes('folder=spam')) {
      TAB_MODES[details.tabId] = 'spam';
    } else if (details.url.includes('folder=requests')) {
      TAB_MODES[details.tabId] = 'requests';
    }
  }
});

// Clean up mapping when tab is closed
chrome.tabs.onRemoved.addListener((tabId) => {
  delete TAB_MODES[tabId];
});

// ============================================================
//  FB MESSENGER SNIFFER & DEBUGGER CORE (From ExtensionTesst1)
// ============================================================

const attachedTabs = new Set();   // tabId → debugger attached
let myUserId = null;              // Own FB user ID
let myUserVirtualName = null;     // Own FB user name
let brokerSocket = null;          // WebSocket connecting to Central Broker
let cachedDocId = null;           // Caching captured docId

// Load cached docId on startup
chrome.storage.local.get(['capturedDocId'], (res) => {
  if (res && res.capturedDocId) {
    cachedDocId = res.capturedDocId;
  }
});

function isFBTab(url) {
  return url && (url.includes('facebook.com') || url.includes('messenger.com'));
}

let isEnsuringScanningTabs = false;

// Ensure the target scraping tabs are open
function ensureScanningTabs(callback) {
  if (isEnsuringScanningTabs) {
    console.log(`[Auto-Check] ensureScanningTabs is already running. Skipping.`);
    if (callback) callback();
    return;
  }
  isEnsuringScanningTabs = true;

  chrome.tabs.query({}, (tabs) => {
    // 1. Check Facebook Notifications
    const fbNotifTabs = tabs.filter(t => t.url && t.url.includes('facebook.com/notifications'));
    if (fbNotifTabs.length === 0) {
      console.log(`[Auto-Check] Tab not found for Facebook Notifications. Creating one in background...`);
      chrome.tabs.create({ url: 'https://www.facebook.com/notifications', active: false });
    } else if (fbNotifTabs.length > 1) {
      console.log(`[Auto-Check] Found ${fbNotifTabs.length} Facebook Notification tabs. Closing duplicates...`);
      fbNotifTabs.slice(1).forEach(t => {
        chrome.tabs.remove(t.id, () => {
          if (chrome.runtime.lastError) console.warn(chrome.runtime.lastError.message);
        });
      });
    }

    // 2. Check Messenger Requests
    const msgRequestTabs = tabs.filter(t => t.url && (t.url.includes('messenger.com/requests') || t.url.includes('messenger.com/message_requests')));
    if (msgRequestTabs.length === 0) {
      console.log(`[Auto-Check] Tab not found for Messenger Requests. Creating one in background...`);
      chrome.tabs.create({ url: 'https://www.messenger.com/requests', active: false });
    } else if (msgRequestTabs.length > 1) {
      console.log(`[Auto-Check] Found ${msgRequestTabs.length} Messenger Request tabs. Closing duplicates...`);
      msgRequestTabs.slice(1).forEach(t => {
        chrome.tabs.remove(t.id, () => {
          if (chrome.runtime.lastError) console.warn(chrome.runtime.lastError.message);
        });
      });
    }

    // 3. Check Messenger Inbox (messenger.com/ or messenger.com/t/...)
    const msgInboxTabs = tabs.filter(t => {
      const u = t.url || '';
      return (u.includes('messenger.com') && !u.includes('/requests') && !u.includes('/message_requests'));
    });
    if (msgInboxTabs.length === 0) {
      console.log(`[Auto-Check] Tab not found for Messenger Inbox. Creating one in background...`);
      chrome.tabs.create({ url: 'https://www.messenger.com/', active: false });
    } else if (msgInboxTabs.length > 1) {
      console.log(`[Auto-Check] Found ${msgInboxTabs.length} Messenger Inbox tabs. Closing duplicates...`);
      msgInboxTabs.slice(1).forEach(t => {
        chrome.tabs.remove(t.id, () => {
          if (chrome.runtime.lastError) console.warn(chrome.runtime.lastError.message);
        });
      });
    }

    // Release the lock after 4 seconds
    setTimeout(() => {
      isEnsuringScanningTabs = false;
    }, 4000);

    if (callback) callback();
  });
}

// ============================================================
//  CENTRAL BROKER CONNECTOR (Port 8002)
// ============================================================

let currentBrokerAddress = 'localhost:8002';

function connectToCentralBroker() {
  if (brokerSocket && (brokerSocket.readyState === WebSocket.CONNECTING || brokerSocket.readyState === WebSocket.OPEN)) {
    return;
  }

  console.log(`[Broker] Khởi tạo kết nối tới ws://${currentBrokerAddress}...`);
  brokerSocket = new WebSocket(`ws://${currentBrokerAddress}`);

  brokerSocket.onopen = () => {
    console.log(`[Broker] Đã thông tuyến kết nối lên ws://${currentBrokerAddress}.`);
    startPingPongLoop();
    chrome.runtime.sendMessage({
      action: 'BROKER_STATUS',
      status: 'CONNECTED',
      actorId: myUserId,
      senderName: myUserVirtualName
    }).catch(() => { });
  };

  brokerSocket.onmessage = (event) => {
    try {
      const command = JSON.parse(event.data);
      
      // Handle token update from Broker socket
      if (command.action === 'set_token' || command.type === 'token' || command.action === 'token') {
        const token = command.token || command.access_token;
        if (token) {
          console.log('[Broker] Nhận token mới từ Server Broker. Đang cập nhật...');
          fbToken = token;
          chrome.storage.local.set({ fb_token: token });

          while (tokenResolveQueue.length > 0) {
            const resolve = tokenResolveQueue.shift();
            resolve(token);
          }
        }
      }

      if (command.action === 'EXECUTE_SEND') {
        console.log(`[Target Command] Nhận lệnh từ Server gửi đích danh cho actorId: ${command.actorId}`);

        const checkUserId = myUserId || '100088921827361';
        if (command.actorId !== checkUserId) {
          console.log(`[Skip] Lệnh không thuộc về tài khoản này`);
          return;
        }

        sendReply(command.threadId, command.text)
          .then(ok => { console.log(`[Broker] Gửi tin nhắn tự động: ${ok ? "Thành công" : "Thất bại"}`); })
          .catch(err => { console.error("[Broker] Lỗi gửi tin nhắn tự động:", err); });
      }
    } catch (e) {
      console.error("[Broker Error] Lỗi phân tích gói tin lệnh từ server:", e);
    }
  };

  brokerSocket.onclose = () => {
    chrome.runtime.sendMessage({ action: 'BROKER_STATUS', status: 'DISCONNECTED' }).catch(() => { });
    setTimeout(connectToCentralBroker, 5000);
  };

  brokerSocket.onerror = (err) => {
    chrome.runtime.sendMessage({ action: 'BROKER_STATUS', status: 'DISCONNECTED' }).catch(() => { });
  };
}

function startPingPongLoop() {
  if (!brokerSocket || brokerSocket.readyState !== WebSocket.OPEN) return;

  const activeActorId = myUserId || '100088921827361';
  const activeName = myUserVirtualName || 'Đang đồng bộ...';
  const workerName = `message_${myUserVirtualName || 'Khach'}`;

  chrome.storage.local.get({ groupDocIds: {} }, (res) => {
    const groupDocIds = res.groupDocIds || {};
    const groupsArray = Object.values(groupDocIds).map(g => ({
      groudId: g.groupId,
      DocId: g.docId
    }));

    if (brokerSocket && brokerSocket.readyState === WebSocket.OPEN) {
      brokerSocket.send(JSON.stringify({
        type: 'PING_ONLINE',
        actorId: activeActorId,
        senderName: activeName,
        name: workerName,
        groups: groupsArray,
        Area: 'message',
        area: 'message'
      }));
    }
  });

  chrome.runtime.sendMessage({
    action: 'BROKER_STATUS',
    status: 'CONNECTED',
    actorId: activeActorId,
    senderName: activeName,
    isPing: true
  }).catch(() => { });
}

setInterval(() => { startPingPongLoop(); }, 10000);

// Forward sniffed messages to Central Broker
function forwardToBroker(logObj) {
  if (logObj.direction === 'OUTBOUND') {
    return;
  }

  if (brokerSocket && brokerSocket.readyState === WebSocket.OPEN) {
    const workerName = `message_${myUserVirtualName || 'Khach'}`;
    const payload = {
      type: 'CLIENT_MSG_INBOUND',
      routeToActorId: myUserId || '100088921827361',
      myUserVirtualName: myUserVirtualName || 'Đang đồng bộ...',
      threadId: logObj.threadId,
      customerName: logObj.senderName,
      customerAvatar: logObj.customerAvatar,
      customerGender: logObj.gender || 'N/A',
      customerBirthday: logObj.birthday || 'N/A',
      customerHometown: logObj.hometown || 'N/A',
      customerLocation: logObj.location || 'N/A',
      customerEmail: logObj.email || 'N/A',
      text: logObj.content || '(Không có nội dung)',
      rawPayload: logObj.rawPayload || '',
      name: workerName,
      Area: 'message',
      area: 'message'
    };
    brokerSocket.send(JSON.stringify(payload));
    console.log(`[Broker Push] Đã trung chuyển tin nhắn lên server Broker:`, payload);
  }
}

let fbToken = null;
let profileSocketAddress = 'localhost:8002';
const profileCache = {};

chrome.storage.local.get(['broker_address', 'myUserId', 'myUserVirtualName', 'fb_token', 'profile_server_address'], (res) => {
  if (res.broker_address && !res.broker_address.includes('8989')) {
    currentBrokerAddress = res.broker_address;
  } else {
    currentBrokerAddress = 'localhost:8002';
    chrome.storage.local.set({ broker_address: 'localhost:8002' });
  }

  if (res.myUserId) myUserId = res.myUserId;
  if (res.myUserVirtualName) myUserVirtualName = res.myUserVirtualName;
  
  if (res.profile_server_address) {
    profileSocketAddress = res.profile_server_address;
  } else {
    profileSocketAddress = currentBrokerAddress;
  }

  if (res.fb_token) {
    fbToken = res.fb_token;
    syncMyOwnProfile(fbToken);
  }

  connectToCentralBroker();
  connectToProfileServer();
  ensureScanningTabs(); // Ensure tabs are open on load
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.fb_token) {
    fbToken = changes.fb_token.newValue;
    syncMyOwnProfile(fbToken);
  }
  if (area === 'local' && changes.profile_server_address) {
    profileSocketAddress = changes.profile_server_address.newValue;
    if (profileSocket) {
      profileSocket.onclose = null;
      profileSocket.onerror = null;
      try { profileSocket.close(); } catch (e) { }
    }
    profileSocket = null;
    connectToProfileServer();
  }
});

async function syncMyOwnProfile(token) {
  if (!token) return;
  try {
    const resp = await fetch(`https://graph.facebook.com/me?fields=id,name&access_token=${encodeURIComponent(token)}`);
    const data = await resp.json();
    if (data && data.name) {
      console.log("[ProfileSync] Token hợp lệ. Thuộc về:", data.name, data.id);
      startPingPongLoop();
    }
  } catch (e) {
    console.error("[ProfileSync] Lỗi xác thực Token:", e);
  }
}

function getInbox(cb) { chrome.storage.local.get({ inbox: {} }, r => cb(r.inbox)); }

const recentMessagesCache = new Map();

function pushMessage(logObj) {
  const dupKey = `${logObj.threadId}_${logObj.content}`;
  const lastSeen = recentMessagesCache.get(dupKey);
  const now = Date.now();
  if (lastSeen && (now - lastSeen) < 3000) {
    // console.log("[Dedupe] Bỏ qua tin nhắn trùng lặp:", dupKey);
    return;
  }
  recentMessagesCache.set(dupKey, now);

  chrome.storage.local.get({ messages: [] }, (result) => {
    const list = result.messages;
    const isDup = list.length > 0
      && list[0].threadId === logObj.threadId
      && list[0].content === logObj.content
      && (Date.now() - list[0].ts) < 2000;

    if (isDup) return;

    list.unshift(logObj);
    if (list.length > 60) list.length = 60;

    chrome.storage.local.set({ messages: list }, () => {
      chrome.runtime.sendMessage({ action: "NEW_MESSAGE", data: logObj }).catch(() => { });
    });
  });

  const threadId = logObj.threadId;
  if (threadId && threadId !== 'Unknown') {
    getInbox(inbox => {
      const key = threadId;
      const prev = inbox[key];

      if (prev && prev.body === logObj.content && (Date.now() - prev.updatedAt) < 2000) return;

      const direction = logObj.direction || 'INBOUND';

      const entry = {
        key: key,
        threadId: threadId,
        actorId: logObj.actorId || '',
        senderName: logObj.senderName,
        customerAvatar: logObj.customerAvatar,
        body: logObj.content || '(media)',
        direction: direction,
        time: logObj.time,
        updatedAt: logObj.ts,
        label: logObj.sourceLabel || '',
      };

      inbox[key] = entry;
      chrome.storage.local.set({ inbox });
      chrome.runtime.sendMessage({ action: 'INBOX_UPDATE', entry }).catch(() => { });
    });
  }

  forwardToBroker(logObj);
}

function parseMQTTFrame(uint8Array, sourceLabel) {
  try {
    let offset = 0;
    const packetType = (uint8Array[offset] >> 4) & 0x0F;
    offset++;

    let remainingLength = 0;
    let multiplier = 1;
    let byte;
    do {
      if (offset >= uint8Array.length) return false;
      byte = uint8Array[offset++];
      remainingLength += (byte & 0x7F) * multiplier;
      multiplier *= 128;
    } while ((byte & 0x80) !== 0 && multiplier <= 128 * 128 * 128);

    if (packetType !== 3) return false;

    if (offset + 2 > uint8Array.length) return false;
    const topicLen = (uint8Array[offset] << 8) | uint8Array[offset + 1];
    offset += 2;

    const topicBytes = uint8Array.slice(offset, offset + topicLen);
    const topic = new TextDecoder('utf-8').decode(topicBytes);
    offset += topicLen;

    const qos = (uint8Array[0] >> 1) & 0x03;
    if (qos > 0) offset += 2;

    const payloadBytes = uint8Array.slice(offset);
    const payloadStr = new TextDecoder('utf-8').decode(payloadBytes);

    return extractFromPayload(payloadStr, topic, sourceLabel, payloadStr);
  } catch (e) { return false; }
}

function parseJSONFrame(uint8Array, sourceLabel) {
  try {
    const bytesList = Array.from(uint8Array);
    const jsonStartIndex = bytesList.indexOf(123);
    if (jsonStartIndex === -1) return false;

    const jsonBytes = uint8Array.slice(jsonStartIndex);
    let jsonString = new TextDecoder('utf-8').decode(jsonBytes);

    jsonString = jsonString.replace(/^for\s*\(;;\);/, '').trim();

    let dataObj;
    try { dataObj = JSON.parse(jsonString); } catch { return false; }

    const payloadStr = typeof dataObj.payload === 'string' ? dataObj.payload : JSON.stringify(dataObj);

    if (!payloadStr.includes('insertMessage') && !payloadStr.includes('updateThreadSnippet')) {
      if (/(pending|spam|other|message_requests)/i.test(payloadStr)) {
        return extractFromPayload(payloadStr, 'ajax', sourceLabel, jsonString);
      }
      return false;
    }

    return extractFromPayload(payloadStr, 'ajax', sourceLabel, jsonString);
  } catch (e) { return false; }
}

function extractFromPayload(payloadStr, topic, sourceLabel, rawPayload = null) {
  let folderType = 'Inbox';

  const folderMatch = payloadStr.match(/("folder"|"thread_folder"|"folder_name"|"folderName"|"threadFolder"|"folderType")\s*:\s*"([^"]+)"/i);
  if (folderMatch) {
    const f = folderMatch[2].toLowerCase();
    if (f === 'pending' || f === 'other' || f === 'message_requests') folderType = 'Tin nhắn chờ';
    else if (f === 'spam') folderType = 'Spam';
    else if (f === 'archived') folderType = 'Lưu trữ';
  }

  let threadId = 'Unknown';
  const threadPatterns = [
    /(?:verifyThreadExists|updateThreadSnippet|insertMessage)".*?\[\s*19\s*,\s*"([0-9]+)"/i,
    /"thread_id"\s*:\s*"?([0-9]+)"?/i,
    /"tid"\s*:\s*"?([0-9]+)"?/i,
    /t_(\d{10,})/
  ];
  for (const re of threadPatterns) {
    const m = payloadStr.match(re);
    if (m) { threadId = m[1]; break; }
  }

  if (threadId === 'Unknown') {
    return false;
  }

  let actorId = '';
  const actorPatterns = [
    /"actorId"\s*:\s*"?([0-9]+)"?/i,
    /"author"\s*:\s*"(?:FBID:|fbid:)?([0-9]+)"/i,
    /"sender_fbid"\s*:\s*"?([0-9]+)"?/i
  ];
  for (const re of actorPatterns) {
    const m = payloadStr.match(re);
    if (m) { actorId = m[1]; break; }
  }

  if (!myUserId) {
    const m = payloadStr.match(/"USER_ID"\s*:\s*"?(\d{5,})/) || payloadStr.match(/"actorFbId"\s*:\s*"?(\d{5,})/);
    if (m) { myUserId = m[1]; chrome.storage.local.set({ myUserId }); startPingPongLoop(); }
  }

  const direction = (myUserId && actorId && actorId === String(myUserId)) ? 'OUTBOUND' : 'INBOUND';

  let senderName = '';
  const senderPatterns = [
    /"sender_name"\s*:\s*"([^"]+)"/i,
    /"name"\s*:\s*"([^"]+)"/i,
    /\[\s*"messaging"\s*,\s*"[^"]+"\s*,\s*"([^"]+)"/i,
    /"text"\s*:\s*"([^"]+)"\s*,\s*"name"/i
  ];
  for (const re of senderPatterns) {
    const m = payloadStr.match(re);
    if (m && m[1] !== 'Bạn' && !m[1].startsWith('t_')) {
      senderName = m[1];
      break;
    }
  }

  if (!senderName) {
    senderName = (direction === 'OUTBOUND') ? 'Bạn' : `Khách hàng (${actorId || threadId})`;
  }

  let customerAvatar = '';
  if (actorId && actorId !== String(myUserId)) {
    customerAvatar = `https://graph.facebook.com/v19.0/${actorId}/picture?type=large`;
  } else if (direction === 'OUTBOUND' && myUserId) {
    customerAvatar = `https://graph.facebook.com/v19.0/${myUserId}/picture?type=large`;
  }

  let messageContent = '';
  const msgPatterns = [
    /updateThreadSnippet".*?\[\s*19\s*,\s*"[0-9]+"\s*\]\s*,\s*"([^"]+)"/i,
    /"body"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/i,
    /insertMessage\s*?,\s*?"([^"]+)"/i,
    /"snippet"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/i,
    /"text"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/i
  ];
  for (const re of msgPatterns) {
    const m = payloadStr.match(re);
    if (m) {
      try { messageContent = JSON.parse('"' + m[1] + '"'); } catch { messageContent = m[1]; }
      break;
    }
  }

  const now = new Date();
  const logObj = {
    ts: Date.now(),
    time: now.toLocaleTimeString('vi-VN', { hour12: false }),
    threadId,
    actorId,
    direction,
    senderName,
    customerAvatar,
    folderType,
    sourceLabel,
    topic: topic || '',
    content: messageContent || '(media / sticker)',
    url: `MESSENGER ➔ [${folderType}]`,
    rawPayload: rawPayload || payloadStr,
  };

  const targetId = actorId || threadId;

  if (targetId && targetId !== 'Unknown') {
    if (fbToken) {
      if (profileCache[targetId]) {
        const profile = profileCache[targetId];
        if (profile.name && profile.name !== 'N/A' && senderName.startsWith('Khách hàng (')) {
          logObj.senderName = profile.name;
        }
        if (profile.avatar) logObj.customerAvatar = profile.avatar;
        logObj.gender = profile.gender;
        logObj.birthday = profile.birthday;
        logObj.hometown = profile.hometown;
        logObj.location = profile.location;
        logObj.email = profile.email;
        pushMessage(logObj);
      } else {
        fetchUserProfile(targetId, fbToken).then(profile => {
          if (profile) {
            profileCache[targetId] = profile;
            if (profile.name && profile.name !== 'N/A' && senderName.startsWith('Khách hàng (')) {
              logObj.senderName = profile.name;
            }
            if (profile.avatar) logObj.customerAvatar = profile.avatar;
            logObj.gender = profile.gender;
            logObj.birthday = profile.birthday;
            logObj.hometown = profile.hometown;
            logObj.location = profile.location;
            logObj.email = profile.email;
          }
          pushMessage(logObj);
        }).catch(err => {
          console.error(`[Fallback Profile] Lỗi fetch cho ID ${targetId}:`, err);
          if (err.message && (err.message.includes("190") || err.message.toLowerCase().includes("token") || err.message.toLowerCase().includes("auth") || err.message.toLowerCase().includes("graph api error"))) {
            console.log(`[Profile Fetch] Token hết hạn. Yêu cầu token mới...`);
            fbToken = null;
            chrome.storage.local.remove('fb_token');
            requestTokenFromServer("expired");
          }
          pushMessage(logObj);
        });
      }
    } else {
      if (Date.now() - (globalThis.lastTokenReqTs || 0) > 5000) {
        globalThis.lastTokenReqTs = Date.now();
        console.log(`[Profile Fetch] Không có Token để lấy Profile. Gửi yêu cầu...`);
        requestTokenFromServer("missing");
      }
      pushMessage(logObj);
    }
  } else {
    pushMessage(logObj);
  }

  return true;
}

function parseAndLogBinary(uint8Array, sourceLabel) {
  if (uint8Array.length < 4) return;
  const isMQTT = parseMQTTFrame(uint8Array, sourceLabel);
  if (!isMQTT) {
    parseJSONFrame(uint8Array, sourceLabel);
  }
}

// ============================================================
//  CHROME DEBUGGER EVENT LISTENER
// ============================================================
chrome.debugger.onEvent.addListener((source, method, params) => {
  if (method === "Network.webSocketFrameReceived") {
    const frame = params.response;
    if (frame.payloadData) {
      try {
        if (frame.opcode === 1) {
          const encoder = new TextEncoder();
          parseAndLogBinary(encoder.encode(frame.payloadData), "WebSocket (Text)");
        } else {
          const binary = atob(frame.payloadData);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          parseAndLogBinary(bytes, "WebSocket (MQTT)");
        }
      } catch (e) {
        console.error("[Debugger] Lỗi xử lý WebSocket Frame:", e);
      }
    }
  }

  if (method === "Network.responseReceived") {
    const url = params.response?.url || '';
    const isTarget = url.includes("api/graphql") || url.includes("pull") || url.includes("client/push") || url.includes("ajax") || url.includes("messaging");
    if (!isTarget) return;

    chrome.debugger.sendCommand({ tabId: source.tabId }, "Network.getResponseBody", { requestId: params.requestId }, (response) => {
      if (chrome.runtime.lastError || !response || !response.body) return;
      try {
        if (response.base64Encoded) {
          const binary = atob(response.body);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          parseAndLogBinary(bytes, "HTTP GraphQL (binary)");
        } else {
          const encoder = new TextEncoder();
          parseAndLogBinary(encoder.encode(response.body), "HTTP GraphQL (text)");
        }
      } catch (e) { }
    });
  }
});

// ============================================================
//  MESSAGE LISTENERS
// ============================================================
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === 'ENSURE_SCANNING_TABS') {
    ensureScanningTabs(() => {
      sendResponse({ ok: true });
    });
    return true; // Keep message channel open for async response
  }

  if (msg.action === 'FETCH_PROFILE_FOR_USER') {
    const targetId = msg.userId;
    if (profileCache[targetId]) {
      sendResponse({ ok: true, profile: profileCache[targetId] });
    } else if (fbToken) {
      fetchUserProfile(targetId, fbToken).then(profile => {
        profileCache[targetId] = profile;
        sendResponse({ ok: true, profile });
      }).catch(err => {
        sendResponse({ ok: false, error: err.toString() });
      });
    } else {
      sendResponse({ ok: false, error: 'No FB token available' });
    }
    return true; // Keep connection open
  }

  // From CheckDom
  if (msg.type === "GET_TAB_MODE" && sender.tab) {
    const mode = TAB_MODES[sender.tab.id] || 'requests';
    sendResponse({ mode: mode });
    return false;
  }

  if (msg.type === "ACTIVATE_TAB" && sender.tab) {
    // Handled or ignored
    return false;
  }

  // ── Messenger Inbox Monitor ───────────────────────────────────────────
  if (msg.type === 'MESSENGER_INBOUND') {
    // New message detected in top 5 conversations
    const targetId = msg.userId || '';
    const logObj = {
      threadId: msg.threadId,
      actorId:  targetId,
      senderName: msg.customerName || 'Unknown',
      customerAvatar: msg.customerAvatar || '',
      gender: 'N/A',
      birthday: 'N/A',
      hometown: 'N/A',
      location: 'N/A',
      email: 'N/A',
      content: msg.preview || '(Tin nhắn mới)',
      rawPayload: JSON.stringify(msg),
      direction: 'INBOUND',
      time: new Date().toLocaleTimeString('vi-VN', { hour12: false }),
      ts: Date.now(),
      sourceLabel: msg.isE2EE ? 'E2EE Messenger' : 'Messenger'
    };

    const proceedForward = (finalLog) => {
      console.log(`[Messenger Monitor] Forwarding to broker: ${finalLog.senderName} (${finalLog.threadId})`);
      forwardToBroker(finalLog);
      pushMessage(finalLog);
    };

    if (targetId && targetId !== 'Unknown') {
      if (fbToken) {
        if (profileCache[targetId]) {
          const profile = profileCache[targetId];
          if (profile.name && profile.name !== 'N/A') {
            logObj.senderName = profile.name;
          }
          if (profile.avatar) logObj.customerAvatar = profile.avatar;
          logObj.gender = profile.gender;
          logObj.birthday = profile.birthday;
          logObj.hometown = profile.hometown;
          logObj.location = profile.location;
          logObj.email = profile.email;
          proceedForward(logObj);
        } else {
          fetchUserProfile(targetId, fbToken).then(profile => {
            if (profile) {
              profileCache[targetId] = profile;
              if (profile.name && profile.name !== 'N/A') {
                logObj.senderName = profile.name;
              }
              if (profile.avatar) logObj.customerAvatar = profile.avatar;
              logObj.gender = profile.gender;
              logObj.birthday = profile.birthday;
              logObj.hometown = profile.hometown;
              logObj.location = profile.location;
              logObj.email = profile.email;
            }
            proceedForward(logObj);
          }).catch(err => {
            console.error(`[Fallback Profile] Lỗi fetch cho ID ${targetId}:`, err);
            proceedForward(logObj);
          });
        }
      } else {
        proceedForward(logObj);
      }
    } else {
      proceedForward(logObj);
    }
    
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'MESSENGER_INITIAL') {
    // Save to cache
    lastMessengerConvs = msg.conversations || [];
    // Initial load of top 5 conversations — forward to sidebar for display
    chrome.runtime.sendMessage({
      action: 'MESSENGER_RECENT_UPDATE',
      conversations: lastMessengerConvs
    }).catch(() => {});
    console.log(`[Messenger Monitor] Initial load: ${lastMessengerConvs.length} conversations`);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'GET_MESSENGER_RECENT') {
    sendResponse({ conversations: lastMessengerConvs });
    return false;
  }

  if (msg.type === 'MESSENGER_USER_MAPPED') {
    // Update cache if conversation exists
    const conv = lastMessengerConvs.find(c => c.threadId === msg.threadId);
    if (conv) {
      conv.userId = msg.userId;
    }
    
    // Content script resolved a threadId → real userId
    console.log(`[Messenger Monitor] User mapped: ${msg.threadId} → ${msg.userId}`);
    // Broadcast to sidebar
    chrome.runtime.sendMessage({
      action: 'MESSENGER_USER_MAPPED',
      threadId: msg.threadId,
      userId: msg.userId
    }).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  // From ExtensionTesst1
  if (msg.action === 'RECONNECT_BROKER') {
    currentBrokerAddress = msg.address;
    profileSocketAddress = msg.address;
    
    if (brokerSocket) {
      brokerSocket.onclose = null; brokerSocket.onerror = null;
      try { brokerSocket.close(); } catch (e) { }
    }
    brokerSocket = null;
    chrome.runtime.sendMessage({ action: 'BROKER_STATUS', status: 'DISCONNECTED' }).catch(() => { });
    connectToCentralBroker();

    if (profileSocket) {
      profileSocket.onclose = null; profileSocket.onerror = null;
      try { profileSocket.close(); } catch (e) { }
    }
    profileSocket = null;
    connectToProfileServer();

    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === 'RECONNECT_TRACKER') {
    chrome.storage.local.get(['ws_ip', 'ws_port'], (res) => {
      if (res.ws_ip) trackerCurrentIp = res.ws_ip === 'localhost' ? '127.0.0.1' : res.ws_ip;
      if (res.ws_port) trackerCurrentPort = res.ws_port;
      console.log("[Tracker WS] Manual reconnect requested...");
      if (trackerWs) {
        trackerWs.onclose = null;
        trackerWs.onerror = null;
        trackerWs.close();
        trackerWs = null;
      }
      if (trackerWsReconnectTimeout) {
        clearTimeout(trackerWsReconnectTimeout);
        trackerWsReconnectTimeout = null;
      }
      connectTrackerWebSocket();
    });
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === 'FETCH_TOKEN_MANUAL') {
    console.log('[ProfileScanner] Yêu cầu lấy token thủ công từ UI...');
    if (profileSocket && profileSocket.readyState === 1) {
      requestTokenFromServer('manual');
      sendResponse({ ok: true, method: 'websocket' });
    } else {
      const workerName = `message_${myUserVirtualName || 'Khach'}`;
      fetch(`http://${profileSocketAddress.split(':')[0]}:8002/token?name=${encodeURIComponent(workerName)}&Area=message&area=message`)
        .then(r => r.json())
        .then(data => {
          const token = data.token || data.access_token;
          if (token) {
            fbToken = token;
            chrome.storage.local.set({ fb_token: token });
            console.log(`[ProfileScanner] Đã nhận token từ HTTP: ${token.substring(0, 10)}...`);
            sendResponse({ ok: true, method: 'http' });
          } else {
            sendResponse({ ok: false, error: 'No token in response' });
          }
        })
        .catch(err => {
          console.error('[ProfileScanner] Lỗi fetch HTTP token:', err);
          sendResponse({ ok: false, error: err.toString() });
        });
    }
    return true;
  }

  if (msg.action === 'REFRESH_TOKEN_MANUAL') {
    console.log('[Token Control] Yêu cầu làm mới token thủ công...');
    if (brokerSocket && brokerSocket.readyState === 1) {
      brokerSocket.send(JSON.stringify({ action: 'refresh_token' }));
      sendResponse({ ok: true, method: 'websocket' });
    } else {
      fetch(`http://${currentBrokerAddress}/refresh-token`, { method: 'POST' })
        .then(r => r.json())
        .then(data => {
          if (data.ok) {
            sendResponse({ ok: true, method: 'http', message: data.message });
          } else {
            sendResponse({ ok: false, error: data.error || 'No response details' });
          }
        })
        .catch(err => {
          console.error('[Token Control] Lỗi gọi HTTP refresh-token:', err);
          sendResponse({ ok: false, error: err.toString() });
        });
    }
    return true;
  }

  if (msg.action === 'REPORT_ACTOR_ID') {
    if (msg.actorId) { myUserId = msg.actorId; chrome.storage.local.set({ myUserId }); }
    if (msg.actorName) { myUserVirtualName = msg.actorName; chrome.storage.local.set({ myUserVirtualName }); }
    startPingPongLoop();
    sendResponse({ ok: true });
    return true;
  }

  if (msg.action === 'GET_BROKER_STATUS') {
    const isConnected = brokerSocket && brokerSocket.readyState === 1;
    sendResponse({ status: isConnected ? 'CONNECTED' : 'DISCONNECTED', actorId: myUserId, senderName: myUserVirtualName });
    return true;
  }

  if (msg.action === 'GET_INBOX') {
    getInbox(inbox => sendResponse({ inbox }));
    return true;
  }

  if (msg.action === 'SEND_REPLY') {
    sendReply(msg.threadId, msg.text)
      .then(ok => sendResponse({ ok }))
      .catch(e => sendResponse({ ok: false, error: String(e) }));
    return true;
  }

  // From bridge.js – save intercepted ComposerStoryCreateMutation schema
  if (msg.type === 'SAVE_POST_MUTATION_SCHEMA') {
    if (!schemaCaptureMode) {
      // Không trong chế độ capture – bỏ qua
      sendResponse({ ok: false, reason: 'capture_mode_off' });
      return false;
    }
    // Tắt nghe ngay sau khi bắt được
    schemaCaptureMode = false;
    cachedDocId = msg.docId; // Cập nhật biến memory
    
    if (capturingGroupId) {
      const gid = capturingGroupId;
      const gname = capturingGroupName || `Nhóm ${gid}`;
      const gavatar = capturingGroupAvatar || '';
      
      chrome.storage.local.get({ groupDocIds: {} }, (res) => {
        const groupDocIds = res.groupDocIds || {};
        groupDocIds[gid] = {
          groupId: gid,
          name: gname,
          avatar: gavatar,
          docId: msg.docId,
          variables: msg.variables,
          timestamp: Date.now()
        };
        chrome.storage.local.set({
          groupDocIds,
          capturedDocId: msg.docId,
          capturedVariables: msg.variables
        }, () => {
          console.log(`[AutoPost] ✅ Đã bắt và lưu DocID cho nhóm: ${gname} (${gid}) -> ${msg.docId}`);
          
          chrome.runtime.sendMessage({
            type: 'GROUP_SCHEMA_CAPTURED',
            groupId: gid,
            docId: msg.docId,
            groupDocIds
          }).catch(() => {});
          
          // Clear group-specific capture state
          capturingGroupId = null;
          capturingGroupName = null;
          capturingGroupAvatar = null;
        });
      });
    } else {
      chrome.storage.local.set({
        capturedDocId: msg.docId,
        capturedVariables: msg.variables
      });
      console.log('[AutoPost] ✅ Đã bắt được mutation schema! docId:', msg.docId);
      // Thông báo lại cho sidebar
      chrome.runtime.sendMessage({
        type: 'SCHEMA_CAPTURED_ALERT',
        docId: msg.docId
      }).catch(() => { });
    }
    
    sendResponse({ ok: true });
    return false;
  }

  // Bắt đầu chế độ lắng nghe API cho một nhóm cụ thể
  if (msg.type === 'START_CAPTURE_GROUP_SCHEMA') {
    schemaCaptureMode = true;
    capturingGroupId = msg.groupId;
    capturingGroupName = msg.groupName;
    capturingGroupAvatar = msg.groupAvatar;
    
    lastActiveGroup = {
      groupId: msg.groupId,
      name: msg.groupName,
      avatar: msg.groupAvatar
    };
    
    // Broadcast to sidebar
    chrome.runtime.sendMessage({
      type: 'ACTIVE_GROUP_CHANGED',
      lastActiveGroup
    }).catch(() => {});
    
    console.log(`[AutoPost] 🎙 Bắt đầu lắng nghe DocID cho group ${msg.groupId} (${msg.groupName})...`);
    
    // Tự động tắt sau 5 phút nếu không bắt được gì
    setTimeout(() => {
      if (schemaCaptureMode && capturingGroupId === msg.groupId) {
        schemaCaptureMode = false;
        capturingGroupId = null;
        capturingGroupName = null;
        capturingGroupAvatar = null;
        chrome.runtime.sendMessage({ type: 'CAPTURE_TIMEOUT' }).catch(() => { });
        console.log('[AutoPost] ⏱ Hết thời gian lắng nghe cho group.');
      }
    }, 5 * 60 * 1000);
    sendResponse({ ok: true });
    return false;
  }

  // Đã vào nhóm đã có sẵn DocID - cập nhật nhóm hoạt động cuối cùng
  if (msg.type === 'ENTERED_GROUP_WITH_DOCID') {
    lastActiveGroup = {
      groupId: msg.groupId,
      name: msg.groupName,
      avatar: msg.groupAvatar
    };
    
    // Broadcast to sidebar
    chrome.runtime.sendMessage({
      type: 'ACTIVE_GROUP_CHANGED',
      lastActiveGroup
    }).catch(() => {});
    
    console.log(`[AutoPost] 👥 Đã vào nhóm: ${msg.groupName} (${msg.groupId})`);
    sendResponse({ ok: true });
    return false;
  }

  // Lấy thông tin nhóm hoạt động cuối cùng để tự điền form
  if (msg.type === 'GET_LAST_ACTIVE_GROUP') {
    sendResponse({ lastActiveGroup });
    return false;
  }

  // Lấy trạng thái lắng nghe hiện tại
  if (msg.type === 'GET_CAPTURE_STATE') {
    sendResponse({
      schemaCaptureMode,
      capturingGroupId,
      capturingGroupName,
      capturingGroupAvatar
    });
    return false;
  }

  // Tự động nhận diện group từ tab đang hoạt động và bật lắng nghe
  if (msg.type === 'DETECT_ACTIVE_TAB_GROUP_MANUALLY') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs.length === 0) {
        sendResponse({ ok: false, error: 'Không tìm thấy tab nào đang hoạt động.' });
        return;
      }
      const tab = tabs[0];
      if (!tab.url || !tab.url.includes('facebook.com/groups/')) {
        sendResponse({ ok: false, error: 'Tab hiện tại không phải là trang Nhóm Facebook.' });
        return;
      }
      chrome.tabs.sendMessage(tab.id, { action: 'DETECT_GROUP_MANUALLY' }, (res) => {
        if (chrome.runtime.lastError) {
          sendResponse({ ok: false, error: 'Không thể kết nối với tab Facebook. Vui lòng tải lại trang Facebook.' });
          return;
        }
        if (res && res.ok) {
          lastActiveGroup = {
            groupId: res.groupId,
            name: res.name,
            avatar: res.avatar
          };
          
          // Tự động kích hoạt trạng thái lắng nghe (Capture Mode) cho nhóm này
          schemaCaptureMode = true;
          capturingGroupId = res.groupId;
          capturingGroupName = res.name;
          capturingGroupAvatar = res.avatar;
          
          // Broadcast tới sidebar
          chrome.runtime.sendMessage({
            type: 'ACTIVE_GROUP_CHANGED',
            lastActiveGroup
          }).catch(() => {});
          
          // Đặt thời gian tắt tự động sau 5 phút
          setTimeout(() => {
            if (schemaCaptureMode && capturingGroupId === res.groupId) {
              schemaCaptureMode = false;
              capturingGroupId = null;
              capturingGroupName = null;
              capturingGroupAvatar = null;
              chrome.runtime.sendMessage({ type: 'CAPTURE_TIMEOUT' }).catch(() => { });
            }
          }, 5 * 60 * 1000);
          
          sendResponse({ ok: true, lastActiveGroup });
        } else {
          sendResponse({ ok: false, error: res?.error || 'Không thể lấy thông tin nhóm.' });
        }
      });
    });
    return true; // Giữ kết nối phản hồi bất đồng bộ
  }

  // Bắt đầu chế độ lắng nghe API (từ sidebar)
  if (msg.type === 'START_CAPTURE_SCHEMA') {
    schemaCaptureMode = true;
    capturingGroupId = null; // Reset group capture
    console.log('[AutoPost] 🎙 Bắt đầu lắng nghe ComposerStoryCreateMutation...');
    // Tự động tắt sau 5 phút nếu không bắt được gì
    setTimeout(() => {
      if (schemaCaptureMode && !capturingGroupId) {
        schemaCaptureMode = false;
        chrome.runtime.sendMessage({ type: 'CAPTURE_TIMEOUT' }).catch(() => { });
        console.log('[AutoPost] ⏱ Hết thời gian lắng nghe (5 phút).');
      }
    }, 5 * 60 * 1000);
    sendResponse({ ok: true });
    return false;
  }

  // Hủy chế độ lắng nghe
  if (msg.type === 'CANCEL_CAPTURE_SCHEMA') {
    schemaCaptureMode = false;
    capturingGroupId = null;
    capturingGroupName = null;
    capturingGroupAvatar = null;
    console.log('[AutoPost] ❌ Đã hủy chế độ lắng nghe.');
    sendResponse({ ok: true });
    return false;
  }

  // Manual post from sidebar
  if (msg.type === 'DIRECT_POST') {
    handleDirectPost(msg.groups, msg.message, msg.docId, msg.delayMs || 2000, null, null, 'manual')
      .then(result => sendResponse(result))
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'STOP_POSTING') {
    isAutoPosting = false;
    sendResponse({ ok: true });
    return false;
  }
});

// ============================================================
//  AUTO POST ENGINE (from ADDmore)
// ============================================================
let isAutoPosting = false;
let schemaCaptureMode = false; // true khi đang lắng nghe API post của Facebook
let autoPostTab = null; // dedicated tab ID for posting

let lastMessengerConvs = [];

// Group-specific capture state variables
let capturingGroupId = null;
let capturingGroupName = null;
let capturingGroupAvatar = null;

// Store the most recently visited Facebook group page details
let lastActiveGroup = null;

function waitForTabLoad(tabId) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('Tab load timeout'));
    }, 30000);
    function listener(updatedTabId, info) {
      if (updatedTabId === tabId && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        clearTimeout(timeout);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

function savePostHistory(entry) {
  chrome.storage.local.get({ postHistory: [] }, (res) => {
    const history = res.postHistory || [];
    history.unshift(entry);
    if (history.length > 200) history.length = 200;
    chrome.storage.local.set({ postHistory: history }, () => {
      chrome.runtime.sendMessage({ type: 'POST_HISTORY_UPDATED' }).catch(() => {});
    });
  });
}

async function handleDirectPost(groups, message, targetDocId, delayMs = 2000, onProgress = null, targetVariables = null, source = 'manual') {
  isAutoPosting = true;
  const results = [];

  const schema = await new Promise((resolve) =>
    chrome.storage.local.get(['capturedDocId', 'capturedVariables', 'groupDocIds'], resolve)
  );
  const groupDocIds = schema.groupDocIds || {};

  // Ưu tiên dùng capturedDocId & capturedVariables nếu chúng tồn tại,
  // tránh bị đè bởi docId mặc định của server khi gọi từ Hub.
  const finalDocId = (targetDocId === "26950268144643228" && schema.capturedDocId)
    ? schema.capturedDocId
    : (targetDocId || schema.capturedDocId || '25996223396680352');

  const finalVariables = (finalDocId === schema.capturedDocId && schema.capturedVariables)
    ? schema.capturedVariables
    : (targetVariables || null);

  // Reuse or create a dedicated auto-post tab
  if (autoPostTab) {
    try {
      await chrome.tabs.get(autoPostTab);
    } catch (e) {
      autoPostTab = null;
    }
  }

  if (!autoPostTab) {
    const existingTabs = await chrome.tabs.query({ url: '*://*.facebook.com/*' });
    if (existingTabs.length > 0) {
      autoPostTab = existingTabs[0].id;
    } else {
      const newTab = await chrome.tabs.create({ url: 'https://www.facebook.com/', active: false });
      autoPostTab = newTab.id;
      await waitForTabLoad(autoPostTab);
      await new Promise(r => setTimeout(r, 2000));
    }
  }

  for (let i = 0; i < groups.length; i++) {
    if (!isAutoPosting) {
      if (onProgress) onProgress({ current: i, total: groups.length, status: 'stopped' });
      chrome.runtime.sendMessage({
        type: 'POST_PROGRESS',
        current: i,
        total: groups.length,
        status: 'stopped'
      }).catch(() => {});
      break;
    }

    const groupId = String(groups[i]).trim();
    if (!groupId) continue;

    const groupInfo = groupDocIds[groupId];
    const groupSpecificDocId = groupInfo ? groupInfo.docId : null;
    const groupSpecificVariables = groupInfo ? groupInfo.variables : null;
    
    const currentDocId = groupSpecificDocId || finalDocId;
    const currentVariables = groupSpecificDocId ? groupSpecificVariables : finalVariables;

    if (onProgress) onProgress({ current: i + 1, total: groups.length, groupId, status: 'posting' });
    chrome.runtime.sendMessage({
      type: 'POST_PROGRESS',
      current: i + 1,
      total: groups.length,
      groupId,
      status: 'posting'
    }).catch(() => {});

    try {
      const execResults = await chrome.scripting.executeScript({
        target: { tabId: autoPostTab },
        world: 'MAIN',
        func: fbDirectPostInPage,
        args: [groupId, message, currentDocId, currentVariables],
      });

      const result = execResults?.[0]?.result;
      const success = result?.success || false;
      const url = result?.url || '';
      const error = result?.error || '';
      results.push({ groupId, success, url, error });

      const progressStatus = success ? 'success' : 'failed';
      if (onProgress) onProgress({ current: i + 1, total: groups.length, groupId, status: progressStatus, url, error });
      
      chrome.runtime.sendMessage({
        type: 'POST_PROGRESS',
        current: i + 1,
        total: groups.length,
        groupId,
        status: progressStatus,
        url,
        error
      }).catch(() => {});

      // Save to history
      savePostHistory({
        timestamp: Date.now(),
        groupId,
        message,
        status: progressStatus,
        url,
        error,
        actorId: myUserId || '',
        source
      });

    } catch (err) {
      results.push({ groupId, success: false, error: err.message });
      if (onProgress) onProgress({ current: i + 1, total: groups.length, groupId, status: 'failed', error: err.message });
      
      chrome.runtime.sendMessage({
        type: 'POST_PROGRESS',
        current: i + 1,
        total: groups.length,
        groupId,
        status: 'failed',
        error: err.message
      }).catch(() => {});

      // Save to history
      savePostHistory({
        timestamp: Date.now(),
        groupId,
        message,
        status: 'failed',
        url: '',
        error: err.message,
        actorId: myUserId || '',
        source
      });
    }

    if (i < groups.length - 1 && isAutoPosting) {
      await new Promise(r => setTimeout(r, delayMs + Math.random() * 2000));
    }
  }

  isAutoPosting = false;
  return {
    ok: true,
    results,
    successCount: results.filter(r => r.success).length,
    failCount: results.filter(r => !r.success).length,
  };
}

// Executes inside Facebook's MAIN world context
// OLD - DELETE từ dòng 857 đến 924

// NEW - PASTE code mới này
function fbDirectPostInPage(groupId, message, capturedDocId, capturedVariables) {
  return new Promise(async (resolve) => {
    try {
      // ===== 1. Get fb_dtsg =====
      let fbDtsg = document.querySelector('input[name="fb_dtsg"]')?.value;

      if (!fbDtsg) {
        const m = document.documentElement.innerHTML.match(/"token":"(NAf[^"]+)"/);
        if (m) fbDtsg = m[1];
      }
      if (!fbDtsg) {
        const m2 = document.documentElement.innerHTML.match(/DTSGInitData[^{]*{[^}]*"token":"([^"]+)"/);
        if (m2) fbDtsg = m2[1];
      }
      if (!fbDtsg) {
        const scripts = [...document.querySelectorAll('script')];
        for (const s of scripts) {
          const m3 = s.textContent?.match(/"token":"(NAf[^"]+)"/);
          if (m3) { fbDtsg = m3[1]; break; }
        }
      }

      if (!fbDtsg) {
        return resolve({ success: false, error: "Không lấy được fb_dtsg. Hãy đảm bảo bạn đang đăng nhập Facebook trên tab này." });
      }

      // ===== 2. Get User ID =====
      let userId = null;
      const cookieMatch = document.cookie.match(/c_user=(\d+)/);
      if (cookieMatch) userId = cookieMatch[1];

      if (!userId) {
        const m4 = document.documentElement.innerHTML.match(/"USER_ID":"(\d+)"/);
        if (m4) userId = m4[1];
      }
      if (!userId) {
        const m5 = document.documentElement.innerHTML.match(/"actorID":"(\d+)"/);
        if (m5) userId = m5[1];
      }

      if (!userId) {
        return resolve({ success: false, error: "Không lấy được User ID. Hãy tải lại trang Facebook." });
      }

      // ===== 3. Get Revision, DPR & Scale dynamically =====
      let rev = window.SiteData?.client_revision || "1040742667";
      if (rev === "1040742667") {
        const revMatch = document.documentElement.innerHTML.match(/"client_revision":(\d+)/);
        if (revMatch) rev = revMatch[1];
      }

      let dpr = window.SiteData?.dpr || window.devicePixelRatio || 2;
      dpr = Number(dpr);

      let scale = dpr;
      if (![1, 1.5, 2, 3, 4].includes(scale)) {
        scale = 2;
      }

      // ===== 4. Resolve docId and variables object =====
      let docId = capturedDocId || "25996223396680352";
      let variables = {};

      const generateUUID = () => {
        if (typeof crypto !== "undefined" && crypto.randomUUID) {
          return crypto.randomUUID();
        }
        return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
          var r = Math.random() * 16 | 0, v = c == 'x' ? r : (r & 0x3 | 0x8);
          return v.toString(16);
        });
      };

      if (capturedVariables) {
        variables = JSON.parse(JSON.stringify(capturedVariables));

        function updateVariablesObject(obj) {
          if (typeof obj !== "object" || obj === null) return;
          for (let key in obj) {
            if (key === "message") {
              if (typeof obj[key] === "string") {
                obj[key] = message;
              } else if (typeof obj[key] === "object" && obj[key] !== null) {
                obj[key].text = message;
                if (Array.isArray(obj[key].ranges)) {
                  obj[key].ranges = [];
                }
                updateVariablesObject(obj[key]);
              }
            } else if (key === "text" && typeof obj[key] === "string") {
              obj[key] = message;
            } else if (key === "blocks" && Array.isArray(obj[key])) {
              const paragraphs = message.split("\n");
              obj[key] = paragraphs;
              if (obj.block_depths && Array.isArray(obj.block_depths)) {
                obj.block_depths = paragraphs.map(() => 0);
              }
              if (obj.block_types && Array.isArray(obj.block_types)) {
                obj.block_types = paragraphs.map(() => 0);
              }
              if (obj.inline_styles && Array.isArray(obj.inline_styles)) {
                obj.inline_styles = paragraphs.map(() => "[]");
              }
              if (obj.block_data && Array.isArray(obj.block_data)) {
                obj.block_data = paragraphs.map(() => "{}");
              }
            } else if (key === "story_bucket_owner_id" || key === "for" || key === "groupID" || key === "group_id" || key === "containerProfileID") {
              obj[key] = groupId;
            } else if (key === "actor_id" || key === "actorID") {
              obj[key] = userId;
            } else if (key === "client_mutation_id") {
              obj[key] = String(Math.floor(Math.random() * 99999));
            } else if (key === "idempotence_token") {
              obj[key] = generateUUID();
            } else {
              updateVariablesObject(obj[key]);
            }
          }
        }
        updateVariablesObject(variables);

        // Đảm bảo các trường bắt buộc luôn có mặt và đúng ID của group đích
        if (variables.input) {
          variables.input.story_bucket_owner_id = groupId;
          variables.input.for = groupId;
          variables.input.actor_id = userId;
          if (variables.input.attachments) {
            variables.input.attachments = [];
          }
          if (variables.input.text_format_metadata) {
            variables.input.text_format_metadata = null;
          }
        }
        variables.groupID = groupId;
      } else {
        variables = {
          input: {
            composer_entry_point: "inline_composer",
            composer_source_surface: "group",
            idempotence_token: generateUUID(),
            source: "WWW",
            message: { ranges: [], text: message },
            with_tags_ids: [],
            inline_activities: [],
            explicit_place_id: "0",
            text_format_metadata: null,
            story_bucket_owner_id: groupId,
            for: groupId,
            actor_id: userId,
            client_mutation_id: String(Math.floor(Math.random() * 99999)),
          },
          groupID: groupId,
          feedLocation: "GROUP",
          focusCommentID: null,
          UFIRendererLocation: "PERMALINK_LANDING",
          useDefaultActor: false,
          scale: scale,
          isComet: true
        };
      }

      // ===== 5. Request body =====
      const lsd = fbDtsg.substring(3, 11);
      const jazoest = "2" + fbDtsg.split("").reduce((a, c) => a + c.charCodeAt(0), 0);

      const body = new URLSearchParams({
        av: userId,
        __aaid: "0",
        __user: userId,
        __a: "1",
        __req: String(Math.floor(Math.random() * 99)),
        __ccg: "EXCELLENT",
        __rev: String(rev),
        dpr: String(dpr),
        fb_dtsg: fbDtsg,
        jazoest: jazoest,
        lsd: lsd,
        doc_id: docId,
        variables: JSON.stringify(variables),
        server_timestamps: "true",
      });

      // ===== 6. Call API =====
      console.log("[FB Auto Post] Sending post to group:", groupId);
      console.log("[FB Auto Post] Using docId:", docId);
      console.log("[FB Auto Post] Variables being sent:", JSON.stringify(variables, null, 2));

      const response = await fetch("https://www.facebook.com/api/graphql/", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-FB-Friendly-Name": "ComposerStoryCreateMutation",
          "X-FB-LSD": lsd,
        },
        body: body.toString(),
        credentials: "include",
      });

      if (!response.ok) {
        console.error("[FB Auto Post] HTTP error status:", response.status);
        return resolve({ success: false, error: `HTTP status: ${response.status}` });
      }

      const text = await response.text();
      let json = null;
      let graphqlErrors = null;

      // Xử lý NDJSON và tìm dữ liệu thành công/lỗi
      const lines = text.split("\n");
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const cleanLine = trimmed.replace(/^for\s*\(\s*;\s*;\s*\)\s*;\s*/, "");
          const parsed = JSON.parse(cleanLine);
          if (parsed?.data) {
            const keys = Object.keys(parsed.data);
            if (keys.length > 0) {
              const rootData = parsed.data[keys[0]];
              if (rootData?.story || rootData?.post_id || rootData?.id) {
                json = parsed;
                break;
              }
            }
          }
          if (parsed?.errors?.length) {
            graphqlErrors = parsed.errors;
          }
        } catch (err) { }
      }

      if (json) {
        const keys = Object.keys(json.data);
        const firstKey = keys[0];
        const storyCreate = json.data[firstKey];
        return resolve({
          success: true,
          storyId: storyCreate.story?.id || storyCreate.id || storyCreate.story_id,
          url: storyCreate.story?.url || `https://www.facebook.com/groups/${groupId}/permalink/${storyCreate.post_id || storyCreate.id || ""}`,
          groupId,
        });
      }

      if (graphqlErrors?.length) {
        const errMsg = graphqlErrors[0]?.message || "API GraphQL error";
        const errType = graphqlErrors[0]?.description || graphqlErrors[0]?.severity || "";
        console.error("[FB Auto Post] GraphQL Error:", graphqlErrors);
        return resolve({ success: false, error: `${errMsg} (${errType})` });
      }

      return resolve({
        success: false,
        error: `Không tạo được bài viết. Phản hồi API: ${text.substring(0, 300)}`
      });

    } catch (err) {
      resolve({ success: false, error: err.message });
    }
  });
}


// ============================================================
//  SEND REPLY — DOM Injection Execution
// ============================================================
async function sendReply(threadId, text) {
  if (!threadId || threadId === 'Unknown') throw new Error('Invalid thread ID');
  let tabs = await chrome.tabs.query({ url: ['*://*.facebook.com/*', '*://*.messenger.com/*'] });
  let targetTab = tabs.length > 0 ? (tabs.find(t => t.url.includes('messenger.com')) || tabs.find(t => t.url.includes('messages')) || tabs[0]) : null;

  if (!targetTab) {
    targetTab = await chrome.tabs.create({ url: `https://www.messenger.com/t/${threadId}/`, active: true });
    await new Promise((res) => { let count = 0; const c = () => { chrome.tabs.get(targetTab.id, (t) => { if (t.status === 'complete' || count > 30) res(); else { count++; setTimeout(c, 500); } }); }; setTimeout(c, 500); });
    await new Promise(r => setTimeout(r, 2500));
  }

  const currentUrl = targetTab.url;
  if (!currentUrl.includes(`/t/${threadId}`) && !currentUrl.includes(`/${threadId}`)) {
    const correctUrl = currentUrl.includes('messenger.com') ? `https://www.messenger.com/t/${threadId}/` : `https://www.facebook.com/messages/t/${threadId}/`;
    await chrome.tabs.update(targetTab.id, { url: correctUrl });
    await new Promise((res) => { let count = 0; const c = () => { chrome.tabs.get(targetTab.id, (t) => { if (t.status === 'complete' || count > 30) res(); else { count++; setTimeout(c, 500); } }); }; setTimeout(c, 500); });
    await new Promise(r => setTimeout(r, 2000));
  }

  try {
    const result = await chrome.scripting.executeScript({ target: { tabId: targetTab.id }, func: injectReply, args: [text, threadId] });
    if (result?.[0]?.result === true) return true;
  } catch (e) { }

  try {
    const response = await chrome.tabs.sendMessage(targetTab.id, { action: 'SEND_REPLY', text, threadId });
    return response?.ok === true;
  } catch (e) { return false; }
}

async function injectReply(text, threadId) {
  try {
    const selectors = ['div[role="textbox"][contenteditable="true"]', 'div[aria-label][contenteditable="true"]', 'div[data-lexical-editor="true"]', 'div[contenteditable="true"]'];
    let box = null;
    for (let i = 0; i < 25; i++) {
      for (const sel of selectors) { box = document.querySelector(sel); if (box) break; }
      if (box) break; await new Promise(r => setTimeout(r, 200));
    }
    if (!box) return false;
    box.focus();
    const range = document.createRange(); range.selectNodeContents(box);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    document.execCommand('delete', false, null);
    document.execCommand('insertText', false, text);
    await new Promise(r => setTimeout(r, 150));
    ['keydown', 'keypress', 'keyup'].forEach(ev => { box.dispatchEvent(new KeyboardEvent(ev, { bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13, which: 13 })); });
    return true;
  } catch (e) { return false; }
}

// ============================================================
//  TAB LIFETIME & ATTACHMENT MANAGEMENT
// ============================================================

function attachDebugger(tabId) {
  if (attachedTabs.has(tabId)) {
    return;
  }
  chrome.debugger.attach({ tabId }, '1.3', () => {
    if (chrome.runtime.lastError) {
      attachedTabs.delete(tabId);
      return;
    }
    console.log(`[Debugger] Attached to tab ${tabId}.`);
    attachedTabs.add(tabId);
    chrome.debugger.sendCommand({ tabId }, 'Network.enable', { maxPostDataSize: 65536 });
  });
}

function ensureAttached(tabs) {
  tabs.forEach(tab => { if (isFBTab(tab.url)) attachDebugger(tab.id); });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.tabs.query({}, ensureAttached);
  ensureScanningTabs(); // Ensure target tabs exist on install
});

chrome.runtime.onStartup.addListener(() => {
  chrome.tabs.query({}, ensureAttached);
  ensureScanningTabs(); // Ensure target tabs exist on startup
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== 'complete' || !isFBTab(tab.url)) return;
  if (attachedTabs.has(tabId)) { chrome.debugger.detach({ tabId }, () => { attachedTabs.delete(tabId); attachDebugger(tabId); }); }
  else { attachDebugger(tabId); }
});

chrome.tabs.onRemoved.addListener(tabId => { attachedTabs.delete(tabId); chrome.debugger.detach({ tabId }, () => chrome.runtime.lastError); });
chrome.debugger.onDetach.addListener(src => attachedTabs.delete(src.tabId));

// ============================================================
//  KEEP-ALIVE & AUTO-HEAL LOOP (24s Interval Alarm)
// ============================================================
chrome.alarms.create('keepAlive', { periodInMinutes: 0.4 });

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name !== 'keepAlive') return;
  chrome.storage.local.get('_ping', () => chrome.storage.local.set({ _ping: Date.now() }));

  connectToCentralBroker();
  startPingPongLoop();
  connectToProfileServer();
  ensureScanningTabs(); // Ensure scraping tabs exist (self-healing)

  chrome.tabs.query({}, tabs => {
    tabs.forEach(tab => {
      if (isFBTab(tab.url) && !attachedTabs.has(tab.id)) attachDebugger(tab.id);
    });
  });
});

// ============================================================
//  PROFILE SERVER & GRAPH API CORES
// ============================================================

let profileSocket = null;
let tokenResolveQueue = [];

function connectToProfileServer() {
  if (profileSocket && (profileSocket.readyState === WebSocket.CONNECTING || profileSocket.readyState === WebSocket.OPEN)) {
    return;
  }

  console.log(`[ProfileScanner] Kết nối tới ws://${profileSocketAddress}...`);
  profileSocket = new WebSocket(`ws://${profileSocketAddress}`);

  profileSocket.onopen = () => {
    console.log(`[ProfileScanner] Đã kết nối ws://${profileSocketAddress}.`);
    if (!fbToken) {
      requestTokenFromServer("missing");
    }
  };

  profileSocket.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);

      if (msg.action === 'set_token' || msg.type === 'token' || msg.action === 'token') {
        const token = msg.token || msg.access_token;
        if (token) {
          fbToken = token;
          chrome.storage.local.set({ fb_token: token });

          while (tokenResolveQueue.length > 0) {
            const resolve = tokenResolveQueue.shift();
            resolve(token);
          }
        }
      }

      if (msg.action === 'scan_user' || msg.action === 'scan_users') {
        const userIds = msg.userIds || (msg.userId ? [msg.userId] : []);
        userIds.forEach(userId => {
          executeScan(userId);
        });
      }

      // ============================================================
      //  POST_COMMAND HANDLER — Nhận lệnh từ server Hub (Port 8765)
      // ============================================================
      if (msg.type === 'POST_COMMAND') {
        const checkId = myUserId || '';
        if (!checkId || msg.actorId !== checkId) {
          console.log(`[POST_COMMAND] Bỏ qua — lệnh cho ${msg.actorId}, tôi là ${checkId}`);
          return;
        }

        const groups = msg.listIDGroup || [];

        console.log('[POST_COMMAND] Debug - msg:', msg);
        console.log('[POST_COMMAND] Debug - groups:', groups, 'length:', groups.length);
        console.log('[POST_COMMAND] Debug - checkId:', checkId, 'actorId:', msg.actorId);

        const content = msg.content || '';
        const docId = msg.docId || null;
        const delayMs = msg.delayMs || 2000;
        const variables = msg.variables || null;

        console.log(`[POST_COMMAND] Nhận lệnh post vào ${groups.length} nhóm. DelayMs=${delayMs}`);

        // Thông báo bắt đầu về server
        if (profileSocket && profileSocket.readyState === WebSocket.OPEN) {
          profileSocket.send(JSON.stringify({
            type: 'postStarted',
            actorId: checkId,
            total: groups.length
          }));
        }

        // Gọi engine handleDirectPost với callback tiến độ
        handleDirectPost(groups, content, docId, delayMs, (progress) => {
          if (profileSocket && profileSocket.readyState === WebSocket.OPEN) {
            profileSocket.send(JSON.stringify({
              type: progress.status === 'success' ? 'postSuccess'
                : progress.status === 'failed' ? 'postFail'
                  : progress.status === 'stopped' ? 'postStopped'
                    : 'postProgress',
              actorId: checkId,
              current: progress.current,
              total: progress.total,
              groupId: progress.groupId,
              url: progress.url,
              error: progress.error
            }));
          }
        }, variables, 'server').then(result => {
          console.log('[POST_COMMAND] Hoàn thành:', result);
          if (profileSocket && profileSocket.readyState === WebSocket.OPEN) {
            profileSocket.send(JSON.stringify({
              type: 'postDone',
              actorId: checkId,
              successCount: result.successCount,
              failCount: result.failCount,
              results: result.results
            }));
          }
        }).catch(err => {
          console.error('[POST_COMMAND] Lỗi engine:', err);
          if (profileSocket && profileSocket.readyState === WebSocket.OPEN) {
            profileSocket.send(JSON.stringify({
              type: 'postError',
              actorId: checkId,
              error: err.message
            }));
          }
        });
      }

      // Dừng post từ xa
      if (msg.type === 'STOP_POST_COMMAND') {
        const checkId = myUserId || '';
        if (!msg.actorId || msg.actorId === checkId) {
          isAutoPosting = false;
          console.log('[POST_COMMAND] Nhận lệnh STOP từ server.');
        }
      }

    } catch (e) { }
  };

  profileSocket.onclose = () => {
    setTimeout(connectToProfileServer, 5000);
  };

  profileSocket.onerror = (err) => { };
}

function requestTokenFromServer(reason) {
  if (profileSocket && profileSocket.readyState === WebSocket.OPEN) {
    const workerName = `message_${myUserVirtualName || 'Khach'}`;
    profileSocket.send(JSON.stringify({
      action: 'request_token',
      reason: reason,
      name: workerName,
      area: 'message',
      Area: 'message'
    }));
  }
}

function sendScanResultToWebsocket(resultObj) {
  if (profileSocket && profileSocket.readyState === WebSocket.OPEN) {
    profileSocket.send(JSON.stringify(resultObj));
  }
}

function waitForToken() {
  return new Promise((resolve) => {
    tokenResolveQueue.push(resolve);
  });
}

async function executeScan(userId, attempt = 1) {
  if (attempt > 3) {
    sendScanResultToWebsocket({
      action: "scan_result",
      status: "error",
      userId: userId,
      error: "Failed to obtain token."
    });
    return;
  }

  let token = fbToken;
  if (!token) {
    requestTokenFromServer("missing");
    token = await waitForToken();
  }

  try {
    const profile = await fetchUserProfile(userId, token);

    sendScanResultToWebsocket({
      action: "scan_result",
      status: "success",
      data: {
        id: profile.id,
        name: profile.name,
        picture: profile.avatar,
        gender: profile.gender,
        birthday: profile.birthday,
        hometown: profile.hometown,
        location: profile.location,
        email: profile.email
      }
    });

    const profileText = `ID: ${profile.id}
Tên: ${profile.name}
Ảnh: ${profile.avatar}
Giới tính: ${profile.gender}
Ngày sinh: ${profile.birthday}
Quê quán: ${profile.hometown}
Nơi ở: ${profile.location}
Email: ${profile.email}`;

    chrome.runtime.sendMessage({ action: 'DISPLAY_PROFILE_TEXT', text: profileText }).catch(() => { });

    chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
      if (tabs && tabs[0] && isFBTab(tabs[0].url)) {
        chrome.tabs.sendMessage(tabs[0].id, { action: 'INSERT_TEXT_TO_CHAT', text: profileText }).catch(() => { });
      } else {
        const fbTabs = await chrome.tabs.query({ url: ['*://*.facebook.com/*', '*://*.messenger.com/*'] });
        if (fbTabs && fbTabs.length > 0) {
          const target = fbTabs.find(t => t.url.includes('messenger.com')) || fbTabs[0];
          chrome.tabs.sendMessage(target.id, { action: 'INSERT_TEXT_TO_CHAT', text: profileText }).catch(() => { });
        }
      }
    });

  } catch (err) {
    const isAuthError = err.message.includes("190") || err.message.toLowerCase().includes("token") || err.message.toLowerCase().includes("auth") || err.message.toLowerCase().includes("graph api error");
    if (isAuthError) {
      fbToken = null;
      chrome.storage.local.remove('fb_token');
      requestTokenFromServer("expired");
      await new Promise(r => setTimeout(r, 1000));
      return executeScan(userId, attempt + 1);
    } else {
      sendScanResultToWebsocket({
        action: "scan_result",
        status: "error",
        userId: userId,
        error: err.message
      });
    }
  }
}

async function fetchUserProfile(userId, token) {
  const fields = 'id,name,picture.type(large),gender,birthday,hometown,location,email';
  const url = `https://graph.facebook.com/v20.0/${userId}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(token)}`;

  let responseData = null;
  let responseStatus = null;
  let responseHeaders = {};

  try {
    const resp = await fetch(url);
    responseStatus = resp.status;

    for (const [key, value] of resp.headers.entries()) {
      responseHeaders[key] = value;
    }

    const text = await resp.text();
    try {
      responseData = JSON.parse(text);
    } catch (e) {
      responseData = text;
    }

    logTraffic({
      source: "FB Graph API",
      url: url,
      method: "GET",
      requestHeaders: {
        "Accept": "application/json",
        "Content-Type": "application/json"
      },
      payload: null,
      status: responseStatus,
      responseHeaders: responseHeaders,
      responseBody: text
    });

    if (responseData.error) {
      throw new Error(`Graph API error ${responseData.error.code}: ${responseData.error.message}`);
    }

    return {
      avatar: responseData.picture?.data?.url || `https://graph.facebook.com/${userId}/picture?type=large`,
      id: responseData.id,
      name: responseData.name || 'N/A',
      gender: responseData.gender || 'N/A',
      birthday: responseData.birthday || 'N/A',
      hometown: responseData.hometown?.name || 'N/A',
      location: responseData.location?.name || 'N/A',
      email: responseData.email || 'N/A'
    };
  } catch (err) {
    if (!responseStatus) {
      logTraffic({
        source: "FB Graph API",
        url: url,
        method: "GET",
        requestHeaders: {},
        payload: null,
        status: "FAILED",
        responseHeaders: {},
        responseBody: err.message
      });
    }
    throw err;
  }
}

function logTraffic(trafficObj) {
  const now = new Date();
  const logObj = {
    ts: Date.now(),
    time: now.toLocaleTimeString('vi-VN', { hour12: false }),
    threadId: 'Graph API',
    actorId: 'Graph API',
    direction: 'OUTBOUND',
    senderName: trafficObj.source,
    customerAvatar: '',
    folderType: 'Graph API',
    sourceLabel: trafficObj.source,
    topic: 'Graph API Fetch',
    content: `Status: ${trafficObj.status} - URL: ${trafficObj.url}`,
    url: trafficObj.url,
    rawPayload: JSON.stringify(trafficObj, null, 2)
  };
  pushMessage(logObj);
}
// ============================================================
//  AUTO-TRACKING CONTROLLER (Moved from Sidebar for 100% automation)
// ============================================================

// State for scraped items (NOTIF, REQUESTS, FILTERED) is persisted in chrome.storage.local
// to survive Manifest V3 service worker restarts.


let trackerWs = null;
let trackerWsPingInterval = null;
let trackerWsReconnectTimeout = null;
let trackerCurrentIp = '127.0.0.1';
let trackerCurrentPort = '8765';

function connectTrackerWebSocket() {
  if (trackerWs && (trackerWs.readyState === WebSocket.CONNECTING || trackerWs.readyState === WebSocket.OPEN)) {
    return;
  }

  const url = `ws://${trackerCurrentIp}:${trackerCurrentPort}/ws`;
  console.log(`[Tracker WS] Connecting to ${url}...`);
  trackerWs = new WebSocket(url);

  trackerWs.onopen = () => {
    console.log(`[Tracker WS] Connected to ${url}`);
    if (trackerWsPingInterval) clearInterval(trackerWsPingInterval);
    trackerWsPingInterval = setInterval(() => {
      if (trackerWs.readyState === WebSocket.OPEN) {
        trackerWs.send(JSON.stringify({ type: "ping" }));
      }
    }, 10000);
  };

  trackerWs.onmessage = (event) => {
    console.log("[Tracker WS Received]", event.data);
    try {
      const data = JSON.parse(event.data);

      if (data.type === 'ack' && data.id) {
        console.log("[Tracker WS Ack]", data.id);
        handleTrackerAck(data.id);
      }

      // ─── Server-controlled Auto Post ───────────────────────────
      if (data.type === 'POST_COMMAND') {
        const { actorId, content, listIDGroup, docId, delayMs, variables } = data;
        const myId = myUserId || '';

        if (!myId || actorId !== myId) {
          console.log(`[AutoPost] Bỏ qua lệnh post – actorId=${actorId} không khớp myUserId=${myId}`);
          return;
        }

        if (!Array.isArray(listIDGroup) || listIDGroup.length === 0) {
          if (trackerWs && trackerWs.readyState === WebSocket.OPEN) {
            trackerWs.send(JSON.stringify({ type: 'postFail', actorId: myId, error: 'listIDGroup trống hoặc không hợp lệ' }));
          }
          return;
        }

        console.log(`[AutoPost] Nhận lệnh post từ server cho actorId=${myId}, ${listIDGroup.length} nhóm`);

        // Notify server: starting
        if (trackerWs && trackerWs.readyState === WebSocket.OPEN) {
          trackerWs.send(JSON.stringify({ type: 'postStarted', actorId: myId, totalGroups: listIDGroup.length }));
        }

        handleDirectPost(
          listIDGroup,
          content || '',
          docId || null,
          delayMs || 2000,
          (progress) => {
            // Real-time progress per group
            if (trackerWs && trackerWs.readyState === WebSocket.OPEN) {
              trackerWs.send(JSON.stringify({
                type: progress.status === 'success' ? 'postSuccess' : (progress.status === 'failed' ? 'postFail' : 'postProgress'),
                actorId: myId,
                groupId: progress.groupId || '',
                current: progress.current,
                total: progress.total,
                url: progress.url || '',
                error: progress.error || '',
                status: progress.status
              }));
            }
          },
          variables || null,
          'server'
        ).then(result => {
          console.log('[AutoPost] Hoàn tất:', result);
          if (trackerWs && trackerWs.readyState === WebSocket.OPEN) {
            trackerWs.send(JSON.stringify({
              type: 'postDone',
              actorId: myId,
              totalSuccess: result.successCount,
              totalFail: result.failCount,
              results: result.results
            }));
          }
        }).catch(err => {
          console.error('[AutoPost] Lỗi:', err);
          if (trackerWs && trackerWs.readyState === WebSocket.OPEN) {
            trackerWs.send(JSON.stringify({ type: 'postFail', actorId: myId, error: err.message }));
          }
        });
      }

    } catch (e) { }
  };

  trackerWs.onclose = () => {
    console.log(`[Tracker WS] Disconnected. Retrying in 5s...`);
    if (trackerWsPingInterval) clearInterval(trackerWsPingInterval);
    if (trackerWsReconnectTimeout) clearTimeout(trackerWsReconnectTimeout);
    trackerWsReconnectTimeout = setTimeout(connectTrackerWebSocket, 5000);
  };

  trackerWs.onerror = (error) => {
    console.log(`[Tracker WS] Error.`);
  };
}

function handleTrackerAck(notifId) {
  ['checkDomItemsMap_NOTIF', 'checkDomItemsMap_REQUESTS', 'checkDomItemsMap_FILTERED'].forEach(storageKey => {
    chrome.storage.local.get(storageKey, (res) => {
      if (res[storageKey]) {
        let updated = false;
        const mapEntries = res[storageKey];
        for (let i = 0; i < mapEntries.length; i++) {
          if (mapEntries[i][0] === notifId) {
            if (mapEntries[i][1] && mapEntries[i][1].status !== 'sent') {
              mapEntries[i][1].status = 'sent';
              updated = true;
            }
            break;
          }
        }
        if (updated) {
          chrome.storage.local.set({ [storageKey]: mapEntries });
        }
      }
    });
  });
}

function updateStorageItemObj(storageKey, itemId, mergedItemObj) {
  chrome.storage.local.get(storageKey, (res) => {
    if (res[storageKey]) {
      let updated = false;
      const mapEntries = res[storageKey];
      for (let i = 0; i < mapEntries.length; i++) {
        if (mapEntries[i][0] === itemId) {
          if (mapEntries[i][1]) {
            mapEntries[i][1].itemObj = { ...mapEntries[i][1].itemObj, ...mergedItemObj };
            updated = true;
          }
          break;
        }
      }
      if (updated) {
        chrome.storage.local.set({ [storageKey]: mapEntries });
      }
    }
  });
}

function updateStorageItemStatus(storageKey, itemId, newStatus) {
  chrome.storage.local.get(storageKey, (res) => {
    if (res[storageKey]) {
      let updated = false;
      const mapEntries = res[storageKey];
      for (let i = 0; i < mapEntries.length; i++) {
        if (mapEntries[i][0] === itemId) {
          if (mapEntries[i][1] && mapEntries[i][1].status !== newStatus) {
            mapEntries[i][1].status = newStatus;
            updated = true;
          }
          break;
        }
      }
      if (updated) {
        chrome.storage.local.set({ [storageKey]: mapEntries });
      }
    }
  });
}


function parseRelativeTime(timeStr) {
  const now = new Date();
  const formatTime = (d) => {
    const pad = n => n < 10 ? '0' + n : n;
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };

  if (!timeStr) return formatTime(now);

  const match = timeStr.toLowerCase().match(/([0-9]+)\s*(s|m|h|d|w|y|ph|g|ngày|tuần|tháng|năm|ng|thg|giây|phút|giờ)/);
  if (!match) return formatTime(now);

  const value = parseInt(match[1], 10);
  const unit = match[2];

  switch (unit) {
    case 's': case 'giây':
      now.setSeconds(now.getSeconds() - value);
      break;
    case 'm': case 'ph': case 'phút':
      now.setMinutes(now.getMinutes() - value);
      break;
    case 'h': case 'g': case 'giờ':
      now.setHours(now.getHours() - value);
      break;
    case 'd': case 'ngày': case 'ng':
      now.setDate(now.getDate() - value);
      break;
    case 'w': case 'tuần':
      now.setDate(now.getDate() - value * 7);
      break;
    case 'tháng': case 'thg':
      now.setMonth(now.getMonth() - value);
      break;
    case 'y': case 'năm':
      now.setFullYear(now.getFullYear() - value);
      break;
  }
  return formatTime(now);
}

function sendToTrackerWebSocket(source, itemObj) {
  if (!trackerWs || trackerWs.readyState !== WebSocket.OPEN) return;

  const realTimeStr = parseRelativeTime(itemObj.time);

  let payload = {};
  if (source === 'NOTIF') {
    payload = {
      type: 'notification',
      routeToActorId: myUserId || '100088921827361',
      myUserVirtualName: myUserVirtualName || 'Đang đồng bộ...',
      id: itemObj.id,
      name: itemObj.title,
      Name: itemObj.title,
      content: itemObj.message || itemObj.title,
      avatar: itemObj.avatar || '',
      account: 'test',
      folder: 'notification',
      Area: 'message',
      area: 'message',
      time: realTimeStr,
      originalTime: itemObj.time || ''
    };
  } else {
    const workerName = `message_${myUserVirtualName || 'Khach'}`;
    const avatarUrl = itemObj.avatar || (itemObj.id && !itemObj.id.includes('::') ? `https://graph.facebook.com/v19.0/${itemObj.id}/picture?type=large` : '');
    payload = {
      type: 'MessageRequest',
      routeToActorId: myUserId || '100088921827361',
      myUserVirtualName: myUserVirtualName || 'Đang đồng bộ...',
      threadId: itemObj.id,
      customerName: itemObj.title,
      customerAvatar: avatarUrl,
      customerGender: itemObj.customerGender || 'N/A',
      customerBirthday: itemObj.customerBirthday || 'N/A',
      customerHometown: itemObj.customerHometown || 'N/A',
      customerLocation: itemObj.customerLocation || 'N/A',
      customerEmail: itemObj.customerEmail || 'N/A',
      text: itemObj.message || '(Không có nội dung)',
      rawPayload: '',
      name: workerName,
      Area: 'message',
      area: 'message',
      time: realTimeStr
    };
  }

  trackerWs.send(JSON.stringify(payload));
  console.log("[Tracker WS Sent]", payload);

  const itemId = itemObj.id || itemObj.title;
  if (itemId) {
    const storageKey = 'checkDomItemsMap_' + source;
    updateStorageItemStatus(storageKey, itemId, 'sent');
  }
}

// Load WS config and connect
chrome.storage.local.get(['ws_ip', 'ws_port'], (res) => {
  if (res.ws_ip) trackerCurrentIp = res.ws_ip === 'localhost' ? '127.0.0.1' : res.ws_ip;
  if (res.ws_port) trackerCurrentPort = res.ws_port;
  connectTrackerWebSocket();
});

// Setup triggers to poll tabs periodically
let fullScanCounter = 0;
function autoTriggerTabScrapes() {
  fullScanCounter++;
  const isFullScan = (fullScanCounter % 12 === 0); // Every 1 minute if polling every 5s

  const targets = [
    { pattern: '*://*.facebook.com/notifications*' },
    { pattern: '*://*.messenger.com/requests*' },
    { pattern: '*://*.messenger.com/message_requests*' }
  ];
  const messagedTabIds = new Set();
  targets.forEach(target => {
    chrome.tabs.query({ url: target.pattern }, (tabs) => {
      tabs.forEach(tab => {
        if (messagedTabIds.has(tab.id)) return;
        messagedTabIds.add(tab.id);
        chrome.tabs.sendMessage(tab.id, { type: "TRIGGER_SCRAPE", fullScan: isFullScan }).catch(() => { });
      });
    });
  });
}
setInterval(autoTriggerTabScrapes, 5000);

// Retry pending notifications every 30 seconds
setInterval(() => {
  ['NOTIF', 'REQUESTS', 'FILTERED'].forEach(source => {
    const storageKeyMap = 'checkDomItemsMap_' + source;
    chrome.storage.local.get(storageKeyMap, (res) => {
      if (res[storageKeyMap]) {
        const entries = res[storageKeyMap];
        entries.forEach(([key, val]) => {
          if (val && val.status === 'pending') {
            sendToTrackerWebSocket(source, val.itemObj || val);
          }
        });
      }
    });
  });
}, 30000);

// Listen to DATA_SCRAPED
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'DATA_SCRAPED') {
    const mapKeys = { NOTIF: true, REQUESTS: true, FILTERED: true };
    if (!mapKeys[msg.source]) return false;

    const storageKeyMap = 'checkDomItemsMap_' + msg.source;
    const storageKeyInitial = 'checkDomIsInitialLoad_' + msg.source;

    chrome.storage.local.get([storageKeyMap, storageKeyInitial], (res) => {
      const storedMapEntries = res[storageKeyMap];
      const currentMap = storedMapEntries ? new Map(storedMapEntries) : new Map();

      let isInitial = res[storageKeyInitial];
      if (isInitial === undefined) {
        isInitial = true;
      }

      const newMap = new Map();
      const itemsToProcess = [];

      msg.data.forEach(item => {
        const itemId = typeof item === 'string' ? item : (item.id || item.title);

        let existingNode = currentMap.get(itemId);
        // Normalize existingNode to { itemObj, status, timestamp }
        if (existingNode && !existingNode.itemObj) {
          existingNode = { itemObj: existingNode, status: 'sent', timestamp: Date.now() }; // Treat old format as sent to not flood
        }

        const isNew = !existingNode;
        const mergedItemObj = typeof item === 'string' ? item : { ...(existingNode ? existingNode.itemObj : {}), ...item };

        let status = existingNode ? existingNode.status : 'pending';
        // Only re-pending for message requests (REQUESTS / FILTERED) if the message content actually changed, avoiding duplicate notifications
        if (msg.source !== 'NOTIF' && existingNode && typeof item !== 'string') {
          const cleanCur = (item.message || '').replace(/\s+/g, ' ').trim();
          const cleanExist = (existingNode.itemObj.message || '').replace(/\s+/g, ' ').trim();
          if (cleanCur !== cleanExist) {
            status = 'pending';
          }
        }

        const nodeToSave = {
          itemObj: mergedItemObj,
          status: status,
          timestamp: existingNode ? existingNode.timestamp : Date.now()
        };

        newMap.set(itemId, nodeToSave);

        if (status === 'pending') {
          itemsToProcess.push({ itemId, mergedItemObj });
        }
      });

      // Merge remaining unseen older items to keep history, limit size to 2000 to save memory/storage
      currentMap.forEach((val, key) => {
        if (!newMap.has(key) && newMap.size < 2000) {
          // ensure normalized
          if (val && !val.itemObj) {
            val = { itemObj: val, status: 'sent', timestamp: Date.now() };
          }
          newMap.set(key, val);
        }
      });

      const nextIsInitial = false;
      const updates = {
        [storageKeyMap]: Array.from(newMap.entries()),
        [storageKeyInitial]: nextIsInitial
      };

      chrome.storage.local.set(updates, () => {
        if (isInitial) {
          console.log(`[Auto-Track] Initial load completed for ${msg.source}`);
        }

        // Process sending over WebSocket AFTER state has been safely saved to local storage
        itemsToProcess.forEach(({ itemId, mergedItemObj }) => {
          if (msg.source !== 'NOTIF' && itemId && !itemId.includes('::')) {
            if (fbToken) {
              fetchUserProfile(itemId, fbToken).then(p => {
                if (p) {
                  mergedItemObj.customerGender = p.gender || 'N/A';
                  mergedItemObj.customerBirthday = p.birthday || 'N/A';
                  mergedItemObj.customerHometown = p.hometown || 'N/A';
                  mergedItemObj.customerLocation = p.location || 'N/A';
                  mergedItemObj.customerEmail = p.email || 'N/A';
                  if (p.name && p.name !== 'N/A') mergedItemObj.title = p.name;
                  if (p.avatar) mergedItemObj.avatar = p.avatar;

                  // Update storage with profile info
                  updateStorageItemObj(storageKeyMap, itemId, mergedItemObj);
                }
                sendToTrackerWebSocket(msg.source, mergedItemObj);
              }).catch(() => {
                sendToTrackerWebSocket(msg.source, mergedItemObj);
              });
            } else {
              sendToTrackerWebSocket(msg.source, mergedItemObj);
            }
          } else {
            sendToTrackerWebSocket(msg.source, mergedItemObj);
          }
        });
      });
    });
  }
});
