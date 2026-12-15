import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Loads the nearest `.env` file (the one in the repository root) into
// process.env. Imported first in main.ts so every later import sees the values.
// Variables that are already set in the real environment are not overwritten.
let dir = import.meta.dirname;
for (let i = 0; i < 6; i++) {
  const file = join(dir, '.env');
  if (existsSync(file)) {
    process.loadEnvFile(file);
    break;
  }
  dir = dirname(dir);
}
