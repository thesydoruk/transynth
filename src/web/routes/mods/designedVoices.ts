/**
 * Designed voices of a mod's game: the voices, who has which, and the jobs that
 * make a voice and convert the mod's lines into them.
 *
 *   GET    /api/mods/:id/designed-voices                    voices, assignments, running jobs
 *   POST   /api/mods/:id/designed-voices/design             make a voice for a speaker (job)
 *   POST   /api/mods/:id/designed-voices/upload             a person's own recording as a voice
 *   PUT    /api/mods/:id/designed-voices/assignment         give a speaker a voice, or none
 *   PUT    /api/mods/:id/designed-voices/effect             a speaker's effect, or none;
 *                                                            forgetMatched deletes the matched chain
 *   POST   /api/mods/:id/designed-voices/match-effect       match a speaker's effect to the originals (job)
 *   DELETE /api/mods/:id/designed-voices/:designId
 *   GET    /api/mods/:id/designed-voices/:designId/audio    the sample
 *   POST   /api/mods/:id/designed-voices/convert            convert the mod's lines (job)
 *   POST   /api/mods/:id/designed-voices/convert/stop
 *   GET    /api/mods/:id/designed-voices/clip/:lineKey/:variant   a line in its designed voice
 *   GET    /api/designed-voice-jobs/:jobId                  status of either job
 */
import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { CONFIG } from '../../../config';
import type { Tx } from '../../../db';
import { sha1HexFile } from '../../../utils/hash';
import {
  designedVoiceOf,
  designedVoicesSwitchedOn,
  gameSupportsDesignedVoices,
  loadDesignedVoices,
} from '../../../voice/designed/activeDesignedVoices';
import { findConvertedClips } from '../../../voice/designed/convertedClips';
import {
  assignVoiceDesign,
  deleteVoiceDesign,
  getVoiceDesign,
  listVoiceDesigns,
  setVoiceDesignEffect,
  unassignVoiceDesign,
  type VoiceDesign,
} from '../../../voice/designed/designStore';
import { storeUploadedVoice } from '../../../voice/designed/uploadVoice';
import { isSpeakerEffect, SPEAKER_EFFECT_IDS } from '../../../voice/designed/voiceEffect';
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

const JOB_KINDS = ['voice-design', 'voice-convert', 'voice-match-effect'] as const;

/** A voice as the browser needs it: no embedding, no path. */
const designView = (design: VoiceDesign) => ({
  id: design.id,
  origin: design.origin,
  label: design.label,
  instruct: design.instruct,
  durationSec: design.durationSec,
  pitchSt: design.pitchSt,
  createdAt: design.createdAt,
});

const loadMod = async (
  db: Tx,
  rawId: string,
): Promise<{ id: number; name: string; game: string } | { error: string; status: number }> => {
  const id = parseRouteId(rawId);
  if (id === null) return { error: 'Invalid mod id', status: 400 };
  const { rows } = await db.query<{ name: string; game: string }>(
    `SELECT name, game FROM mods WHERE id = $1`,
    [id],
  );
  if (!rows[0]) return { error: 'Mod not found', status: 404 };
  if (!gameSupportsDesignedVoices(rows[0].game)) {
    return { error: 'This game has no designed voices', status: 400 };
  }
  return { id, ...rows[0] };
};

