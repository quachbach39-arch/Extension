(() => {
    console.log(`[Content Script] Initialized Ping-Pong mode (Requests <-> Spam)`);

    let currentMode = 'requests'; // Starts with 'requests', then toggles

    const simulateClick = (element, sourceLabel) => {
        if (!element) return;
        try {
            const rect = element.getBoundingClientRect();
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;
            
            const target = document.elementFromPoint(x, y) || element;
            
            ['mousedown', 'mouseup', 'click'].forEach(type => {
                target.dispatchEvent(
                    new MouseEvent(type, {
                        bubbles: true,
                        clientX: x,
                        clientY: y,
                        view: window,
                        cancelable: true,
                        buttons: 1
                    })
                );
            });
            console.log(`[${sourceLabel}] Dispatched coordinate-based click sequence on target at (${x}, ${y}).`);
        } catch (e) {
            console.error(`[${sourceLabel}] Failed to execute click sequence:`, e);
        }
    };

    const findTabElement = (keywords) => {
        const candidates = [];
        const elements = document.querySelectorAll('span, div, a, [role="tab"], [role="link"], [role="button"]');
        
        for (let el of elements) {
            if (el.closest('[role="row"]')) {
                continue;
            }
            
            const text = el.textContent.trim().toLowerCase();
            const matches = keywords.some(keyword => {
                if (keyword === 'spam' && text === 'spam') return true;
                if (keyword !== 'spam' && text.includes(keyword)) return true;
                return false;
            });
            
            if (matches) {
                candidates.push(el);
            }
        }
        
        if (candidates.length === 0 && keywords.includes('spam')) {
            for (let el of elements) {
                if (el.closest('[role="row"]')) continue;
                const text = el.textContent.trim().toLowerCase();
                if (text.includes('spam') && text.length < 50) candidates.push(el);
            }
        }
        
        if (candidates.length === 0) return null;
        
        candidates.sort((a, b) => a.textContent.trim().length - b.textContent.trim().length);
        return candidates[0];
    };

    const scrapeAndSendData = (sourceLabel) => {
        const messages = [];
        const grid = document.querySelector('div[role="grid"]');
        if (!grid) {
            console.log(`[${sourceLabel}] Message grid not found.`);
            return;
        }

        grid.querySelectorAll('div[role="row"]').forEach(row => {
            const link = row.querySelector('a[href*="/t/"]');
            if (link) {
                const img = link.querySelector('image, img');
                let avatarUrl = img ? (img.getAttribute('xlink:href') || img.getAttribute('src')) : '';
                if (avatarUrl && !avatarUrl.startsWith('http') && !avatarUrl.startsWith('data:')) {
                    const prefix = avatarUrl.startsWith('/') ? '' : '/';
                    avatarUrl = window.location.origin + prefix + avatarUrl;
                }
                
                // Extract unique Facebook User ID / Thread ID from Messenger URL
                const href = link.getAttribute('href') || '';
                const match = href.match(/\/t\/([^\/\?]+)/);
                let threadId = '';
                if (match) {
                    threadId = match[1].replace(/^t_/, '');
                }

                const text = link.innerText || '';
                const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
                
                if (lines.length > 0) {
                    let name = lines[0];
                    let messagePreview = lines.slice(1).join(' ');
                    
                    if (lines.length === 1) {
                        const firstSpan = link.querySelector('span');
                        if (firstSpan) {
                            name = firstSpan.textContent.trim();
                            messagePreview = lines[0].replace(name, '').trim();
                        }
                    }

                    // 1. Strip duplicate name at the start of messagePreview
                    if (messagePreview.startsWith(name)) {
                        messagePreview = messagePreview.substring(name.length).trim();
                    }

                    // 2. Strip metadata (reactions/comments/likes/shares etc.)
                    const metadataRegex = /[\s.·]*\b[0-9]+\s*(reaction|comment|like|share|cảm xúc|bình luận|thích|chia sẻ|phản hồi|lượt thích)s?\b/gi;
                    messagePreview = messagePreview.replace(metadataRegex, '').trim();

                    // 3. Strip elapsed time at the end (repeatedly to handle nested duplicates)
                    let time = '';
                    const timeRegex = /([\s.·]+)?([0-9]+\s*(s|m|h|d|w|y|ph|g|ngày|tuần|tháng|năm|ng|thg|giây|phút|giờ))\s*$/i;
                    let timeMatch;
                    while (timeMatch = messagePreview.match(timeRegex)) {
                        if (!time) {
                            time = timeMatch[2];
                        }
                        messagePreview = messagePreview.substring(0, timeMatch.index).trim();
                    }

                    // 4. Strip unread/read prefixes
                    messagePreview = messagePreview.replace(/^(Unread message|Tin nhắn chưa đọc|Unread|Chưa đọc):\s*/i, '');

                    // 5. Clean up trailing dots/bullets/spaces
                    messagePreview = messagePreview.replace(/[\s.·]+$/, '').trim();
                    
                    messages.push({
                        id: threadId || (name + '::' + messagePreview),
                        avatar: avatarUrl,
                        title: name,
                        message: messagePreview,
                        time: time,
                        isUnread: true
                    });
                }
            }
        });

        if (messages.length > 0) {
            console.log(`[${sourceLabel}] Scraped ${messages.length} messages.`);
            const uniqueMap = new Map();
            messages.forEach(m => uniqueMap.set(m.id, m));
            chrome.runtime.sendMessage({ type: "DATA_SCRAPED", source: sourceLabel, data: Array.from(uniqueMap.values()).slice(0, 50) });
        } else {
            console.log(`[${sourceLabel}] No messages found.`);
            chrome.runtime.sendMessage({ type: "DATA_SCRAPED", source: sourceLabel, data: [] });
        }
    };

    const clickTabAndRefresh = () => {
        chrome.runtime.sendMessage({ type: "ACTIVATE_TAB" });

        const isSpam = currentMode === 'spam';
        const sourceLabel = isSpam ? 'FILTERED' : 'REQUESTS';
        const folderKeywords = isSpam ? ['spam', 'tin nhắn rác'] : ['you may know', 'you may knows', 'bạn có thể biết', 'có thể bạn biết', 'tin nhắn đang chờ', 'tin nhắn chờ'];

        const tabElement = findTabElement(folderKeywords);
        if (tabElement) {
            console.log(`[Ping-Pong] Switching to ${sourceLabel}...`);
            simulateClick(tabElement, sourceLabel);
            
            setTimeout(() => {
                scrapeAndSendData(sourceLabel);
                // Toggle mode for next run
                currentMode = isSpam ? 'requests' : 'spam';
            }, 2000); // Wait 2.0s to let DOM load
        } else {
            console.warn(`[Ping-Pong] Tab element matching ${folderKeywords} not found. Scraping current view anyway.`);
            scrapeAndSendData(sourceLabel);
            // Toggle mode anyway so it doesn't get stuck
            currentMode = isSpam ? 'requests' : 'spam';
        }
    };

    // Listen for trigger message from sidebar to bypass background throttling
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.type === "TRIGGER_SCRAPE") {
            clickTabAndRefresh();
            sendResponse({ status: "success" });
        }
    });

    console.log(`Starting Ping-Pong checker...`);
    
    // Initial start immediately on load
    setTimeout(clickTabAndRefresh, 200);
})();
