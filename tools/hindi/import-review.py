"""Brings Bikash's checked Hindi back into tools/hindi/cards-hi.tsv from the review spreadsheet
(hindi-cards-check.xlsx: one sheet per book named "<name> (<deck key>)", columns as written by the review export).
A filled "Correct Hindi" cell replaces the draft; "ok" in Checked (or any correction) marks the card checked.
Usage: python3 tools/hindi/import-review.py <file.xlsx>"""
import sys, re, openpyxl, os
TSV = os.path.join(os.path.dirname(__file__), 'cards-hi.tsv')
wb = openpyxl.load_workbook(sys.argv[1], read_only=True)
fix = {}
for ws in wb.worksheets:
    m = re.search(r'\(([a-z0-9]+)\)$', ws.title)
    if not m: continue
    deck = m.group(1)
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        if i == 0 or not row or row[0] is None: continue
        cid, newm, news, chk = str(row[0]), (row[6] or '').strip(), (row[9] or '').strip(), str(row[10] or '').strip().lower()
        if newm or news or chk == 'ok': fix[(deck, cid)] = (newm, news, chk == 'ok' or bool(newm or news))
lines, n = [], 0
for l in open(TSV, encoding='utf-8'):
    if l.startswith('#') or not l.strip(): lines.append(l.rstrip('\n')); continue
    r = l.rstrip('\n').split('\t')
    f = fix.get((r[0], r[1]))
    if f:
        if f[0]: r[3] = f[0]
        if f[1]: r[5] = f[1]
        if f[2]: r[6] = '1'
        n += 1
    lines.append('\t'.join(r))
open(TSV, 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
print(n, 'cards updated')
