import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, renameSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const tools = join(tmpdir(), 'diary-cf-tools');
const directory = join(root, 'backups');
const [command, input, ...extra] = process.argv.slice(2);
const usage = `在项目目录运行
  node tools/backup.mjs local [源库路径]           备份本地日记库
  node tools/backup.mjs restore-local "备份.sqlite"  恢复到新文件
  node tools/backup.mjs d1                         发布前导出线上 DB
  node tools/backup.mjs restore-d1 "备份.sql"       创建新 D1 并导入
D1 需要已登录的项目 Wrangler。恢复不会切换网站绑定。
备份在项目 backups 目录下，含明文私密数据，请妥善保管并另存到安全位置。
仅恢复自己信任的备份。云盘中的照片文件需单独备份。`;

function wrangler(...args) {
  const result = spawnSync(process.execPath, [
    join(tools, 'node_modules/wrangler/bin/wrangler.js'), 'd1', ...args,
  ], {
    cwd: root, stdio: 'ignore', windowsHide: true,
    env: {
      ...process.env,
      XDG_CONFIG_HOME: join(tools, 'config'),
      WRANGLER_LOG_PATH: join(tools, 'logs'),
      WRANGLER_SEND_METRICS: 'false',
    },
  });
  if (result.status !== 0) throw new Error('Wrangler ' + args[0]);
}

async function run() {
  if (extra.length || !(
    command === 'local' ||
    (command === 'd1' && !input) ||
    (command === 'restore-d1' && input?.endsWith('.sql')) ||
    (command === 'restore-local' && input?.endsWith('.sqlite'))
  )) {
    console.log(usage);
    if (command && command !== '--help') process.exitCode = 1;
    return;
  }

  if (command === 'restore-d1') {
    const source = resolve(input);
    const file = statSync(source);
    if (!file.isFile() || !file.size) throw new Error('SQL');
    const name = 'byours-restore-' + randomUUID();
    wrangler('create', name, '--no-update-config');
    console.log('已创建独立 D1 库', name);
    wrangler('execute', name, '--remote', '--yes', '--file', source);
    console.log('已导入新库，网站仍使用原库。');
    return;
  }

  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const folder = mkdtempSync(join(directory, command + '-' + Date.now() + '-'));
  const target = join(folder, command === 'd1' ? 'diary.sql' : 'diary.sqlite');
  const partial = target + '.partial';
  if (command === 'd1') {
    wrangler('export', 'DB', '--remote', '--output', partial);
  } else {
    const db = new DatabaseSync(input || join(root, '.data/diary.sqlite'), { readOnly: true });
    try {
      await backup(db, partial);
    } finally {
      db.close();
    }
  }
  renameSync(partial, target);
  console.log(command === 'restore-local' ? '恢复完成，新文件位于' : '备份完成', target);
}

run().catch(() => {
  console.error('操作未完成。请检查源文件、目录权限或 Wrangler 登录状态。');
  process.exitCode = 1;
});
