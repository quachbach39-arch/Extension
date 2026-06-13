(() => {
  // Only run on the main Messenger inbox (not requests/spam)
  const path = location.pathname;
  if (path.startsWith('/requests') || path.startsWith('/message_requests')) {
    return;
  }

  console.log('[Messenger Monitor] Initializing on:', location.href);

  const MAX_ITEMS = 5;
  let baseline = [];        // [{threadId, name, preview, isE2EE, isUnread, avatar}]
  let ownUserId = null;
  let observeTimer = null;
  let lastPath = location.pathname;
  let isInitialized = false;

  // Load own user ID from storage
  chrome.storage.local.get(['myUserId'], (res) => {
    ownUserId = res.myUserId || null;
  });

  // ── Extract real UserID from DOM on a conversation page ──────────────
  function extractUserIdFromPage() {
    const found = new Set();

    document.querySelectorAll('a[href]').forEach(a => {
      try {
        const href = a.href || '';
        const m1 = href.match(/profile\.php\?id=(\d{10,20})/);
        if (m1) found.add(m1[1]);

        const m2 = href.match(/facebook\.com\/(\d{10,20})\b/);
        if (m2) found.add(m2[1]);
      } catch (e) {}
    });

    // Also check SVG image xlink:href & img src containing graph.facebook.com
    document.querySelectorAll('img[src], image').forEach(img => {
      try {
        const src = img.getAttribute('src') || img.getAttribute('xlink:href') || '';
        const m = src.match(/graph\.facebook\.com\/(\d{10,20})\/picture/);
        if (m) found.add(m[1]);
      } catch (e) {}
    });

    return Array.from(found).filter(id =>
      id !== ownUserId &&
      /^\d{10,20}$/.test(id)
    );
  }

  function getTopConversations() {
    try {
      const results = [];
      const seen = new Set();

      const links = document.querySelectorAll('a');
      const tLinks = Array.from(links).filter(link => {
        const href = link.getAttribute('href') || '';
        return href.includes('/t/') || href.includes('/e2ee/t/');
      });

      console.log(`[Messenger Monitor] getTopConversations - Total links: ${links.length}, Chat links: ${tLinks.length}`);

      for (const link of tLinks) {
        if (results.length >= MAX_ITEMS) break;

        const href = link.getAttribute('href') || '';
        const m = href.match(/\/(?:e2ee\/)?t\/([^\/\?&#]+)/);
        if (!m) {
          console.log('[Messenger Monitor] Regex mismatch for href:', href);
          continue;
        }

        const rawId = m[1];
        if (seen.has(rawId)) continue;
        seen.add(rawId);

        const isE2EE = href.includes('/e2ee/');
        const threadId = rawId.replace(/^t_/, '');

        // Extract text content
        const text = (link.innerText || link.textContent || '').trim();
        const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
        const name = lines[0] || 'Unknown';

        // Filter out navigation rail tabs or header items (like "Chats · 1 unread" button)
        const lowerName = name.toLowerCase();
        if (lowerName.startsWith('chats') || 
            lowerName.startsWith('đoạn chat') || 
            lowerName.includes('unread') || 
            lowerName.includes('chưa đọc') || 
            lowerName === 'chats' || 
            lowerName === 'đoạn chat') {
          console.log('[Messenger Monitor] Rejecting navigation/header link:', name, href);
          continue;
        }

        const preview = lines.slice(1).join(' ').trim().substring(0, 200);

        // Avatar
        const img = link.querySelector('img[src]');
        const avatar = img ? img.src : '';

        // Unread: look for unread aria-label
        const isUnread = !!link.querySelector(
          '[aria-label*="Unread"], [aria-label*="chưa đọc"], [aria-label*="New message"]'
        );

        results.push({ threadId, isE2EE, name, preview, avatar, isUnread });
      }

      console.log('[Messenger Monitor] Scraped top conversations:', results);
      return results;
    } catch (err) {
      console.error('[Messenger Monitor] Error in getTopConversations:', err);
      return [];
    }
  }

  // ── Send message to background ────────────────────────────────────────
  function sendMsg(type, data) {
    chrome.runtime.sendMessage({ type, ...data }).catch(() => {});
  }

  // Clean relative time indicators (e.g., "· 1m", "· 10m", "· 1y") from preview strings
  function cleanPreview(str) {
    if (!str) return '';
    // Removes things like "· 10m", "· 1y", "· 3y", "· 2d" at the end of the text
    return str.replace(/\s*·\s*\d+[mywdh]\s*$/, '').trim();
  }

  // ── Check for changes and send new messages ───────────────────────────
  function checkChanges() {
    console.log(`[Messenger Monitor] Heartbeat: Checking for changes at ${new Date().toLocaleTimeString()}...`);
    const current = getTopConversations();
    if (current.length === 0) return;

    if (!isInitialized) {
      // Still waiting for initial scan
      return;
    }

    const changed = [];

    current.forEach(conv => {
      const prev = baseline.find(b => b.threadId === conv.threadId);
      
      const cleanPrevText = prev ? cleanPreview(prev.preview) : '';
      const cleanConvText = cleanPreview(conv.preview);

      // Check if it is a system message about being friends or connected that might be very old
      const lowerConvText = cleanConvText.toLowerCase();
      const isOldConnectedSystemMsg = lowerConvText.includes("you're now friends") || 
                                       lowerConvText.includes("you are now connected") ||
                                       lowerConvText.includes("bạn giờ đã là bạn bè") ||
                                       lowerConvText.includes("đã kết nối trên messenger");

      const isNew = !prev
        || (cleanPrevText !== cleanConvText)
        || (!prev.isUnread && conv.isUnread);

      // Skip forwarding if it is an old system "friends/connected" message to avoid sending old historic items
      if (isNew && !isOldConnectedSystemMsg) {
        changed.push(conv);
      }
    });

    // Update baseline first
    baseline = current;

    // Send the updated top 5 conversations list to background so it updates the sidebar UI in real-time
    const allKeys = current.map(c => `uid_${c.threadId}`);
    chrome.storage.local.get(allKeys, (stored) => {
      const enriched = current.map(c => ({
        ...c,
        userId: stored[`uid_${c.threadId}`] || null
      }));
      sendMsg('MESSENGER_INITIAL', { conversations: enriched });
    });

    if (changed.length === 0) return;

    // Load cached userIds then send
    const keys = changed.map(c => `uid_${c.threadId}`);
    chrome.storage.local.get(keys, (stored) => {
      changed.forEach(conv => {
        const userId = stored[`uid_${conv.threadId}`] || null;
        sendMsg('MESSENGER_INBOUND', {
          threadId: conv.threadId,
          userId,
          customerName: conv.name,
          customerAvatar: conv.avatar,
          preview: cleanPreview(conv.preview),
          isE2EE: conv.isE2EE,
          isUnread: conv.isUnread
        });
        console.log(`[Messenger Monitor] New message from: ${conv.name} (${conv.threadId})`);
      });
    });
  }

  // ── Handle URL changes (user navigates into a conversation) ──────────
  function onUrlChange() {
    const currentPath = location.pathname;
    if (currentPath === lastPath) return;
    lastPath = currentPath;

    const m = currentPath.match(/\/(?:e2ee\/)?t\/([^\/\?]+)/);
    if (!m) return;

    const threadId = m[1].replace(/^t_/, '');
    console.log(`[Messenger Monitor] Opened conversation: ${threadId}`);

    // Wait for DOM to populate
    setTimeout(() => {
      const userIds = extractUserIdFromPage();
      if (userIds.length === 0) return;

      const userId = userIds[0];
      const key = `uid_${threadId}`;

      chrome.storage.local.get([key], (existing) => {
        if (existing[key] === userId) return; // Already known

        chrome.storage.local.set({ [key]: userId }, () => {
          console.log(`[Messenger Monitor] Mapped ${threadId} → ${userId}`);
        });

        // Notify background
        sendMsg('MESSENGER_USER_MAPPED', { threadId, userId });
      });
    }, 2000);
  }

  // ── Initial load ──────────────────────────────────────────────────────
  function doInitialScan() {
    baseline = getTopConversations();
    isInitialized = true;

    if (baseline.length === 0) {
      console.log('[Messenger Monitor] No conversations found on initial scan, will retry...');
      setTimeout(doInitialScan, 3000);
      return;
    }

    // Enrich with cached userIds
    const keys = baseline.map(c => `uid_${c.threadId}`);
    chrome.storage.local.get(keys, (stored) => {
      const enriched = baseline.map(c => ({
        ...c,
        userId: stored[`uid_${c.threadId}`] || null
      }));

      sendMsg('MESSENGER_INITIAL', { conversations: enriched });
      console.log(`[Messenger Monitor] Baseline: ${baseline.length} conversations`);
    });
  }

  // Start after page loads
  setTimeout(doInitialScan, 2500);

  // ── MutationObserver ──────────────────────────────────────────────────
  const observer = new MutationObserver(() => {
    clearTimeout(observeTimer);
    observeTimer = setTimeout(() => {
      onUrlChange();
      checkChanges();
    }, 700);
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: false
  });

  // Polling backup every 5 seconds
  setInterval(() => {
    onUrlChange();
    checkChanges();
  }, 5000);

  // Message listener from background/sidebar
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'TRIGGER_MESSENGER_SCAN') {
      console.log('[Messenger Monitor] Manual scan triggered');
      baseline = [];
      isInitialized = false;
      doInitialScan();
    }
  });

  console.log('[Messenger Monitor] ✅ Active');
})();
