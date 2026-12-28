const $ = (i) => document.getElementById(i);
chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => { $('tab').textContent = 'Current tab: ' + t.title; });
$('save').onclick = async (e) => { await chrome.storage.local.set({ note: $('note').value }); const s = await chrome.storage.local.get('note'); $('out').textContent = `Saved ${s.note} in ${$('folder').value} star=${$('star').checked} due=${$('due').value} trusted=${e.isTrusted}`; };
$('del').onclick = () => { $('out').textContent = confirm('Delete all notes?') ? 'Deleted' : 'Kept'; };
$('slow').onclick = () => setTimeout(() => { $('out').textContent = 'Finally done'; }, 1200);
$('leave').onclick = () => { location.href = 'http://localhost:8123/'; };
customElements.define('x-box', class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = '<button>Shadow button</button>'; } });
