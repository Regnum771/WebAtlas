import Fastify, { type FastifyInstance } from 'fastify';
import errorHandler from './plugins/errorHandler';
import security from './plugins/security';
import dbPlugin from './plugins/db';
import authentication from './plugins/authentication';
import authRoutes from './modules/auth/routes';
import usersRoutes from './modules/users/routes';
import accessGroupsRoutes from './modules/access-groups/routes';
import layersRoutes from './modules/layers/routes';
import searchRoutes from './modules/search/routes';
import geometryRoutes from './modules/geometry/routes';
import adminUnitsRoutes from './modules/admin-units/routes';
import dictionaryRoutes from './modules/dictionary/routes';
import referenceRoutes from './modules/reference/routes';
import elevationRoutes from './modules/elevation/routes';
import analysisRoutes from './modules/analysis/routes';
import tilesRoutes from './modules/tiles/routes';
import roiRoutes from './modules/roi/routes';
import assistantRoutes from './modules/assistant/routes';
import { closeAssistantPool } from './modules/assistant/sql/pool';
import { closeAnalysisPool } from './modules/analysis/pool';
import scenariosRoutes from './modules/scenarios/routes';
import workspaceRoutes from './modules/workspace/routes';
import platformRoutes from './modules/platform/routes';
import multipart from '@fastify/multipart';
import { MAX_UPLOAD_BYTES } from './modules/workspace/uploads';
import catalogueRoutes from './modules/catalogue/routes';
import { TIMESERIES_MAX_BYTES } from './modules/catalogue/uploads';
import { config } from './config/env';

export function buildApp(): FastifyInstance {
  const app = Fastify({
    logger: { level: process.env.NODE_ENV === 'test' ? 'silent' : 'info' },
    genReqId: () => crypto.randomUUID(),
    // req.ip (the rate limit's key, the logs) from X-Forwarded-For, for the trusted hops only.
    trustProxy: config.TRUST_PROXY ?? false,
  });

  app.register(errorHandler);
  app.register(security);
  app.register(dbPlugin);
  app.register(authentication);

  // Register the health route inside a child plugin so it loads after the
  // security plugin has resolved; this ensures the global @fastify/rate-limit
  // hook (added asynchronously by `security`) applies to it.
  app.register(async (child) => {
    child.get('/health', async () => ({ status: 'ok' }));
  });

  app.register(authRoutes, { prefix: '/api/auth' });
  app.register(usersRoutes, { prefix: '/api/users' });
  app.register(accessGroupsRoutes, { prefix: '/api/access-groups' });
  app.register(layersRoutes, { prefix: '/api' });
  app.register(searchRoutes, { prefix: '/api' });
  app.register(geometryRoutes, { prefix: '/api' });
  app.register(adminUnitsRoutes, { prefix: '/api' });
  app.register(dictionaryRoutes, { prefix: '/api' });
  app.register(referenceRoutes, { prefix: '/api' });
  app.register(elevationRoutes, { prefix: '/api' });
  app.register(tilesRoutes, { prefix: '/api' });
  app.register(analysisRoutes, { prefix: '/api' });
  app.register(roiRoutes, { prefix: '/api' });
  app.register(assistantRoutes, { prefix: '/api' });
  app.register(scenariosRoutes, { prefix: '/api' });
  app.register(platformRoutes, { prefix: '/api' });
  // Multipart is parsed for the workspace routes only (uploads), inside their own scope. The
  // file limit is one byte over the per-file maximum so that a file over it is seen as too large
  // (uploads.ts) rather than silently truncated at exactly the maximum. POST /uploads reads one
  // part, the file, and no text field; req.file() buffers every text field ahead of the file, so
  // none is allowed (fields: 0, fieldSize as a backstop) and at most two parts are parsed (the
  // file, plus room for one stray part to be refused or ignored rather than buffered). A text
  // field before the file fails with FST_FIELDS_LIMIT (plugins/errorHandler.ts: 413).
  app.register(async (workspace) => {
    await workspace.register(multipart, {
      limits: { fileSize: MAX_UPLOAD_BYTES + 1, files: 1, fields: 0, fieldSize: 1024, parts: 2 },
    });
    await workspace.register(workspaceRoutes);
  }, { prefix: '/api/workspace' });

  // The catalogue: time-series uploads up to 2 GiB, in their own multipart scope (same one-part
  // rules as the workspace uploads above).
  app.register(async (catalogue) => {
    await catalogue.register(multipart, {
      limits: { fileSize: TIMESERIES_MAX_BYTES + 1, files: 1, fields: 0, fieldSize: 1024, parts: 2 },
    });
    await catalogue.register(catalogueRoutes);
  }, { prefix: '/api/catalogue' });

  // The assistant's read-only pool is a SEPARATE pg.Pool from app.pg (deliberately
  // — see modules/assistant/sql/pool.ts), so plugins/db.ts's onClose hook does not
  // cover it. Without this, once a run_sql call has lazily created the pool, a
  // graceful shutdown closes app.pg and leaves these connections open until the
  // process exits.
  app.addHook('onClose', async () => {
    await closeAssistantPool();
  });

  // Same reasoning as closeAssistantPool above: modules/analysis/pool.ts is a
  // SEPARATE pg.Pool from app.pg (deliberately, to bound analysis concurrency —
  // see that file), so plugins/db.ts's onClose hook does not cover it.
  app.addHook('onClose', async () => {
    await closeAnalysisPool();
  });

  return app;
}
