// 生成 DeepSeek Harness 应用图标：蓝色渐变圆角方块 + 白色蓝鲸（DeepSeek 品牌意象）。
// SVG -> 多尺寸 PNG -> 多条目 ICO（PNG 内嵌，Vista+ 全尺寸支持）。
const fs = require('fs');
const path = require('path');
const sharp = require('C:/Users/GuRan/AppData/Local/npm-cache/_npx/1e7f6d9597241db0/node_modules/sharp');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#5b7cff"/>
      <stop offset="1" stop-color="#2f50e6"/>
    </linearGradient>
    <linearGradient id="whale" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#dbe6ff"/>
    </linearGradient>
  </defs>
  <rect x="6" y="6" width="244" height="244" rx="58" fill="url(#bg)"/>
  <rect x="6" y="6" width="244" height="244" rx="58" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="5"/>
  <!-- 鲸鱼身体（头左尾右） -->
  <path fill="url(#whale)" d="M 60 140
    C 60 108, 86 90, 114 92
    C 144 94, 172 104, 192 114
    C 206 122, 220 116, 232 106
    C 228 122, 222 130, 210 134
    C 224 140, 232 152, 230 164
    C 218 158, 206 154, 196 158
    C 178 172, 146 180, 114 178
    C 84 176, 60 166, 60 140 Z"/>
  <!-- 背鳍 -->
  <path fill="url(#whale)" d="M 160 96 C 168 74, 184 64, 190 66 C 192 72, 184 88, 170 100 Z"/>
  <!-- 眼睛 -->
  <circle cx="92" cy="122" r="7" fill="#2f50e6"/>
  <circle cx="94" cy="120" r="2.6" fill="#ffffff"/>
  <!-- 腹部线 -->
  <path d="M 68 152 C 86 168, 114 172, 138 168" stroke="rgba(47,80,230,0.30)" stroke-width="5" stroke-linecap="round" fill="none"/>
  <!-- 喷水 -->
  <path d="M 92 88 C 88 72, 96 62, 90 48" stroke="#c9d6ff" stroke-width="6" stroke-linecap="round" fill="none"/>
  <path d="M 104 90 C 110 74, 102 64, 110 50" stroke="#c9d6ff" stroke-width="6" stroke-linecap="round" fill="none"/>
</svg>`;

const SIZES = [16, 24, 32, 48, 64, 128, 256];

async function main() {
  const pngs = [];
  const base = await sharp(Buffer.from(svg)).resize(256, 256).png().toBuffer();
  for (const size of SIZES) {
    const buf = size === 256 ? base : await sharp(base).resize(size, size).png().toBuffer();
    pngs.push({ size, buf });
  }
  // 打包 ICO：header + N 个 entry + PNG 数据
  const count = pngs.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);   // reserved
  header.writeUInt16LE(1, 2);   // type: icon
  header.writeUInt16LE(count, 4);
  let offset = 6 + 16 * count;
  const entries = [];
  for (const { size, buf } of pngs) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;  // width (0 = 256)
    e[1] = size >= 256 ? 0 : size;  // height
    e[2] = 0;                        // palette
    e[3] = 0;                        // reserved
    e.writeUInt16LE(1, 4);           // planes
    e.writeUInt16LE(32, 6);          // bpp
    e.writeUInt32LE(buf.length, 8);  // size
    e.writeUInt32LE(offset, 12);     // offset
    offset += buf.length;
    entries.push(e);
  }
  const ico = Buffer.concat([header, ...entries, ...pngs.map(p => p.buf)]);
  fs.mkdirSync(path.join(__dirname, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, 'assets', 'deepseek-harness.ico'), ico);
  console.log('icon written:', ico.length, 'bytes, sizes:', SIZES.join(','));
}

main().catch((e) => { console.error('icon failed:', e.message); process.exit(1); });
