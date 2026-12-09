export * from './types';
export { BASE } from './client';
export {
  voiceAudioUrl,
  voiceTranslationAudioUrl,
  voiceRegeneratePreviewUrl,
  designedVoiceClipUrl,
  designedVoiceSampleUrl,
  voiceStageAudioUrl,
} from './voiceUrls';
export type { VoiceRegenerateParams, VoiceRegeneratePreview } from './types/pexVoice';

import { modsEndpoints } from './endpoints/mods';
import { statsEndpoints } from './endpoints/stats';
import { opsEndpoints } from './endpoints/ops';
import { stringsEndpoints } from './endpoints/strings';
import { searchEndpoints } from './endpoints/search';
import { dialogsEndpoints } from './endpoints/dialogs';
import { glossaryEndpoints } from './endpoints/glossary';
import { referenceEndpoints } from './endpoints/reference';
import { modImportEndpoints } from './endpoints/modImport';
import { activityEndpoints } from './endpoints/activity';
import { systemLogEndpoints } from './endpoints/systemLog';
import { qaRulesEndpoints } from './endpoints/qaRules';
import { coherenceEndpoints } from './endpoints/coherence';
import { innrEndpoints } from './endpoints/innr';
import { settingsEndpoints } from './endpoints/settings';
import { projectSettingsEndpoints } from './endpoints/projectSettings';
import { gamesEndpoints } from './endpoints/games';
import { llmVerifyEndpoints } from './endpoints/llmVerify';
import { llmSkipDetectEndpoints } from './endpoints/llmSkipDetect';
import { llmGenderDetectEndpoints } from './endpoints/llmGenderDetect';
import { tmApplyEndpoints } from './endpoints/tmApply';
import { llmTranslateEndpoints } from './endpoints/llmTranslate';
import { voiceGenerateEndpoints } from './endpoints/voiceGenerate';
import { voiceEffortAnalysisEndpoints } from './endpoints/voiceEffortAnalysis';
import { voiceEffortEndpoints } from './endpoints/voiceEffort';
import { voiceTakesEndpoints } from './endpoints/voiceTakes';
import { designedVoicesEndpoints } from './endpoints/designedVoices';
import { voiceStemsEndpoints } from './endpoints/voiceStems';
import { voiceSoundEventsEndpoints } from './endpoints/voiceSoundEvents';
import { modAiJobsEndpoints } from './endpoints/modAiJobs';
import { exportsEndpoints } from './endpoints/exports';
import { vortexEndpoints } from './endpoints/vortex';
import { videoEndpoints } from './endpoints/video';
import { servicesEndpoints } from './endpoints/services';
import { fleetEndpoints } from './endpoints/fleet';
import { gameJobsEndpoints } from './endpoints/gameJobs';

export const api = {
  mods: modsEndpoints,
  stats: statsEndpoints,
  ops: opsEndpoints,
  strings: stringsEndpoints,
  search: searchEndpoints,
  dialogs: dialogsEndpoints,
  glossary: glossaryEndpoints,
  reference: referenceEndpoints,
  modImport: modImportEndpoints,
  activity: activityEndpoints,
  systemLog: systemLogEndpoints,
  qaRules: qaRulesEndpoints,
  coherence: coherenceEndpoints,
  innr: innrEndpoints,
  settings: settingsEndpoints,
  projectSettings: projectSettingsEndpoints,
  games: gamesEndpoints,
  llmVerify: llmVerifyEndpoints,
  llmSkipDetect: llmSkipDetectEndpoints,
  llmGenderDetect: llmGenderDetectEndpoints,
  tmApply: tmApplyEndpoints,
  llmTranslate: llmTranslateEndpoints,
  voiceGenerate: voiceGenerateEndpoints,
  voiceEffortAnalysis: voiceEffortAnalysisEndpoints,
  voiceEffort: voiceEffortEndpoints,
  voiceTakes: voiceTakesEndpoints,
  designedVoices: designedVoicesEndpoints,
  voiceStems: voiceStemsEndpoints,
  voiceSoundEvents: voiceSoundEventsEndpoints,
  modAiJobs: modAiJobsEndpoints,
  exports: exportsEndpoints,
  vortex: vortexEndpoints,
  video: videoEndpoints,
  services: servicesEndpoints,
  fleet: fleetEndpoints,
  gameJobs: gameJobsEndpoints,
};