export const registerDesignedVoiceRoutes = async (app: FastifyInstance, db: Tx) => {
  app.get<{ Params: { id: string } }>('/api/mods/:id/designed-voices', async (req, reply) => {
    const mod = await loadMod(db, req.params.id);
    if ('error' in mod) {
      // The voice tab asks for every mod: a game without them is an answer, not an error.
      if (mod.status === 400 && parseRouteId(req.params.id) !== null) {
        return reply.send({ supported: false });
      }
      return reply.code(mod.status).send({ error: mod.error });
    }
    const voices = await loadDesignedVoices(db, mod.game);
    const jobs = await listRunningJobSnapshotsForMod(JOB_KINDS, mod.id);
    return reply.send({
      supported: true,
      switchedOn: await designedVoicesSwitchedOn(db, mod.game),
      designs: (await listVoiceDesigns(db, mod.game)).map(designView),
      effects: SPEAKER_EFFECT_IDS,
      assignments: Object.fromEntries(
        [...voices.bySpeaker.values()].map((a) => [
          a.speakerKey,
          {
            designId: a.design.id,
            actorSimilarity: a.actorSimilarity,
            effect: a.effect,
            matchedEffect: a.matchedEffect
              ? {
                  chain: a.matchedEffect.chain,
                  designId: a.matchedEffect.designId,
                  distanceBefore: a.matchedEffect.distanceBefore,
                  distanceAfter: a.matchedEffect.distanceAfter,
                  matchedAt: a.matchedEffect.matchedAt,
                }
              : null,
            assignedAt: a.assignedAt,
          },
        ]),
      ),
      jobs: jobs.map((job) => ({
        jobId: job.jobId,
        kind: job.kind,
        done: job.done,
        total: job.total,
        speakerKey: (job.data as { speakerKey?: string }).speakerKey ?? null,
      })),
    });
  });

  app.post<{
    Params: { id: string };
    Body: {
      speakerKey?: string;
      instruct?: string;
      sex?: string;
      label?: string;
      targetLang?: string;
    };
  }>('/api/mods/:id/designed-voices/design', async (req, reply) => {
    const mod = await loadMod(db, req.params.id);
    if ('error' in mod) return reply.code(mod.status).send({ error: mod.error });
    const speakerKey = req.body?.speakerKey?.trim();
    const instruct = req.body?.instruct?.trim();
    if (!speakerKey) return reply.code(400).send({ error: 'speakerKey is required' });
    if (!instruct) return reply.code(400).send({ error: 'A voice needs a description' });
    const sex = req.body?.sex === 'male' || req.body?.sex === 'female' ? req.body.sex : null;
    const jobId = await startBackgroundJob(
      {
        kind: 'voice-design',
        modId: mod.id,
        params: {
          game: mod.game,
          targetLang: req.body?.targetLang?.trim() || CONFIG.defaultTgtLang,
          speakerKey,
          instruct,
          sex,
          label: req.body?.label?.trim() || speakerKey,
        },
      },
      { speakerKey, instruct, sex, result: null },
    );
    return reply.send({ jobId });
  });

  app.post<{
    Params: { id: string };
    Querystring: { speakerKey?: string; label?: string };
  }>('/api/mods/:id/designed-voices/upload', async (req, reply) => {
    const mod = await loadMod(db, req.params.id);
    if ('error' in mod) return reply.code(mod.status).send({ error: mod.error });
    const speakerKey = req.query.speakerKey?.trim();
    if (!speakerKey) return reply.code(400).send({ error: 'speakerKey is required' });
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: 'No file uploaded' });
    try {
      const design = await storeUploadedVoice(db, {
        game: mod.game,
        speakerKey,
        audio: await file.toBuffer(),
        label: req.query.label?.trim() || file.filename,
      });
      return reply.send({ design: designView(design) });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put<{
    Params: { id: string };
    Body: { speakerKey?: string; designId?: number | null };
  }>('/api/mods/:id/designed-voices/assignment', async (req, reply) => {
    const mod = await loadMod(db, req.params.id);
    if ('error' in mod) return reply.code(mod.status).send({ error: mod.error });
    const speakerKey = req.body?.speakerKey?.trim();
    if (!speakerKey) return reply.code(400).send({ error: 'speakerKey is required' });
    const designId = req.body?.designId;
    if (designId == null) {
      await unassignVoiceDesign(db, mod.game, speakerKey);
      return reply.send({ ok: true });
    }
    try {
      await assignVoiceDesign(db, { game: mod.game, speakerKey, designId: Number(designId) });
    } catch (err) {
      return reply.code(404).send({ error: err instanceof Error ? err.message : String(err) });
    }
    return reply.send({ ok: true });
  });

  app.put<{
    Params: { id: string };
    Body: { speakerKey?: string; effect?: string | null; forgetMatched?: boolean };
  }>('/api/mods/:id/designed-voices/effect', async (req, reply) => {
    const mod = await loadMod(db, req.params.id);
    if ('error' in mod) return reply.code(mod.status).send({ error: mod.error });
    const speakerKey = req.body?.speakerKey?.trim();
    if (!speakerKey) return reply.code(400).send({ error: 'speakerKey is required' });
    const effect = req.body?.effect ?? null;
    if (effect !== null && !isSpeakerEffect(effect)) {
      return reply
        .code(400)
        .send({ error: `Unknown effect; known: ${SPEAKER_EFFECT_IDS.join(', ')}` });
    }
    const forgetMatched = req.body?.forgetMatched === true;
    if (!(await setVoiceDesignEffect(db, mod.game, speakerKey, effect, { forgetMatched }))) {
      return reply.code(404).send({
        error:
          effect === 'matched'
            ? 'The speaker has no designed voice or no matched effect yet'
            : 'The speaker has no designed voice',
      });
    }
    return reply.send({ ok: true });
  });

  app.post<{
    Params: { id: string };
    Body: {
      speakerKey?: string;
      targetLang?: string;
      blocks?: string[];
      pitchRange?: number | null;
      switchOn?: boolean;
    };
  }>('/api/mods/:id/designed-voices/match-effect', async (req, reply) => {
    const mod = await loadMod(db, req.params.id);
    if ('error' in mod) return reply.code(mod.status).send({ error: mod.error });
    const speakerKey = req.body?.speakerKey?.trim();
    if (!speakerKey) return reply.code(400).send({ error: 'speakerKey is required' });
    const voices = await loadDesignedVoices(db, mod.game);
    if (!designedVoiceOf(voices, speakerKey)) {
      return reply.code(404).send({ error: 'The speaker has no designed voice' });
    }
    const key = speakerKey.toLowerCase();
    const running = (await listRunningJobSnapshotsForMod(['voice-match-effect'], mod.id)).find(
      (job) => String((job.data as { speakerKey?: string }).speakerKey ?? '').toLowerCase() === key,
    );
    if (running) {
      return reply.code(409).send({ error: `Already matching (job #${running.jobId})` });
    }
    const blocks = Array.isArray(req.body?.blocks)
      ? req.body.blocks.map((block) => String(block).trim()).filter(Boolean)
      : undefined;
    const pitchRange = req.body?.pitchRange;
    if (
      pitchRange != null &&
      !(Number.isFinite(pitchRange) && pitchRange >= 0 && pitchRange <= 1)
    ) {
      return reply.code(400).send({ error: 'pitchRange is 0–1' });
    }
    const jobId = await startBackgroundJob(
      {
        kind: 'voice-match-effect',
        modId: mod.id,
        params: {
          game: mod.game,
          targetLang: req.body?.targetLang?.trim() || CONFIG.defaultTgtLang,
          speakerKey,
          options: {
            ...(blocks?.length ? { blocks } : {}),
            ...(pitchRange != null ? { pitchRange } : {}),
          },
          switchOn: req.body?.switchOn !== false,
        },
      },
      { speakerKey, stage: null, result: null },
    );
    return reply.send({ jobId });
  });

  const designOfMod = async (params: { id: string; designId: string }) => {
    const mod = await loadMod(db, params.id);
    if ('error' in mod) return mod;
    const designId = parseRouteId(params.designId);
    const design = designId === null ? null : await getVoiceDesign(db, designId);
    const voices = await loadDesignedVoices(db, mod.game);
    if (!design || design.game !== voices.game) return { error: 'Voice not found', status: 404 };
    return { design };
  };

  app.delete<{ Params: { id: string; designId: string } }>(
    '/api/mods/:id/designed-voices/:designId',
    async (req, reply) => {
      const found = await designOfMod(req.params);
      if ('error' in found) return reply.code(found.status).send({ error: found.error });
      const outcome = await deleteVoiceDesign(db, found.design.id);
      if (outcome === 'assigned') {
        return reply.code(409).send({ error: 'A speaker still has this voice' });
      }
      return reply.send({ ok: true });
    },
  );

  app.get<{ Params: { id: string; designId: string } }>(
    '/api/mods/:id/designed-voices/:designId/audio',
    async (req, reply) => {
      const found = await designOfMod(req.params);
      if ('error' in found) return reply.code(found.status).send({ error: found.error });
      if (!fs.existsSync(found.design.absPath)) {
        return reply.code(404).send({ error: 'The sample file is missing' });
      }
      return reply.type('audio/flac').send(fs.createReadStream(found.design.absPath));
    },
  );

  app.post<{
    Params: { id: string };
    Body: { targetLang?: string; srcLang?: string; speakerKey?: string; thenGenerate?: boolean };
  }>('/api/mods/:id/designed-voices/convert', async (req, reply) => {
    const mod = await loadMod(db, req.params.id);
    if ('error' in mod) return reply.code(mod.status).send({ error: mod.error });
    const running = (await listRunningJobSnapshotsForMod(['voice-convert'], mod.id))[0];
    if (running) {
      return reply.code(409).send({ error: `Conversion already running (job #${running.jobId})` });
    }
    const targetLang = req.body?.targetLang?.trim() || CONFIG.defaultTgtLang;
    const speakerKey = req.body?.speakerKey?.trim() || undefined;
    const common = { game: mod.game, targetLang, modName: mod.name };
    // Dubbing after the conversion would clone the actors while the game is not switched.
    const thenGenerate =
      req.body?.thenGenerate === true && (await designedVoicesSwitchedOn(db, mod.game));
    const jobId = await startBackgroundJob(
      {
        kind: 'voice-convert',
        modId: mod.id,
        params: {
          ...common,
          ...(speakerKey ? { speakerKey } : {}),
          ...(thenGenerate
            ? {
                thenGenerate: {
                  ...common,
                  srcLang: req.body?.srcLang?.trim() || CONFIG.defaultSrcLang,
                  scope: 'missing',
                  ...(speakerKey ? { speakerKey } : {}),
                },
              }
            : {}),
        },
      },
      { speakerKey: speakerKey ?? null, result: null },
    );
    return reply.send({ jobId });
  });

  app.post<{ Params: { id: string } }>(
    '/api/mods/:id/designed-voices/convert/stop',
    async (req, reply) => {
      const modId = parseRouteId(req.params.id);
      if (modId === null) return reply.code(400).send({ error: 'Invalid mod id' });
      if (!(await stopJobForMod(['voice-convert'], modId))) {
        return reply.code(404).send({ error: 'Running conversion not found' });
      }
      return reply.send({ ok: true });
    },
  );

  app.get<{
    Params: { id: string; lineKey: string; variant: string };
    Querystring: { speakerKey?: string; originPlugin?: string };
  }>('/api/mods/:id/designed-voices/clip/:lineKey/:variant', async (req, reply) => {
    const mod = await loadMod(db, req.params.id);
    if ('error' in mod) return reply.code(mod.status).send({ error: mod.error });
    const lineKey = req.params.lineKey.trim();
    const variant = Number.parseInt(req.params.variant, 10);
    const speakerKey = req.query.speakerKey?.trim();
    if (!isVoiceFormidKey(lineKey) || !Number.isInteger(variant) || variant < 1 || !speakerKey) {
      return reply.code(400).send({ error: 'Invalid line' });
    }
    const voices = await loadDesignedVoices(db, mod.game);
    const design = designedVoiceOf(voices, speakerKey)?.design;
    if (!design) return reply.code(404).send({ error: 'The speaker has no designed voice' });
    const meta = await loadModVoiceMeta(db, mod.id);
    if (!meta.ok) return reply.code(404).send(meta);
    const origin = normalizeVoiceOrigin(req.query.originPlugin) || undefined;
    const resolved = await resolveVoiceEntry(
      db,
      mod.id,
      meta,
      lineKey,
      variant,
      speakerKey,
      origin,
    );
    if (!resolved.ok || !fs.existsSync(resolved.entry.absolutePath)) {
      return reply.code(404).send({ error: 'Voice line not found' });
    }
    const sourceSha1 = await sha1HexFile(resolved.entry.absolutePath);
    const clip = (
      await findConvertedClips(db, {
        game: voices.game,
        designId: design.id,
        vcVersion: voices.vcVersion,
        sourceSha1s: [sourceSha1],
      })
    ).get(sourceSha1);
    if (!clip) return reply.code(404).send({ error: 'The line is not converted yet' });
    return reply.type('audio/flac').send(fs.createReadStream(clip.absPath));
  });

  app.get<{ Params: { jobId: string } }>('/api/designed-voice-jobs/:jobId', async (req, reply) => {
    const jobId = parseRouteId(req.params.jobId);
    if (jobId === null) return reply.code(400).send({ error: 'Invalid jobId' });
    const job = await readJobStatus(jobId, JOB_KINDS);
    if (!job) return reply.code(404).send({ error: 'Job not found' });
    return reply.send(job);
  });
};
