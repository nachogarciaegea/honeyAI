// Empaqueta src/ como un .tgz de npm para que los agentes se instalen desde la propia nube:
//   npx -y https://tu-nube/agent.tgz http://127.0.0.1:3000
import fs from 'node:fs';
import zlib from 'node:zlib';
const root = new URL('../', import.meta.url);

export function packAgent() {
  const files = ['package.json', ...fs.readdirSync(new URL('src/', root)).map((f) => 'src/' + f)], out = [];
  for (const f of files) {
    const data = fs.readFileSync(new URL(f, root)), h = Buffer.alloc(512);
    h.write('package/' + f, 0); h.write(f === 'src/index.js' ? '0000755\0' : '0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(data.length.toString(8).padStart(11, '0') + '\0', 124); h.write('00000000000\0', 136); h.write(' '.repeat(8), 148); h.write('0', 156); h.write('ustar\x0000', 257);
    h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    out.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return zlib.gzipSync(Buffer.concat([...out, Buffer.alloc(1024)]));
}
