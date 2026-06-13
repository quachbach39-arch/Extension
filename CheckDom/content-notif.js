(() => {
  let isScanning = false;

  const scrapeNotifications = async (isFullScan = false) => {
    if (isScanning) return;
    isScanning = true;

    try {
      // Không scroll xuống — chỉ lấy data đang hiển thị (mới nhất ở trên cùng)
      // isFullScan được giữ lại để tương thích API nhưng không dùng nữa

      const notifications = [];
      let items = document.querySelectorAll('div[role="list"][aria-label="Notifications"] div[role="listitem"], div[role="list"][aria-label="Thông báo"] div[role="listitem"]');
      if (items.length === 0) {
        items = document.querySelectorAll('div[role="listitem"]');
      }
      
      items.forEach(item => {
        const link = item.querySelector('a[href*="notif_id"]');
        if (link) {
          const img = link.querySelector('image, img');
          let avatarUrl = img ? (img.getAttribute('xlink:href') || img.getAttribute('src')) : '';
          if (avatarUrl && !avatarUrl.startsWith('http') && !avatarUrl.startsWith('data:')) {
            const prefix = avatarUrl.startsWith('/') ? '' : '/';
            avatarUrl = window.location.origin + prefix + avatarUrl;
          }
          
          let textContent = link.innerText || link.textContent || '';
          let cleanText = textContent.replace(/\s+/g, ' ').trim();

          let isUnread = false;
          if (cleanText.startsWith('Unread')) {
              isUnread = true;
              cleanText = cleanText.replace(/^Unread\s*/, '');
          } else if (item.querySelector('[aria-label="Unread"]')) {
              isUnread = true;
          }

          // 1. Strip metadata
          const metadataRegex = /[\s.·]*\b[0-9]+\s*(reaction|comment|like|share|cảm xúc|bình luận|thích|chia sẻ|phản hồi|lượt thích)s?\b/gi;
          cleanText = cleanText.replace(metadataRegex, '').trim();

          // 2. Strip elapsed time
          let time = '';
          const timeRegex = /([\s.·]+)?([0-9]+\s*(s|m|h|d|w|y|ph|g|ngày|tuần|tháng|năm|ng|thg|giây|phút|giờ))\s*$/i;
          let timeMatch;
          while (timeMatch = cleanText.match(timeRegex)) {
              if (!time) {
                  time = timeMatch[2];
              }
              cleanText = cleanText.substring(0, timeMatch.index).trim();
          }

          // 3. Clean up trailing dots
          cleanText = cleanText.replace(/[\s.·]+$/, '').trim();

          // 4. Extract actor name
          let actorName = '';
          try {
              const spans = link.querySelectorAll('span');
              for (let span of spans) {
                  const weight = window.getComputedStyle(span).fontWeight;
                  if (weight === '600' || weight === '700' || weight === 'bold') {
                      actorName = span.textContent.trim();
                      break;
                  }
              }
          } catch (e) {
              console.error('Error getting computed style:', e);
          }

          if (!actorName) {
              actorName = cleanText.split(/[:\s]+/).slice(0, 2).join(' ');
          }

          if (cleanText.length > 5) {
              let nId = cleanText;
              const match = link.href.match(/notif_id=([^&]+)/);
              if (match) {
                  nId = match[1];
              } else if (link.href) {
                  nId = link.href;
              }

              notifications.push({
                  id: nId,
                  avatar: avatarUrl,
                  title: actorName || cleanText,
                  message: cleanText,
                  time: time,
                  isUnread: isUnread
              });
          }
        }
      });

      if (notifications.length > 0) {
        const uniqueMap = new Map();
        notifications.forEach(m => {
            if (!uniqueMap.has(m.id)) {
                uniqueMap.set(m.id, m);
            }
        });
        chrome.runtime.sendMessage({ type: "DATA_SCRAPED", source: "NOTIF", data: Array.from(uniqueMap.values()) });
      }
    } finally {
      isScanning = false;
    }
  };

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "TRIGGER_SCRAPE") {
      scrapeNotifications(message.fullScan === true);
      sendResponse({ status: "success" });
    }
  });

  // Run scraper immediately on load
  scrapeNotifications(false);
})();
