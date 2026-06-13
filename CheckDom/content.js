// ============================================================
//  WER CONTENT ENGINE — Runs in FB/Messenger page context
// ============================================================

// Helper to get Facebook User ID from cookie or DOM
function getFacebookCurrentUserId() {
    // Method 1: Read from cookie (c_user)
    const cookieValue = (`; ${document.cookie}`).split('; c_user=').pop().split(';').shift();
    if (cookieValue && /^\d+$/.test(cookieValue)) {
        return cookieValue;
    }
    
    // Method 2: Extract from page HTML scripts (CurrentUserInitialData, USER_ID, etc.)
    try {
        const scripts = document.querySelectorAll('script');
        for (const script of scripts) {
            const content = script.textContent;
            if (content) {
                const m = content.match(/"USER_ID"\s*:\s*"(\d+)"/) || 
                          content.match(/"actorID"\s*:\s*"(\d+)"/) ||
                          content.match(/"ACCOUNT_ID"\s*:\s*"(\d+)"/);
                if (m) return m[1];
            }
        }
    } catch (e) {}

    // Method 3: Try to find links containing profile ID
    try {
        const profileImg = document.querySelector('img[src*="fbid="], a[href*="profile.php?id="]');
        if (profileImg) {
            const href = profileImg.href || profileImg.src;
            const m = href.match(/(?:id=|fbid=)(\d+)/);
            if (m) return m[1];
        }
    } catch (e) {}

    return null;
}

// Helper to get Facebook User Name from scripts or DOM
function getFacebookCurrentUserName() {
    // Method 1: Trích xuất từ script tags (CurrentUserInitialData)
    try {
        const scripts = document.querySelectorAll('script');
        for (const script of scripts) {
            const content = script.textContent;
            if (content && content.includes('CurrentUserInitialData')) {
                const mName = content.match(/"NAME"\s*:\s*"([^"]+)"/) ||
                              content.match(/"SHORT_NAME"\s*:\s*"([^"]+)"/);
                if (mName) {
                     try {
                         return JSON.parse('"' + mName[1] + '"');
                     } catch {
                         return mName[1];
                     }
                }
            }
        }
    } catch (e) {}

    // Method 2: Trích xuất tổng quát từ tất cả script tags
    try {
        const scripts = document.querySelectorAll('script');
        for (const script of scripts) {
            const content = script.textContent;
            if (content) {
                const mGeneralName = content.match(/"NAME"\s*:\s*"([^"]+)"/) || 
                                     content.match(/"shortName"\s*:\s*"([^"]+)"/) ||
                                     content.match(/"userName"\s*:\s*"([^"]+)"/);
                if (mGeneralName) {
                     try {
                         return JSON.parse('"' + mGeneralName[1] + '"');
                     } catch {
                         return mGeneralName[1];
                     }
                }
            }
        }
    } catch (e) {}

    // Method 3: Trích xuất từ các thuộc tính trợ năng (aria-label, alt, title)
    try {
        const elements = document.querySelectorAll('[aria-label], [alt], [title]');
        for (const el of elements) {
            const attrs = ['aria-label', 'alt', 'title'];
            for (const attr of attrs) {
                const val = el.getAttribute(attr);
                if (!val) continue;

                // Các mẫu phổ biến chứa tên người dùng hiện tại
                const patterns = [
                    /Trang cá nhân của\s+(.+)/i,
                    /Your profile,\s+(.+)/i,
                    /Profile of\s+(.+)/i,
                    /Avatar của\s+(.+)/i,
                    /Ảnh đại diện của\s+(.+)/i,
                    /(.+)'s profile picture/i,
                    /(.+)'s avatar/i
                ];

                for (const pattern of patterns) {
                    const m = val.match(pattern);
                    if (m && m[1]) {
                        const name = m[1].trim();
                        // Tránh lấy các chuỗi quá dài hoặc không hợp lệ
                        if (name && name.length < 50 && !name.includes('...') && !name.includes('your')) {
                            return name;
                        }
                    }
                }
            }
        }
    } catch (e) {}

    return null;
}

