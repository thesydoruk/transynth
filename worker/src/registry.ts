/**
 * kind → handler map (worker process only).
 *
 * Do not import this from the API: handlers pull LLM pipelines, Wine tools and
 * importers that belong exclusively in the worker container.
 */
import { applyImportedHandler } from './jobs/applyImported/handler';
import { batchTranslateHandler } from './jobs/batchTranslate';
import { genderDetectHandler } from './jobs/genderDetect/handler';
import { llmTranslateHandler } from './jobs/translate/handler';
import { llmVerifyHandler } from './jobs/verify/handler';
import { modImportHandler } from './jobs/import/mod/handler';
import { skipDetectHandler } from './jobs/skipDetect/handler';
import { tmApplyHandler } from './jobs/tmApply/handler';
import { voiceGenerateHandler } from './jobs/voice/handler';
import { voiceEffortHandler } from './jobs/voiceEffort/handler';
import { voiceSoundEventsHandler } from './jobs/voiceSoundEvents/handler';
import { voiceConvertHandler } from './jobs/voiceConvert/handler';
import { voiceSeparateHandler } from './jobs/voiceSeparate/handler';
import { voiceDesignHandler } from './jobs/voiceDesign/handler';
import { voiceMatchEffectHandler } from './jobs/voiceMatchEffect/handler';
import { langpackExportHandler } from './jobs/langpackExport/handler';
import { vortexSyncHandler } from './jobs/vortexSync/handler';
import { videoSeparateHandler } from './jobs/videoSeparate/handler';
import { videoDubHandler } from './jobs/videoDub/handler';
import { videoPackHandler } from './jobs/videoPack/handler';
import { videoPreviewHandler } from './jobs/videoPreview/handler';
import type { JobHandler, JobKind } from './types';

const handlers: Record<JobKind, JobHandler> = {
  'llm-translate': llmTranslateHandler,
  'tm-apply': tmApplyHandler,
  'llm-verify': llmVerifyHandler,
  'skip-detect': skipDetectHandler,
  'gender-detect': genderDetectHandler,
  'voice-generate': voiceGenerateHandler,
  'voice-effort': voiceEffortHandler,
  'voice-sound-events': voiceSoundEventsHandler,
  'voice-convert': voiceConvertHandler,
  'voice-separate': voiceSeparateHandler,
  'voice-design': voiceDesignHandler,
  'voice-match-effect': voiceMatchEffectHandler,
  'batch-translate': batchTranslateHandler,
  'apply-imported': applyImportedHandler,
  'mod-import': modImportHandler,
  'langpack-export': langpackExportHandler,
  'vortex-sync': vortexSyncHandler,
  'video-separate': videoSeparateHandler,
  'video-dub': videoDubHandler,
  'video-pack': videoPackHandler,
  'video-preview': videoPreviewHandler,
};

export const getJobHandler = (kind: JobKind): JobHandler => {
  const handler = handlers[kind];
  if (!handler) throw new Error(`No handler registered for job kind "${kind}"`);
  return handler;
};
