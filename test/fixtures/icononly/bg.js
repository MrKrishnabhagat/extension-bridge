chrome.action.onClicked.addListener((t) => chrome.tabs.create({ url: 'page.html?icon=' + encodeURIComponent(t.title), active: false }));
chrome.commands.onCommand.addListener((c, t) => chrome.tabs.create({ url: 'page.html?cmd=' + c, active: false }));
