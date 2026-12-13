// Fānyì 73 hub addresses: [main (Cloudflare), backup (Netlify)]. Empty = the hub is off and nothing is ever sent.
// Set up by .github/workflows/hub.yml, which prints both addresses. The Netlify backup is added once it can be created.
window.FANYI_HUB_URLS = window.FANYI_HUB_URLS || ['https://fanyi-73-hub.avikbik.workers.dev'];
