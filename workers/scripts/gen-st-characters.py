#!/usr/bin/env python3
"""Generate src/utils/st-characters.ts from OpenCC's STCharacters.txt (Apache-2.0).

Usage: python3 -I scripts/gen-st-characters.py <path/to/STCharacters.txt> [version]
Source: https://github.com/BYVoid/OpenCC (npm: opencc-data)

Rules (char-level only; used for search-key normalisation, not display):
  - take the first traditional candidate;
  - skip a char that is itself a valid traditional form (e.g. 台 后 里 干) so that
    existing traditional text such as 台灣 / 皇后 is never rewritten;
  - skip identity pairs.
"""
import sys, os

src = sys.argv[1]
version = sys.argv[2] if len(sys.argv) > 2 else 'unknown'
pairs = []
for line in open(src, encoding='utf-8'):
    line = line.rstrip('\n')
    if not line or line.startswith('#'):
        continue
    s, _, rest = line.partition('\t')
    cands = rest.split(' ')
    if len(s) != 1 or s in cands or cands[0] == s:
        continue
    if len(cands[0]) != 1:
        continue
    pairs.append((s, cands[0]))

pairs.sort(key=lambda p: ord(p[0]))
S = ''.join(p[0] for p in pairs)
T = ''.join(p[1] for p in pairs)
assert len(list(S)) == len(list(T)) == len(pairs)
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'utils', 'st-characters.ts')
with open(out, 'w', encoding='utf-8') as f:
    f.write(f"""// GENERATED FILE - do not edit. Run scripts/gen-st-characters.py to regenerate.
// Source: OpenCC STCharacters.txt (opencc-data {version}), Apache-2.0,
// https://github.com/BYVoid/OpenCC. {len(pairs)} single-character mappings.
// Array.from(SIMPLIFIED)[i] -> Array.from(TRADITIONAL)[i] (code points, some are astral).

export const SIMPLIFIED = "{S}";
export const TRADITIONAL = "{T}";
""")
print(len(pairs), 'pairs')
