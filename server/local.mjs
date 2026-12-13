import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { handleApi } from './app.mjs';
import { readFrontend, serveFrontend } from './build.mjs';

const { values } = parseArgs({
  options: {
    port: { type: 'string' },
    database: { type: 'string' },
    background: { type: 'string' },
  },
});
const port = Number(values.port ?? process.env.PORT ?? 4178);
const databasePath = values.database ?? fileURLToPath(new URL('../.data/diary.sqlite', import.meta.url));
if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true });

const sqlite = new DatabaseSync(databasePath);
const version = sqlite.prepare('PRAGMA user_version').get().user_version;
if (version < 5) {
  const files = version === 0 ? ['schema.sql'] : ['permissions.sql', 'travel.sql', 'interaction.sql', 'promises.sql'].slice(version - 1);
  const schema = files.map(file => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n');
  sqlite.exec(`BEGIN; ${schema} PRAGMA user_version = 5; COMMIT;`);
}

const executeStatement = Symbol('execute statement');
const DB = {
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    const bind = (...parameters) => {
      function run() {
        const { changes, lastInsertRowid } = statement.run(...parameters);
        return { success: true, meta: { changes, last_row_id: lastInsertRowid } };
      }
      return {
        bind,
        first: async column => {
          const row = statement.get(...parameters);
          return (column === undefined ? row : row?.[column]) ?? null;
        },
        all: async () => ({ success: true, results: statement.all(...parameters) }),
        run: async () => run(),
        [executeStatement]: run,
      };
    };
    return bind();
  },
  async batch(statements) {
    sqlite.exec('BEGIN');
    try {
      const results = statements.map(statement => statement[executeStatement]());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
};
const assets = readFrontend();
const env = { DB, ALLOW_SETUP: '1' };
if (values.background) {
  const types = new Map([
    ['.jpg', 'jpeg'], ['.jpeg', 'jpeg'], ['.png', 'png'],
    ['.webp', 'webp'], ['.gif', 'gif'],
  ]);
  const type = types.get(extname(values.background).toLowerCase());
  if (!type) throw new Error('Background must be a JPEG, PNG, WebP or GIF.');
  env.INITIAL_BACKGROUND = `data:image/${type};base64,${readFileSync(values.background, 'base64')}`;
}

const server = createServer(async (incoming, outgoing) => {
  try {
    const host = incoming.headers.host;
    const localPort = server.address().port;
    if (host !== `127.0.0.1:${localPort}` && host !== `localhost:${localPort}`) {
      outgoing.writeHead(400).end('Invalid host');
      return;
    }
    const method = incoming.method;
    const body = method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(incoming);
    const request = new Request(`http://${host}${incoming.url}`, {
      method,
      headers: incoming.headers,
      ...(body && { body, duplex: 'half' }),
    });
    const response = new URL(request.url).pathname.startsWith('/api/')
      ? await handleApi(request, env)
      : serveFrontend(assets, request);

    for (const [name, value] of response.headers) {
      if (name !== 'set-cookie') outgoing.setHeader(name, value);
    }
    const cookies = response.headers.getSetCookie();
    if (cookies.length) outgoing.setHeader('Set-Cookie', cookies);
    outgoing.statusCode = response.status;
    if (response.body) await pipeline(Readable.fromWeb(response.body), outgoing);
    else outgoing.end();
  } catch (error) {
    console.error(`Local request failed (${error.name})`);
    if (outgoing.headersSent) outgoing.destroy();
    else outgoing.writeHead(500).end('Internal server error');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`恋爱日记手册 http://127.0.0.1:${server.address().port}/`);
});
