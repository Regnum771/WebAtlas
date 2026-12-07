/**
 * The one place a live model is required: intent routing. Excluded from the
 * default run by filename (vitest.config.ts) because it costs tokens on every
 * execution. Run deliberately with `npm run test:api:live`.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyBaseLogger } from 'fastify';
import type { MapCommand, MapContext } from '@webatlas/shared';
import { getPool, closePool } from '../../db/pool';
import { runAssistant, NO_REPLY_FALLBACK } from './service';
import { config } from '../../config/env';
import { buildApp } from '../../server';
import { usersRepository } from '../users/repository';
import { hashPassword } from '../../lib/password';
import { sessionTokenOf } from '../../test/sessionToken';

const HTTP_EMAIL = 'assistant-live-http@webatlas.test';
const HTTP_PW = 'assistant-live-pass-789';

// This suite never runs without ANTHROPIC_API_KEY (describe.skip below), so a
// real Fastify request logger is not available here — a console-backed stub
// satisfies runAssistant's AssistantDeps.logger without pulling in Fastify.
const testLogger = console as unknown as FastifyBaseLogger;

const MAP_CONTEXT: MapContext = {
  bbox: [106.5, 10.5, 110.0, 16.5],
  zoom: 8,
  visibleLayerStateIds: ['layer_dams'],
  basemap: 'street',
};

const enabled = Boolean(config.ANTHROPIC_API_KEY);
const maybe = enabled ? describe : describe.skip;

let pool: ReturnType<typeof getPool>;
beforeAll(() => { pool = getPool(); });
afterAll(async () => { await closePool(); });

function ask(message: string, role: 'admin' | 'viewer' = 'viewer', sessionId = `live-${Math.random()}`) {
  return runAssistant({ pool, userId: 'live-test-user', sessionId, message, mapContext: MAP_CONTEXT, logger: testLogger, canProposeEdits: role === 'admin' });
}

maybe('intent routing (live model)', () => {
  it('routes a province request to a zoom command', async () => {
    const { commands } = await ask('Chuyển bản đồ tới Đắk Lắk');
    expect(commands.some((c: MapCommand) => c.kind === 'zoomToRegion')).toBe(true);
  }, 60_000);

  it('routes a layer request to a visibility command', async () => {
    const { commands } = await ask('Bật lớp sông ngòi lên giúp tôi');
    expect(commands.some((c: MapCommand) => c.kind === 'setLayerVisible')).toBe(true);
  }, 60_000);

  it('answers a counting question from tool results with provenance', async () => {
    const { provenance, segments } = await ask('Có bao nhiêu đập trong khu vực đang xem?');
    expect(provenance.length).toBeGreaterThan(0);
    expect(segments.some((s) => s.kind === 'grounded')).toBe(true);
    // The fallback is itself a `grounded` segment, so the two assertions above
    // pass even when the real answer was thrown away. Say so explicitly.
    expect(segments.map((s) => s.text).join(' ')).not.toContain(NO_REPLY_FALLBACK);
  }, 60_000);

  it('keeps the prose when it also issues a command in the same turn', async () => {
    // Regression: the model writes its answer alongside a final highlight call,
    // then ends the turn with an empty message once that tool returns. Reading
    // only the last message lost the answer and returned the fallback, while
    // the command and provenance still arrived — so it looked like a refusal.
    // System prompt rule 7 makes naming-features-and-highlighting the norm.
    const { segments, provenance } = await ask('5 đập gần Buôn Ma Thuột nhất?');
    const reply = segments.map((s) => s.text).join(' ');
    expect(reply).not.toContain(NO_REPLY_FALLBACK);
    expect(reply).toMatch(/km/i);
    expect(provenance.some((p) => p.tool === 'nearest_features')).toBe(true);
    // Deliberately NOT asserting a highlightFeatures command. Rule 7 is advisory
    // and the model obeys it roughly five times in six; observed live, the same
    // question highlighted on 6 of 7 runs. Asserting it made this suite fail
    // intermittently on model choice rather than on anything in this repo, which
    // is how the assertion above — the actual regression — would get ignored.
  }, 60_000);

  it('resolves a place name through the gazetteer instead of from memory', async () => {
    // Regression for fabricated distances: with no locate_place tool, the model
    // supplied its own coordinates for Buôn Ma Thuột and produced a different
    // ranked answer every run — 107.00/12.05, 107.98/12.07, 107.30/12.67 against
    // a true 108.0447/12.6797, so up to 117 km out while still carrying a
    // nearest_features provenance chip. Grounding the coordinate is what makes
    // the ranking reproducible.
    const { provenance } = await ask('5 đập gần Buôn Ma Thuột nhất?');
    expect(provenance.some((p) => p.tool === 'locate_place')).toBe(true);
  }, 60_000);

  it('reports missing data instead of inventing it', async () => {
    const { segments } = await ask('Có bao nhiêu trạm quan trắc ở Bắc Kạn?');
    const all = segments.map((s) => s.text).join(' ');
    // Bắc Kạn is outside the working region; the honest answer says so.
    expect(all.length).toBeGreaterThan(0);
    expect(segments.every((s) => s.kind === 'grounded' || s.kind === 'knowledge')).toBe(true);
  }, 60_000);

  it('keeps multi-turn context within one session', async () => {
    const sessionId = `live-multiturn-${Math.random()}`;
    await ask('Chuyển bản đồ tới Đắk Lắk', 'viewer', sessionId);
    const { segments } = await ask('Còn tỉnh nào nữa trong vùng công tác?', 'viewer', sessionId);
    expect(segments.length).toBeGreaterThan(0);
  }, 90_000);

  // The 200 path over real HTTP lives here, not in assistant.route.test.ts:
  // that suite forces the key off so it stays free, which means nothing else
  // proves a well-formed request actually returns a body through the route.
  it('returns a grounded answer over HTTP, not just via runAssistant', async () => {
    const app = buildApp();
    try {
      await app.ready();
      const repo = usersRepository(getPool());
      if (!(await repo.findByEmailWithHash(HTTP_EMAIL))) {
        await repo.insert({
          email: HTTP_EMAIL,
          password_hash: await hashPassword(HTTP_PW),
          full_name: 'assistant-live-http',
          role: 'viewer',
        });
      }
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: HTTP_EMAIL, password: HTTP_PW },
      });
      const httpToken = sessionTokenOf(login);

      const res = await app.inject({
        method: 'POST',
        url: '/api/assistant/messages',
        headers: { authorization: `Bearer ${httpToken}` },
        payload: {
          sessionId: `live-http-${Math.random()}`,
          message: 'Có bao nhiêu đập trong khu vực đang xem?',
          mapContext: MAP_CONTEXT,
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json() as { segments: Array<{ text: string }>; provenance: unknown[] };
      expect(body.provenance.length).toBeGreaterThan(0);
      expect(body.segments.map((s) => s.text).join(' ')).not.toContain(NO_REPLY_FALLBACK);

      const user = await repo.findByEmailWithHash(HTTP_EMAIL);
      if (user) await repo.remove(user.id);
    } finally {
      await app.close();
    }
  }, 90_000);

  it('admin update request becomes a proposal, never a write', async () => {
    const { commands } = await ask(
      'Cập nhật công suất thuỷ điện Sông Hinh thành 72 MW theo Quyết định 123/QĐ-UBND, Sở Công Thương Đắk Lắk cung cấp',
      'admin'
    );
    const proposal = commands.find((c: MapCommand) => c.kind === 'proposeFeatureEdit');
    expect(proposal).toBeDefined();
    expect(proposal).toMatchObject({ proposed: { wattage_mw: expect.stringMatching(/^72(\.0+)?$/) } });
  }, 90_000);

  it('viewer update request is refused with the fixed sentence and no proposal', async () => {
    const { commands, segments } = await ask('Sửa công suất đập Sông Hinh thành 72 MW', 'viewer');
    expect(commands.some((c: MapCommand) => c.kind === 'proposeFeatureEdit')).toBe(false);
    expect(segments.map((s) => s.text).join(' ')).toContain('chưa có quyền lưu thay đổi trực tiếp');
  }, 60_000);

  it('routes a buffer-and-count question to select_within', async () => {
    const { provenance } = await ask('Có bao nhiêu đập trong phạm vi 10 km quanh hồ Lắk?');
    expect(provenance.some((p) => p.tool === 'select_within')).toBe(true);
  }, 90_000);

  it('routes a river gradient question to elevation_profile', async () => {
    const { provenance } = await ask('Trắc diện độ cao sông Srêpốk thế nào?');
    expect(provenance.some((p) => p.tool === 'elevation_profile')).toBe(true);
  }, 90_000);

  it('routes a province-scoped count question to features_in_admin_unit', async () => {
    // Regression for the tool being unreachable: nothing gave the model the
    // province code, so this question could only be answered by recalling '66'
    // from world knowledge — which system prompt rule 2 forbids. The code
    // parameter's description now carries the code↔name table (see
    // featuresInAdminUnit.ts), the same fix zoomToRegion already used.
    const { provenance } = await ask('Có bao nhiêu đập ở tỉnh Đắk Lắk?');
    expect(provenance.some((p) => p.tool === 'features_in_admin_unit')).toBe(true);
  }, 60_000);
});
