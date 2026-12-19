// Fānyì 73 hub addresses: [main (Cloudflare), backup (Netlify)]. Empty = the hub is off and nothing is ever sent.
// Set up by .github/workflows/hub.yml, which prints both addresses. The Netlify backup is added once it can be created.
// Automated test browsers (navigator.webdriver) never talk to the real hubs; tests start their own.
window.FANYI_HUB_URLS = window.FANYI_HUB_URLS || (navigator.webdriver ? [] : ['https://fanyi-73-hub.avikbik.workers.dev']);
// Invite-only website (access.js): new devices need Bikash's 4-digit code. Automated test browsers skip it unless a test turns it on.
if (window.FANYI_INVITE === undefined) window.FANYI_INVITE = !navigator.webdriver;