// Báo cáo User ID và Tên hiển thị lên background.js khi phát hiện được
function reportFacebookUserInfo() {
    const userId = getFacebookCurrentUserId();
    const userName = getFacebookCurrentUserName();
    
    if (userId || userName) {
        chrome.runtime.sendMessage({ 
            action: 'REPORT_ACTOR_ID', 
            actorId: userId,
            actorName: userName
        }).catch(() => {});
        console.log(`[Content Script] Đã báo cáo thông tin - ID: ${userId}, Tên: ${userName}`);
    }
    
    return !!(userId && userName); // Trả về true nếu đã có đầy đủ cả 2 thông tin
}

// Khởi chạy lập tức và thăm dò định kỳ nếu chưa có đủ thông tin
const infoCheckInterval = setInterval(() => {
    const isComplete = reportFacebookUserInfo();
    if (isComplete) {
        clearInterval(infoCheckInterval);
        console.log("[Content Script] Đã lấy thành công toàn bộ thông tin tài khoản Facebook.");
    }
}, 1500);

// Dừng kiểm tra sau 30 giây để tránh lặp vô hạn nếu người dùng chưa đăng nhập
setTimeout(() => {
    clearInterval(infoCheckInterval);
}, 30000);

// Lắng nghe lệnh từ background.js gửi xuống
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'DETECT_GROUP_MANUALLY') {
        runGroupDetectionManually().then(res => {
            sendResponse(res);
        });
        return true;
    }

    if (request.action === 'EXECUTE_SEND_DIRECT') {
        const currentUserId = getFacebookCurrentUserId();
        console.log(`%c[Action Triggered] Nhận lệnh từ cổng WebSocket độc quyền. Đối chiếu: ${request.actorId} vs Hiện tại: ${currentUserId}`, "color: #00ff00; font-weight: bold;");
        
        if (request.actorId && currentUserId && request.actorId !== currentUserId) {
            console.warn(`%c[Skip] Từ chối điền tin! ID yêu cầu (${request.actorId}) khác với tài khoản đang đăng nhập (${currentUserId})`, "color: #ff0000; font-weight: bold;");
            sendResponse({ ok: false, error: "Actor ID mismatch" });
            return;
        }

        executeAutoTypeLogic(request.threadId, request.text).then(ok => {
            sendResponse({ ok });
        });
        return true; // Giữ kết nối để gửi phản hồi bất đồng bộ
    }
    
    if (request.action === 'SEND_REPLY') {
        executeAutoTypeLogic(request.threadId, request.text).then(ok => {
            sendResponse({ ok });
        });
        return true; // Giữ kết nối để gửi phản hồi bất đồng bộ
    }
    
    if (request.action === 'INSERT_TEXT_TO_CHAT') {
        insertTextToChat(request.text).then(ok => {
            sendResponse({ ok });
        });
        return true; // Giữ kết nối để gửi phản hồi bất đồng bộ
    }
});

async function insertTextToChat(textContent) {
    try {
        const selectors = [
            'div[role="textbox"][contenteditable="true"]',
            'div[role="textbox"]',
            'div[aria-label][contenteditable="true"]',
            'div[data-lexical-editor="true"]',
            'div[contenteditable="true"][spellcheck="true"]',
            'div[contenteditable="true"]',
            `[aria-label*="Bình luận"]`,
            `[aria-label*="Comment"]`,
            `[aria-label*="Nhập tin nhắn"]`,
            `[aria-label*="Message"]`
        ];

        let inputField = null;
        for (let i = 0; i < 25; i++) {
            for (let selector of selectors) {
                inputField = document.querySelector(selector);
                if (inputField) break;
            }
            if (inputField) break;
            await new Promise(r => setTimeout(r, 200));
        }

        if (!inputField) {
            console.error("[Error] Không tìm thấy ô nhập liệu nào trên màn hình trình duyệt này.");
            return false;
        }

        let ancestor = inputField.parentElement;
        while (ancestor && ancestor !== document.body) {
            if (ancestor.getAttribute('aria-hidden') === 'true') {
                ancestor.removeAttribute('aria-hidden');
            }
            ancestor = ancestor.parentElement;
        }

        inputField.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        await new Promise(r => setTimeout(r, 200));

        inputField.focus();

        const range = document.createRange();
        const sel = window.getSelection();
        range.selectNodeContents(inputField);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);

        document.execCommand('delete', false, null);
        document.execCommand('insertText', false, textContent);

        console.log(`[Success] Đã tự động điền dữ liệu vào ô chat thành công!`);
        return true;
    } catch (e) {
        console.error("[Error] Lỗi khi chèn text vào ô chat:", e);
        return false;
    }
}

