import fs from 'node:fs';
import path from 'node:path';
const MAX_LOG = 50 * 1024 * 1024;
export function fileLog(dir) {
  const file = path.join(dir, 'events.jsonl');
  let size = 0; try { size = fs.statSync(file).size; } catch { /* aún no existe */ }
  return (e) => {
    const line = JSON.stringify(e) + '\n';
    if (size > MAX_LOG) { try { fs.renameSync(file, file + '.1'); size = 0; } catch { /* se reintenta */ } }
    size += line.length;
    fs.appendFile(file, line, () => {});
  };
}
