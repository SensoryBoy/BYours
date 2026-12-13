import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const command = process.argv[2];
if (!['init', 'deploy', 'setup'].includes(command) || process.argv.length !== 3) {
  console.log('首次创建测试站用 node tools/staging.mjs init，更新用 deploy，设置测试站创建口令用 setup。');
  process.exit(1);
}

const name = 'byours-staging';
const root = fileURLToPath(new URL('../', import.meta.url));
const tools = join(tmpdir(), 'diary-cf-tools');
const work = mkdtempSync(join(tmpdir(), 'byours-staging-'));
const config = join(work, 'wrangler.json');

function wrangler(...args) {
  const capture = args.includes('--json');
  const result = spawnSync(process.execPath, [
    join(tools, 'node_modules/wrangler/bin/wrangler.js'), ...args, '--config', config,
  ], {
    cwd: work, encoding: 'utf8', stdio: ['inherit', capture ? 'pipe' : 'inherit', 'inherit'],
    env: {
      ...process.env, XDG_CONFIG_HOME: join(tools, 'config'),
      WRANGLER_LOG_PATH: join(tools, 'logs'), WRANGLER_SEND_METRICS: 'false',
    },
  });
  if (result.status !== 0) throw new Error('测试站操作中止，请检查 Wrangler 登录和上方提示。');
  if (capture) return JSON.parse(result.stdout);
}

try {
  const settings = { name, compatibility_date: '2026-06-01', workers_dev: true };
  writeFileSync(config, JSON.stringify(settings));
  if (command === 'setup') {
    console.log('请在 Wrangler 的隐藏输入框输入至少 16 位的独立测试口令。');
    wrangler('secret', 'put', 'SETUP_CODE');
  } else {
    if (command === 'init') wrangler('d1', 'create', name, '--no-update-config');
    const db = wrangler('d1', 'info', name, '--json');
    if (db.name !== name || !db.uuid) throw new Error('找不到独立测试库，已停止。');
    mkdirSync(join(work, 'assets'));
    for (const file of ['index.html', 'script.js', 'export.js', 'styles.css', 'diary.svg', 'diary.webmanifest']) {
      copyFileSync(join(root, 'frontend', file), join(work, 'assets', file));
    }
    appendFileSync(join(work, 'assets/styles.css'), '\n.brand::after { content: " · 测试站"; color: #884960; }\n');
    for (const file of ['app.mjs', 'staging.mjs', 'schema.sql']) {
      copyFileSync(join(root, 'server', file), join(work, file));
    }
    writeFileSync(config, JSON.stringify({
      ...settings, main: 'staging.mjs',
      assets: { directory: './assets', binding: 'ASSETS' },
      d1_databases: [{ binding: 'DB', database_name: name, database_id: db.uuid }],
    }));
    wrangler('d1', 'execute', 'DB', '--remote', '--yes', '--file', 'schema.sql');
    wrangler('deploy');
  }
} finally {
  rmSync(work, { recursive: true });
}
