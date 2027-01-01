// Prepares _site for GitHub Pages: the demo becomes the home page, with the library next to it.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const path = (name) => new URL(`../${name}`, import.meta.url);
rmSync(path('_site'), { recursive: true, force: true });
mkdirSync(path('_site'));
cpSync(path('dist'), path('_site/dist'), { recursive: true });
writeFileSync(path('_site/index.html'), readFileSync(path('demo/index.html'), 'utf8').replaceAll('../dist/', './dist/'));
