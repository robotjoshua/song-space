// Copies the three Instrument Sans weights the app uses from node_modules into app/fonts.
// Run once after `npm install` (the copies are kept in the project, so normally never again).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(root, 'node_modules', '@fontsource', 'instrument-sans');
const to = path.join(root, 'app', 'fonts');
fs.mkdirSync(to, { recursive: true });
for (const weight of [400, 500, 600]) {
  const name = `instrument-sans-latin-${weight}-normal.woff2`;
  fs.copyFileSync(path.join(from, 'files', name), path.join(to, name));
  console.log('copied', name);
}
fs.copyFileSync(path.join(from, 'LICENSE'), path.join(to, 'LICENSE-Instrument-Sans.txt'));
