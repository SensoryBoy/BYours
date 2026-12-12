import { handleApi } from './app.mjs';
import * as drive from './drive.mjs';
import * as media from './media.mjs';

export default {
  async fetch(request, env, context) {
    if (new URL(request.url).pathname.startsWith('/api/')) {
      return handleApi(request, {
        ...env, drive, media,
        ALLOW_SETUP: env.SETUP_CODE?.length >= 16 ? '1' : '0',
        waitUntil: task => context.waitUntil(task)
      });
    }
    return env.ASSETS.fetch(request);
  }
};
