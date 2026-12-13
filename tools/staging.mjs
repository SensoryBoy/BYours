import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  const uploading = args[0] === 'secret';
  const input = uploading ? readFileSync(0, 'utf8').trimEnd() : undefined;
  if (uploading && (input.length < 16 || /[\r\n]/.test(input))) {
    console.error('口令至少需要 16 个字符，且不能换行。未上传。');
    process.exitCode = 1;
    return;
  }
  const result = spawnSync(process.execPath, [
    join(tools, 'node_modules/wrangler/bin/wrangler.js'), ...args, '--config', config,
  ], {
    cwd: work, encoding: 'utf8', input, stdio: [uploading ? 'pipe' : 'inherit', capture ? 'pipe' : 'inherit', 'inherit'],
    env: {
      ...process.env, XDG_CONFIG_HOME: join(tools, 'config'),
      ...(args[0] === 'deploy' && process.platform === 'win32' && {
        NODE_OPTIONS: '--require "' + join(work, 'inspect-entry.cjs').replaceAll('\\', '/') + '"',
      }),
      WRANGLER_LOG_PATH: join(tools, 'logs'), WRANGLER_SEND_METRICS: 'false',
    },
  });
  if (uploading && result.status !== 0) {
    console.error('测试站口令上传失败，请查看上方的 Cloudflare 提示。');
    process.exitCode = 1;
    return;
  }
  if (result.status !== 0) throw new Error('测试站操作中止，请检查 Wrangler 登录和上方提示。');
  if (capture) return JSON.parse(result.stdout);
}

try {
  const settings = { name, compatibility_date: '2026-06-01', workers_dev: true };
  writeFileSync(config, JSON.stringify(settings));
  if (command === 'setup') {
    if (process.stdin.isTTY) {
      console.error('请双击版本目录中的 Setup-Staging.cmd，使用隐藏输入框设置口令。');
      process.exitCode = 1;
    } else {
      wrangler('secret', 'put', 'SETUP_CODE');
    }
  } else {
    if (command === 'init') wrangler('d1', 'create', name, '--no-update-config');
    const db = wrangler('d1', 'info', name, '--json');
    if (db.name !== name || !db.uuid) throw new Error('找不到独立测试库，已停止。');
    mkdirSync(join(work, 'assets'));
    for (const file of ['index.html', 'script.js', 'export.js', 'vault.js', 'atlas.js', 'album.js', 'timepages.js', 'travel.js', 'promises.js', 'letters.js', 'promises.css', 'letters.css', 'voice.js', 'conversation.js', 'album.css', 'timepages.css', 'travel.css', 'styles.css', 'diary.svg', 'diary.webmanifest']) {
      copyFileSync(join(root, 'frontend', file), join(work, 'assets', file));
    }
    appendFileSync(join(work, 'assets/styles.css'), '\n.brand::after { content: " · 测试站"; color: #884960; }\n');
    copyFileSync(join(root, 'server/schema.sql'), join(work, 'schema.sql'));
    const api = readFileSync(join(root, 'server/app.mjs'), 'utf8');
    const worker = readFileSync(join(root, 'server/staging.mjs'), 'utf8');
    writeFileSync(join(work, 'staging.mjs'), worker.replace("import { handleApi } from './app.mjs';", () => api));
    // Inspect the generated module in memory when esbuild cannot enumerate parent directories.
    const esbuild = join(tools, 'node_modules/esbuild');
    writeFileSync(join(work, 'inspect-entry.cjs'), `
      const id = require.resolve(${JSON.stringify(esbuild)});
      const engine = require(id);
      require.cache[id].exports = { ...engine, build(options) {
        const { entryPoints, ...rest } = options;
        if (options.bundle !== false || entryPoints?.length !== 1 ||
            entryPoints[0] !== require('node:path').join(__dirname, 'staging.mjs')) return engine.build(options);
        return engine.build({ ...rest, stdin: {
          sourcefile: 'staging.mjs', contents: require('node:fs').readFileSync(entryPoints[0], 'utf8')
        }});
      }};
    `);
    writeFileSync(config, JSON.stringify({
      ...settings, main: 'staging.mjs',
      assets: { directory: './assets', binding: 'ASSETS' },
      d1_databases: [{ binding: 'DB', database_name: name, database_id: db.uuid }],
    }));
    wrangler('d1', 'execute', 'DB', '--remote', '--yes', '--file', 'schema.sql');
    wrangler('deploy', '--no-bundle');
  }
} finally {
  rmSync(work, { recursive: true });
}
