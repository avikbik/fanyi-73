/* Fānyì 73 address check (© Bikash Thapa. All rights reserved.)
   Fānyì 73 runs only from its own addresses: the website (avikbik.github.io/fanyi-73), the PC/CD version
   (localhost:7373), test computers (localhost / 127.0.0.1) and the Claude preview. Anywhere else it is a copy:
   - the screen is replaced by a notice with a link to the official app (nothing saved on the device is touched);
   - the copy tells Bikash's hub where it was opened, so it shows up in Settings → Owner → Copies seen.
   The main app also refuses to start when this file is missing, and the hub refuses copies on its own. */
(function (root) {
  'use strict';
  // The official address, stored as character codes so a simple search-and-replace doesn't find it.
  const H = String.fromCharCode(97, 118, 105, 107, 98, 105, 107, 46, 103, 105, 116, 104, 117, 98, 46, 105, 111);
  const P = '/' + String.fromCharCode(102, 97, 110, 121, 105) + '-73';
  const HOME = 'https://' + H + P + '/';
  const LOCAL = ['localhost', '127.0.0.1', '[::1]', '::1'];
  const PREVIEW = /(^|\.)(claudeusercontent\.com|claude\.ai|claude\.site)$/;

  /** True when this page is the official Fānyì 73 (or the PC/CD version, a test computer or the Claude preview). */
  function official(loc) {
    loc = loc || root.location;
    if (!loc) return true;
    const h = String(loc.hostname || '').toLowerCase(), p = String(loc.pathname || '/');
    if (LOCAL.includes(h)) return /^https?:$/.test(loc.protocol);
    if (h === H) return loc.protocol === 'https:' && (p === P || p.startsWith(P + '/'));
    if (PREVIEW.test(h)) return loc.protocol === 'https:' && !root.__PWA;
    return false;
  }

  /** Tells the hub where a copy was opened (once a day per address). Never sends anything about the person. */
  function report() {
    try {
      const urls = (root.FANYI_HUB_URLS || []).filter(Boolean);
      if (!urls.length || !root.fetch) return;
      const where = (root.location.protocol === 'file:' ? 'file://' : root.location.host) + root.location.pathname;
      const k = 'fanyi-copy-seen', day = new Date().toISOString().slice(0, 10);
      try { if (localStorage.getItem(k) === day + ' ' + where) return; localStorage.setItem(k, day + ' ' + where); } catch (e) {}
      const body = JSON.stringify({ host: root.location.protocol === 'file:' ? 'file://' : root.location.host, path: root.location.pathname, ref: document.referrer ? String(document.referrer).slice(0, 200) : '' });
      for (const u of urls) fetch(String(u).replace(/\/+$/, '') + '/api/seen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, mode: 'cors', keepalive: true }).catch(() => {});
    } catch (e) {}
  }

  let locked = false;
  /** Replaces the page with the notice. Saved cards and settings on this device are left alone. */
  function lock() {
    if (locked || typeof document === 'undefined') return;
    const show = () => {
      if (!document.body) return;
      locked = true;
      document.title = 'Not the official Fānyì 73';
      document.body.innerHTML = '<div id="f73lock" role="alert" style="position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:#7a1020;color:#fff;font:16px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;text-align:center">' +
        '<div style="max-width:30em"><div style="font-size:2.4rem">⚠</div><h1 style="font-size:1.4rem;margin:.2em 0 .6em">This is not the official Fānyì 73</h1>' +
        '<p style="margin:0 0 1em">This copy was published without permission and has been switched off. Your words and progress are not lost: open the official app to keep learning.</p>' +
        '<p style="margin:0 0 1.2em"><a id="f73home" href="' + HOME + '" style="display:inline-block;background:#fff;color:#7a1020;font-weight:700;padding:12px 20px;border-radius:10px;text-decoration:none">Open the official Fānyì 73</a></p>' +
        '<p style="margin:0;font-size:.85rem;opacity:.85">' + HOME.replace('https://', '') + '<br>© Bikash Thapa. All rights reserved.</p></div></div>';
    };
    if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);
  }

  const api = { official, lock, report, home: HOME, get locked() { return locked; } };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.F73Guard = api;
  if (!official()) { lock(); if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', report); }
})(typeof window !== 'undefined' ? window : globalThis);
