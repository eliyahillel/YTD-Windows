// For .github/workflows/release.yml: puts the built installer into a folder together with a note of what exactly it is.
// release.mjs compares the note with the file it gets, so the file that was tried is the file that is published.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..'), out = path.resolve(process.argv[2]), setup = path.join(root, 'dist', 'YTD-Setup.exe');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')), file = readFileSync(setup);
if (version !== process.env.VERSION) throw new Error(`package.json says ${version}, not ${process.env.VERSION}`);
mkdirSync(out, { recursive: true });
cpSync(setup, path.join(out, 'YTD-Setup.exe'));
const info = { version, commit: process.env.GITHUB_SHA, sha256: createHash('sha256').update(file).digest('hex'), size: file.length };
writeFileSync(path.join(out, 'build.json'), JSON.stringify(info));
console.log(info);
