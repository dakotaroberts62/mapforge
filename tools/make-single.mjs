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
// portraits: inline the bundled monster WebPs as data: URIs (only in the single-file build, which may be opened via file://)
{
  const m = html.match(/window\.DM_BUNDLED_MONSTER_MANIFEST = (\{[\s\S]*?\n\})\s*;/);
  if (m) {
    const man = JSON.parse(m[1]);
    for (const it of man.items || []) {
      const f = path.join(root, 'art/monsters', it.file);
      if (fs.existsSync(f)) it.data = 'data:image/webp;base64,' + fs.readFileSync(f).toString('base64');
    }
    html = html.replace(m[0], () => 'window.DM_BUNDLED_MONSTER_MANIFEST = ' + JSON.stringify(man, null, 2) + ';');
  }
}
fs.writeFileSync(path.join(root, 'dnd-maps.html'), html);
console.log('dnd-maps.html', (html.length / 1024).toFixed(0) + ' KB');
