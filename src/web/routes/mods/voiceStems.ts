/**
 * Separation of original takes, and every stage of a take, for the browser.
 *
 *   POST /api/mods/:id/voice/separate              start `voice-separate` for the mod
 *   GET  /api/mods/:id/voice/separate              the running one, if any
 *   POST /api/mods/:id/voice/separate/stop         stop it
 *   GET  /api/voice-separate-jobs/:jobId           its progress
 *   GET  /api/mods/:id/voice/stages/:lineKey/:variant
 *        what exists for one take: the separation (speakers, flags) and the take's stages
 *   GET  /api/mods/:id/voice/stage-audio/:lineKey/:variant/:stage
 *        one of them as FLAC: `main`, `speaker` (with `speaker=<id>`), `background`,
 *        `fish`, `effect`, `placed`, `final`
 *
 * The original itself is `/voice/audio/…`, the conversion into a designed voice
 * `/designed-voices/clip/…`.
 */
import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { CONFIG } from '../../../config';
import type { Tx } from '../../../db';
import { voiceStemFile } from '../../../modStorage';
import { readVoiceStems, type VoiceStems } from '../../../voice/stems/manifest';
import { sourceSha1Of } from '../../../voice/stems/cleanVoice';
import {
  listTakeStages,
  readTakeStagesMeta,
  TAKE_STAGES,
  takeStageFile,
  takeStagesDir,
  type TakeStage,
} from '../../../voice/stems/takeStages';
import { isVoiceFormidKey } from '../../../voice/voiceFormidKey';
import { normalizeVoiceOrigin } from '../../../voice/voiceOrigin';
import {
  listRunningJobSnapshotsForMod,
  readJobStatus,
  stopJobForMod,
} from '../../../../worker/src/api/jobStatus';
import { startBackgroundJob } from '../../../../worker/src/api/startBackgroundJob';
import { loadModVoiceMeta, resolveVoiceEntry } from '../../voice/preview/previewWav';
import { parseRouteId } from '../parseRouteId';

type LineParams = { id: string; lineKey: string; variant: string };
type LineQuery = { speakerKey?: string; originPlugin?: string; targetLang?: string };

const THEN = ['generate', 'convert', 'convert-generate'] as const;
type Then = (typeof THEN)[number];

type ResolvedLine =
  | { ok: false; error: string; status: number }
  | { ok: true; stems: VoiceStems | null; stagesDir: string };

/** The line's original take, its separation and the folder of its take's stages. */
const resolveLine = async (db: Tx, params: LineParams, query: LineQuery): Promise<ResolvedLine> => {
  const modId = parseRouteId(params.id);
  const lineKey = params.lineKey.trim();
  const variant = Number.parseInt(params.variant, 10);
  if (modId === null || !isVoiceFormidKey(lineKey) || !Number.isInteger(variant) || variant < 1) {
    return { ok: false, error: 'Invalid line', status: 400 };
  }
  const meta = await loadModVoiceMeta(db, modId);
  if (!meta.ok) return { ok: false, error: meta.message, status: 404 };
  const tgtLang = query.targetLang?.trim().toLowerCase() || CONFIG.defaultTgtLang;
  const resolved = await resolveVoiceEntry(
    db,
    modId,
    meta,
    lineKey,
    variant,
    query.speakerKey?.trim() || undefined,
    normalizeVoiceOrigin(query.originPlugin) || undefined,
  );
  if (!resolved.ok || !fs.existsSync(resolved.entry.absolutePath)) {
    return { ok: false, error: 'Voice line not found', status: 404 };
  }
  const stems = readVoiceStems(await sourceSha1Of(resolved.entry.absolutePath));
  const stagesDir = takeStagesDir(modId, tgtLang, meta.voice.localizedTakeRelPath(resolved.entry));
  return { ok: true, stems, stagesDir };
};

