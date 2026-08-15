// 把 D 盘 dsh 服务打包成单个 zip（store 模式：创建快、运行时解压快；压缩交给安装包 LZMA）
// 用法：node pack-dsh.cjs [源目录] [输出zip]
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const SRC = process.argv[2] || 'D:/DeepSeekHarness/dsh';
const OUT = process.argv[3] || path.join(__dirname, 'dist', 'dsh-bundle.zip');

async function main() {
  if (!fs.existsSync(SRC)) { console.error('source missing:', SRC); process.exit(1); }
  const t0 = Date.now();
  const zip = new AdmZip();
  zip.addLocalFolder(SRC, ''); // store 压缩：所有条目直接入库
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  zip.writeZip(OUT);
  const size = fs.statSync(OUT).size;
  console.log('zip written:', OUT, (size / 1048576).toFixed(1) + ' MB', 'in', ((Date.now() - t0) / 1000).toFixed(0) + 's');
}

main().catch((e) => { console.error('pack failed:', e.message); process.exit(1); });
