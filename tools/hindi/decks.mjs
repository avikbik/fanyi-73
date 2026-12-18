// Reads the built-in card books out of app/index.html (the lines from "built-in decks" to the end of BUILTIN).
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
export function builtinDecks(file = 'app/index.html') {
  const lines = readFileSync(file, 'utf8').split('\n');
  const a = lines.findIndex(l => l.includes('/* ---------- built-in decks'));
  const b = lines.findIndex((l, i) => i > a && l.startsWith('};'));
  const ctx = {};
  vm.runInNewContext(lines.slice(a, b + 1).join('\n').replace('const BUILTIN=', 'this.BUILTIN=') , ctx);
  return ctx.BUILTIN;
}
