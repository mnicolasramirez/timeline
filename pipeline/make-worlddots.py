"""Dotted world map for the Statistics page: grid cells that hold at least one
GeoNames town of 15k+ people, plus a one-cell fill of interior gaps. Built once from the local
cities15000.txt; no download. Usage: python3 -I make-worlddots.py <cities15000.txt> <out.json>"""
import json, sys
STEP = 2.0
cells = set()
for line in open(sys.argv[1], encoding='utf-8'):
    f = line.split('\t')
    if len(f) < 6:
        continue
    lat, lon = float(f[4]), float(f[5])
    if lat < -58:
        continue
    cells.add((int((lat + 90) // STEP), int((lon + 180) // STEP)))
# fill a cell whose 4 neighbours on at least 3 sides are land (deserts, tundra)
for _ in range(2):
    add = set()
    for r in range(int(180 / STEP)):
        for c in range(int(360 / STEP)):
            if (r, c) in cells:
                continue
            n = sum((r + dr, c + dc) in cells for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)))
            if n >= 3:
                add.add((r, c))
    cells |= add
out = {'step': STEP, 'cells': sorted([r, c] for r, c in cells)}
open(sys.argv[2], 'w').write(json.dumps(out, separators=(',', ':')))
print(len(cells), 'cells')