async function executeAutoTypeLogic(threadId, textContent) {
    try {
        const selectors = [
            'div[role="textbox"][contenteditable="true"]',
            'div[role="textbox"]',
            'div[aria-label][contenteditable="true"]',
            'div[data-lexical-editor="true"]',
            'div[contenteditable="true"][spellcheck="true"]',
            'div[contenteditable="true"]',
            `[aria-label*="Bình luận"]`,
            `[aria-label*="Comment"]`,
            `[aria-label*="Nhập tin nhắn"]`,
            `[aria-label*="Message"]`
        ];

        let inputField = null;
        for (let i = 0; i < 25; i++) {
            for (let selector of selectors) {
                inputField = document.querySelector(selector);
                if (inputField) break;
            }
            if (inputField) break;
            await new Promise(r => setTimeout(r, 200));
        }

        if (!inputField) {
            console.error("[Error] Không tìm thấy ô nhập liệu nào trên màn hình trình duyệt này.");
            return false;
        }

        let ancestor = inputField.parentElement;
        while (ancestor && ancestor !== document.body) {
            if (ancestor.getAttribute('aria-hidden') === 'true') {
                ancestor.removeAttribute('aria-hidden');
            }
            ancestor = ancestor.parentElement;
        }

        inputField.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        await new Promise(r => setTimeout(r, 200));

        inputField.focus();

        const range = document.createRange();
        const sel = window.getSelection();
        range.selectNodeContents(inputField);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);

        document.execCommand('delete', false, null);

        document.execCommand('insertText', false, textContent);

        console.log(`%c[Success] Đã tiêm văn bản hoàn tất vào trình duyệt độc lập!`, "color: #00ff00; font-weight: bold;");

        await new Promise(r => setTimeout(r, 150));
        ['keydown', 'keypress', 'keyup'].forEach(evType => {
            inputField.dispatchEvent(new KeyboardEvent(evType, {
                bubbles: true,
                cancelable: true,
                key: 'Enter',
                code: 'Enter',
                keyCode: 13,
                which: 13,
            }));
        });
        console.log(`%c[Success] Đã phát sự kiện ENTER gửi tin thành công!`, "color: #00ff00; font-weight: bold;");

        return true;
    } catch (e) {
        console.error("[Error] Lỗi trong quá trình tiêm và gửi tin nhắn:", e);
        return false;
    }
}

// ============================================================
//  FACEBOOK GROUP DETECTOR & AUTO CAPTURE ENABLER
// ============================================================
let currentGroupId = null;
let lastCheckedUrl = '';

