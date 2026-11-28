// Every pipeline script at least compiles (no Python test framework needed).
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = ['pipeline', 'demo'].flatMap(d => fs.readdirSync(path.join(repo, d)).filter(f => f.endsWith('.py')).map(f => path.join(repo, d, f)));
test('pipeline and demo Python files compile', () => {
  execFileSync('python3', ['-c', 'import ast,sys\nfor f in sys.argv[1:]: ast.parse(open(f).read(), f)', ...files]);
});
