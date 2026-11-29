// Inlines css/js/icons into one self-contained file: ../dnd-maps.html
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let html = rd('index.html');
const dataUri = (f) => 'data:image/png;base64,' + fs.readFileSync(path.join(root, f)).toString('base64');
html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', '');
html = html.replace('href="icons/icon-192.png"', `href="${dataUri('icons/icon-192.png')}"`);
html = html.replace('href="icons/apple-touch-icon.png"', `href="${dataUri('icons/apple-touch-icon.png')}"`);
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, href) => `<style>\n${rd(href)}\n</style>`);
html = html.replace(/<script src="([^"]+)"><\/script>/g, (_, src) => `<script>\n${rd(src).replace(/<\/script>/gi, '<\\/script>')}\n</script>`);
fs.writeFileSync(path.join(root, 'dnd-maps.html'), html);
console.log('dnd-maps.html', (html.length / 1024).toFixed(0) + ' KB');
