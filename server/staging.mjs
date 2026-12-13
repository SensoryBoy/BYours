import { handleApi } from './app.mjs';

export default {
  fetch(request, env) {
    if (!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    return handleApi(request, {
      DB: env.DB,
      SETUP_CODE: env.SETUP_CODE,
      ALLOW_SETUP: env.SETUP_CODE?.length >= 16 ? '1' : '0'
    });
  }
};
