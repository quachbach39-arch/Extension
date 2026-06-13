#!/bin/zsh
cat > manifest.json <<'EOF'
{
  "manifest_version": 3,
  "name": "Wer 3-Tab Scanner",
  "version": "2.1",
  "permissions": ["sidePanel","tabs","scripting","storage"],
  "host_permissions": ["*://*.facebook.com/*","*://*.messenger.com/*"],
  "background": {"service_worker":"background.js"},
  "side_panel": {"default_path":"sidebar.html"},
  "action": {"default_popup":"popup.html"},
  "content_scripts": [
    {"matches":["*://*.facebook.com/notifications*"],"js":["content-notif.js"]},
    {"matches":["*://*.messenger.com/*"],"js":["content-spam.js"]}
  ]
}
EOF

cat > background.js <<'EOF'
chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true});
EOF

cat > content-notif.js <<'EOF'
(()=>{const s=()=>{const o=[];document.querySelectorAll('a[role="link"][href*="notif"]').forEach(a=>{let t=a.innerText.replace(/\s+/g,' ').trim().replace(/^Unread\s*/i,'');if(t.length>5)o.push(t.split(' · ')[0])});chrome.runtime.sendMessage({type:"DATA_SCRAPED",source:"NOTIF",data:[...new Set(o)].slice(0,20)})};setInterval(s,5000);setTimeout(s,2000)})();
EOF

cat > content-spam.js <<'EOF'
(()=>{const src=location.href.includes('spam')?'FILTERED':'REQUESTS';const r=()=>{const g=document.querySelector('div[role="grid"]');const l=(g||document).querySelectorAll('a[href*="/t/"]');const o=[];l.forEach(a=>{let t=a.innerText.replace(/\s+/g,' ').trim().replace(/^Unread\s*/i,'');if(t&&t.length>2)o.push(t.split(' · ')[0])});if(o.length)chrome.runtime.sendMessage({type:"DATA_SCRAPED",source:src,data:[...new Set(o)].slice(0,20)})};setInterval(r,5000);setTimeout(r,4000)})();
EOF

cat > sidebar.html <<'EOF'
<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{background:#000;color:#0f0;font-family:monospace;margin:0;padding:12px}
h2{text-align:center;border-bottom:1px solid #0f0;padding-bottom:8px}
button{width:100%;padding:10px;background:#002200;color:#0f0;border:1px solid #0f0;cursor:pointer;margin-bottom:12px}
.panel{border:1px solid #0f0;margin-bottom:10px;padding:8px}
.results{min-height:60px;max-height:200px;overflow:auto;font-size:12px}
.item{border-bottom:1px dashed #030;padding:3px 0}
</style></head><body>
<h2>WER 3-TAB</h2>
<button id="go">START 3 TABS</button>
<div class="panel"><b>[1] NOTIFICATIONS</b><div id="n" class="results">...</div></div>
<div class="panel"><b>[2] REQUESTS</b><div id="r" class="results">...</div></div>
<div class="panel"><b>[3] FILTERED</b><div id="f" class="results">...</div></div>
<script src="sidebar.js"></script></body></html>
EOF

cat > sidebar.js <<'EOF'
document.getElementById('go').onclick=()=>{
  chrome.tabs.create({url:'https://www.facebook.com/notifications',active:false});
  chrome.tabs.create({url:'https://www.messenger.com/requests',active:false});
  chrome.tabs.create({url:'https://www.messenger.com/message_requests?folder=spam',active:false});
  document.getElementById('go').innerText='RUNNING...';
};
chrome.runtime.onMessage.addListener(m=>{
  if(m.type!=='DATA_SCRAPED')return;
  const map={NOTIF:'n',REQUESTS:'r',FILTERED:'f'};
  const el=document.getElementById(map[m.source]); if(!el)return;
  el.innerHTML=m.data.length?m.data.map(t=>`<div class="item">[+] ${t}</div>`).join(''):'[empty]';
});
EOF
echo "✅ Done"
