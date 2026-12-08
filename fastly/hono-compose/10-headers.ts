// Adds the headers that frontend client extensions need when DXP loads them
// from another origin:
//
// - Access-Control-Allow-Origin: ES module scripts (customElement with
//   useESM: true) and web fonts are fetched in CORS mode, so the browser
//   blocks them without this header. Classic scripts and stylesheets do not
//   need it.
// - Cache-Control: file names are stable (no content hash), so browsers may
//   keep a file for a short time only. publish-content purges the Fastly cache
//   on every publish.
import { definePlugin } from '@fastly/compute-js-static-publish/hono';
import { cors } from 'hono/cors';

export default definePlugin((app, options?: { maxAge?: number }) => {
  app.use('*', cors({ allowMethods: ['GET', 'HEAD', 'OPTIONS'], origin: '*' }));

  app.use('*', async (c, next) => {
    await next();

    if (c.res.status === 200 && !c.res.headers.has('cache-control')) {
      c.header('cache-control', `public, max-age=${options?.maxAge ?? 300}`);
    }
  });
});
