// Fānyì 73 ownership stamp: a short signed note ("Bikash Thapa, Fānyì 73, build X, date Y") that build.mjs hides in
// every published app file. It is signed with a key derived from the owner key (HUB_OWNER_KEY), which only Bikash
// and the GitHub build have, so nobody else can make a stamp that checks out. A copy that still has the stamp proves
// it came from Bikash's build; a copy where someone put their own name in no longer checks out.
//   Token: F73S1.<note>.<signature>.<public key>   (base64url parts; signature/public key empty when unsigned)
import { createHmac, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

export const LABEL = 'fanyi73-ownership-ed25519';
export const OWNER = 'Bikash Thapa';
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const b64 = b => Buffer.from(b).toString('base64url');

/** The public key (hex) that belongs to an owner key. */
export function publicKey(ownerKey) {
  const seed = createHmac('sha256', ownerKey).update(LABEL).digest();
  const priv = createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: 'der', type: 'pkcs8' });
  return { priv, pub: Buffer.from(createPublicKey(priv).export({ format: 'jwk' }).x, 'base64url') };
}

/** Makes the stamp for one build. Without an owner key the stamp is unsigned (test and local builds). */
export function makeStamp({ ownerKey, build, commit, date }) {
  const note = Buffer.from(JSON.stringify({ o: OWNER, a: 'Fanyi 73', u: 'https://avikbik.github.io/fanyi-73/', b: build, c: commit || '', d: date }));
  if (!ownerKey) return `F73S1.${b64(note)}..`;
  const { priv, pub } = publicKey(ownerKey);
  return `F73S1.${b64(note)}.${b64(sign(null, note, priv))}.${b64(pub)}`;
}

export const TOKEN = /F73S1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*/g;
const ZW0 = '\u200b', ZW1 = '\u200c', ZWE = '\u2060';

/** Hidden-text form (zero-width characters) of a token, as the app puts it into its copyright line. */
export function toZeroWidth(token) {
  return ZWE + [...Buffer.from(token)].map(x => x.toString(2).padStart(8, '0').replace(/0/g, ZW0).replace(/1/g, ZW1)).join('') + ZWE;
}

/** Every stamp in a text: plain tokens and hidden zero-width ones. */
export function findStamps(text) {
  const out = new Set(String(text).match(TOKEN) || []);
  for (const m of String(text).matchAll(new RegExp(`${ZWE}([${ZW0}${ZW1}]{48,})${ZWE}`, 'g'))) {
    const bits = m[1].replace(new RegExp(ZW0, 'g'), '0').replace(new RegExp(ZW1, 'g'), '1');
    const bytes = []; for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
    for (const t of Buffer.from(bytes).toString('utf8').match(TOKEN) || []) out.add(t);
  }
  return [...out];
}

/** Reads a stamp. ok = signed and the signature matches; owner = signed with the given official public key (hex). */
export function readStamp(token, officialPub) {
  const [, n, s, p] = token.split('.');
  let note = null; try { note = JSON.parse(Buffer.from(n, 'base64url').toString('utf8')); } catch (e) {}
  if (!note) return { note: null, ok: false, owner: false };
  if (!s || !p) return { note, ok: false, owner: false, unsigned: true };
  let ok = false;
  try { ok = verify(null, Buffer.from(n, 'base64url'), createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: p }, format: 'jwk' }), Buffer.from(s, 'base64url')); } catch (e) {}
  const pub = Buffer.from(p, 'base64url').toString('hex');
  return { note, ok, pub, owner: ok && !!officialPub && pub === String(officialPub).toLowerCase() };
}
