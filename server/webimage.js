import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Makes a picture the owner uploaded fit for a website: photos become JPEG at a sensible size, because a
 * phone photo straight from the camera can be 5 MB and make the page crawl on a slow connection. Pictures with
 * transparency (a logo) stay PNG. Uses macOS sips; anywhere else, or on any problem, the file is copied as it is.
 * It never makes a file bigger.
 */
export function optimizeForWeb(src, destDir, name, { max = 1600 } = {}) {
  const ext = path.extname(src).toLowerCase();
  fs.mkdirSync(destDir, { recursive: true });
  const plain = () => {
    const to = path.join(destDir, `${name}${ext}`);
    fs.copyFileSync(src, to);
    return path.basename(to);
  };
  if (process.platform !== 'darwin' || ext === '.gif') return plain();
  try {
    const info = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'hasAlpha', src], { encoding: 'utf8', timeout: 15000 });
    const w = Number(/pixelWidth: (\d+)/.exec(info)?.[1]);
    const h = Number(/pixelHeight: (\d+)/.exec(info)?.[1]);
    const alpha = /hasAlpha: yes/.test(info);
    if (!w || !h) return plain();
    const size = fs.statSync(src).size;
    const oversize = Math.max(w, h) > max;
    if (size <= 80 * 1024 && !oversize) return plain();
    const asJpeg = !alpha;
    const to = path.join(destDir, `${name}.${asJpeg ? 'jpg' : 'png'}`);
    const args = [...(asJpeg ? ['-s', 'format', 'jpeg', '-s', 'formatOptions', '78'] : []), ...(oversize ? ['-Z', String(max)] : [])];
    execFileSync('sips', [...args, src, '--out', to], { timeout: 20000, stdio: 'ignore' });
    if (fs.statSync(to).size >= size) {
      fs.rmSync(to, { force: true });
      return plain();
    }
    return path.basename(to);
  } catch {
    return plain();
  }
}