export const registerVoiceStemRoutes = async (app: FastifyInstance, db: Tx): Promise<void> => {
  app.post<{
    Params: { id: string };
    Body: { targetLang?: string; srcLang?: string; speakerKey?: string; then?: Then };
  }>('/api/mods/:id/voice/separate', async (req, reply) => {
    const modId = parseRouteId(req.params.id);
    if (modId === null) return reply.code(400).send({ error: 'Invalid mod id' });
    const { rows } = await db.query<{ name: string; game: string }>(
      `SELECT name, game FROM mods WHERE id = $1`,
      [modId],
    );
    const mod = rows[0];
    if (!mod) return reply.code(404).send({ error: 'Mod not found' });
    const running = (await listRunningJobSnapshotsForMod(['voice-separate'], modId))[0];
    if (running) {
      return reply.code(409).send({ error: `Separation already running (job #${running.jobId})` });
    }
    const then = req.body?.then;
    if (then !== undefined && !THEN.includes(then)) {
      return reply.code(400).send({ error: `then: one of ${THEN.join(', ')}` });
    }
    const targetLang = req.body?.targetLang?.trim() || CONFIG.defaultTgtLang;
    const speakerKey = req.body?.speakerKey?.trim() || undefined;
    const common = {
      game: mod.game,
      targetLang,
      modName: mod.name,
      ...(speakerKey ? { speakerKey } : {}),
    };
    const generate = {
      ...common,
      srcLang: req.body?.srcLang?.trim() || CONFIG.defaultSrcLang,
      scope: 'missing',
    };
    const next =
      then === 'generate'
        ? { kind: 'voice-generate' as const, params: generate }
        : then
          ? {
              kind: 'voice-convert' as const,
              params: {
                ...common,
                ...(then === 'convert-generate' ? { thenGenerate: generate } : {}),
              },
            }
          : undefined;
    const jobId = await startBackgroundJob(
      { kind: 'voice-separate', modId, params: { ...common, ...(next ? { then: next } : {}) } },
      { speakerKey: speakerKey ?? null, result: null },
    );
    return reply.send({ jobId });
  });

  app.get<{ Params: { id: string } }>('/api/mods/:id/voice/separate', async (req, reply) => {
    const modId = parseRouteId(req.params.id);
    if (modId === null) return reply.code(400).send({ error: 'Invalid mod id' });
    const running = (await listRunningJobSnapshotsForMod(['voice-separate'], modId))[0];
    return reply.send({ jobId: running?.jobId ?? null });
  });

  app.post<{ Params: { id: string } }>('/api/mods/:id/voice/separate/stop', async (req, reply) => {
    const modId = parseRouteId(req.params.id);
    if (modId === null) return reply.code(400).send({ error: 'Invalid mod id' });
    if (!(await stopJobForMod(['voice-separate'], modId))) {
      return reply.code(404).send({ error: 'Running separation not found' });
    }
    return reply.send({ ok: true });
  });

  app.get<{ Params: { jobId: string } }>('/api/voice-separate-jobs/:jobId', async (req, reply) => {
    const jobId = parseRouteId(req.params.jobId);
    if (jobId === null) return reply.code(400).send({ error: 'Invalid jobId' });
    const job = await readJobStatus(jobId, ['voice-separate']);
    if (!job) return reply.code(404).send({ error: 'Job not found' });
    return reply.send(job);
  });

  app.get<{ Params: LineParams; Querystring: LineQuery }>(
    '/api/mods/:id/voice/stages/:lineKey/:variant',
    async (req, reply) => {
      const line = await resolveLine(db, req.params, req.query);
      if (!line.ok) return reply.code(line.status).send({ error: line.error });
      const { stems, stagesDir } = line;
      const mix = readTakeStagesMeta(stagesDir);
      return reply.send({
        separated: !!stems,
        speakers:
          stems?.speakers.map((speaker) => ({
            id: speaker.id,
            main: speaker.id === stems.mainSpeaker,
            text: speaker.text,
            speechSec: speaker.speechSec,
          })) ?? [],
        mainSpeaker: stems?.mainSpeaker ?? null,
        hasBackground: !!stems?.backgroundFile,
        flags: stems?.flags ?? null,
        takeStages: listTakeStages(stagesDir),
        mix: mix ? { version: mix.mixVersion, gain: mix.gain, plan: mix.plan } : null,
      });
    },
  );

  app.get<{
    Params: LineParams & { stage: string };
    Querystring: LineQuery & { speaker?: string };
  }>('/api/mods/:id/voice/stage-audio/:lineKey/:variant/:stage', async (req, reply) => {
    const line = await resolveLine(db, req.params, req.query);
    if (!line.ok) return reply.code(line.status).send({ error: line.error });
    const { stems, stagesDir } = line;
    const stage = req.params.stage;
    let file: string | null = null;
    if ((TAKE_STAGES as readonly string[]).includes(stage)) {
      file = takeStageFile(stagesDir, stage as TakeStage);
    } else if (stems && stage === 'main') {
      file = stems.mainPath;
    } else if (stems && stage === 'background') {
      file = stems.backgroundPath;
    } else if (stems && stage === 'speaker') {
      const speaker = stems.speakers.find((s) => s.id === req.query.speaker);
      file = speaker ? voiceStemFile(stems.dir, speaker.file) : null;
    }
    if (!file || !fs.existsSync(file)) {
      return reply.code(404).send({ error: `No ${stage} audio for this line` });
    }
    return reply.type('audio/flac').send(fs.createReadStream(file));
  });
};
