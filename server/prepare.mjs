import { copyFileSync, existsSync, mkdirSync } from 'node:fs';

mkdirSync('.cf-assets', { recursive: true });
for (const file of ['index.html', 'styles.css', 'script.js', 'export.js', 'vault.js', 'atlas.js', 'album.js', 'timepages.js', 'travel.js', 'promises.js', 'letters.js', 'promises.css', 'letters.css', 'voice.js', 'conversation.js', 'album.css', 'timepages.css', 'travel.css', 'sample-photos.png', 'diary.webmanifest', 'diary.svg']) {
  if (file === 'sample-photos.png' && !existsSync('frontend/' + file)) continue;
  copyFileSync('frontend/' + file, '.cf-assets/' + file);
}