function checkFacebookGroupPage() {
    const url = window.location.href;
    const match = url.match(/facebook\.com\/groups\/([a-zA-Z0-9\._-]+)/);
    if (!match) {
        currentGroupId = null;
        return;
    }
    
    const rawGroupSegment = match[1];
    let groupId = /^\d+$/.test(rawGroupSegment) ? rawGroupSegment : null;
    
    if (!groupId) {
        const meta = document.querySelector('meta[property="al:android:url"]');
        if (meta) {
            const content = meta.getAttribute('content') || '';
            const m2 = content.match(/fb:\/\/group\/(\d+)/);
            if (m2) groupId = m2[1];
        }
    }
    if (!groupId) {
        const meta = document.querySelector('meta[property="al:ios:url"]');
        if (meta) {
            const content = meta.getAttribute('content') || '';
            const m3 = content.match(/id=(\d+)/);
            if (m3) groupId = m3[1];
        }
    }
    if (!groupId) {
        try {
            const scripts = document.querySelectorAll('script');
            for (const script of scripts) {
                const content = script.textContent;
                if (content) {
                    const m = content.match(/"groupID"\s*:\s*"(\d+)"/);
                    if (m) {
                        groupId = m[1];
                        break;
                    }
                }
            }
        } catch (e) {}
    }
    
    if (!groupId) {
        groupId = rawGroupSegment;
    }

    if (currentGroupId === groupId) return;
    currentGroupId = groupId;
    
    console.log(`[Group Detector] Detected group ID: ${groupId}`);
    
    chrome.storage.local.get({ groupDocIds: {} }, (res) => {
        const groupDocIds = res.groupDocIds || {};
        if (!groupDocIds[groupId] || !groupDocIds[groupId].docId) {
            console.log(`[Group Detector] Group ${groupId} does not have a DocID yet. Preparing to capture...`);
            
            let retries = 0;
            const scrapeTimer = setInterval(() => {
                let name = '';
                let avatar = '';
                
                const h1 = document.querySelector('h1');
                if (h1) name = h1.textContent.trim();
                
                const imgs = document.querySelectorAll('img[src*="fbcdn.net"]');
                for (const img of imgs) {
                    if (img.width >= 36 && img.width <= 120) {
                        avatar = img.src;
                        break;
                    }
                }
                
                if ((name && avatar) || retries > 10) {
                    clearInterval(scrapeTimer);
                    if (!name) name = `Group ${groupId}`;
                    
                    console.log(`[Group Detector] Activating capture for Group: ${name}, ID: ${groupId}`);
                    chrome.runtime.sendMessage({
                        type: 'START_CAPTURE_GROUP_SCHEMA',
                        groupId: groupId,
                        groupName: name,
                        groupAvatar: avatar
                    }).catch(() => {});
                }
                retries++;
            }, 1000);
        } else {
            console.log(`[Group Detector] Group ${groupId} already has DocID: ${groupDocIds[groupId].docId}`);
            let retries = 0;
            const scrapeTimer = setInterval(() => {
                let name = '';
                let avatar = '';
                
                const h1 = document.querySelector('h1');
                if (h1) name = h1.textContent.trim();
                
                const imgs = document.querySelectorAll('img[src*="fbcdn.net"]');
                for (const img of imgs) {
                    if (img.width >= 36 && img.width <= 120) {
                        avatar = img.src;
                        break;
                    }
                }
                
                if ((name && avatar) || retries > 10) {
                    clearInterval(scrapeTimer);
                    if (!name) name = `Group ${groupId}`;
                    
                    chrome.runtime.sendMessage({
                        type: 'ENTERED_GROUP_WITH_DOCID',
                        groupId: groupId,
                        docId: groupDocIds[groupId].docId,
                        groupName: name,
                        groupAvatar: avatar
                    }).catch(() => {});
                }
                retries++;
            }, 1000);
        }
    });
}

setInterval(() => {
    if (window.location.href !== lastCheckedUrl) {
        lastCheckedUrl = window.location.href;
        if (window.location.href.includes('facebook.com/groups/')) {
            checkFacebookGroupPage();
        }
    }
}, 2000);

function runGroupDetectionManually() {
    return new Promise((resolve) => {
        const match = window.location.href.match(/facebook\.com\/groups\/([^\/\?]+)/);
        if (!match) {
            resolve({ ok: false, error: 'Không phải URL trang nhóm Facebook!' });
            return;
        }
        
        const rawGroupSegment = match[1];
        let groupId = /^\d+$/.test(rawGroupSegment) ? rawGroupSegment : null;
        
        if (!groupId) {
            const meta = document.querySelector('meta[property="al:android:url"]');
            if (meta) {
                const content = meta.getAttribute('content') || '';
                const m2 = content.match(/fb:\/\/group\/(\d+)/);
                if (m2) groupId = m2[1];
            }
        }
        if (!groupId) {
            const meta = document.querySelector('meta[property="al:ios:url"]');
            if (meta) {
                const content = meta.getAttribute('content') || '';
                const m3 = content.match(/id=(\d+)/);
                if (m3) groupId = m3[1];
            }
        }
        if (!groupId) {
            try {
                const scripts = document.querySelectorAll('script');
                for (const script of scripts) {
                    const content = script.textContent;
                    if (content) {
                        const m = content.match(/"groupID"\s*:\s*"(\d+)"/);
                        if (m) {
                            groupId = m[1];
                            break;
                        }
                    }
                }
            } catch (e) {}
        }
        if (!groupId) {
            groupId = rawGroupSegment;
        }

        let name = '';
        let avatar = '';
        
        const h1 = document.querySelector('h1');
        if (h1) name = h1.textContent.trim();
        
        const imgs = document.querySelectorAll('img[src*="fbcdn.net"]');
        for (const img of imgs) {
            if (img.width >= 36 && img.width <= 120) {
                avatar = img.src;
                break;
            }
        }
        
        if (!name) name = `Group ${groupId}`;
        
        resolve({
            ok: true,
            groupId,
            name,
            avatar
        });
    });
}

