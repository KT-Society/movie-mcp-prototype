// Trimmed re-export surface of the vendored threejs-talking-avatar speech
// modules. Only the parts used by GnmHead are exported so the dashboard
// bundle does not pull in the full local-agent/TTS pipelines.
export {
  EXPRESSIVE_MORPH_TARGETS,
  protectSmileForOralContact,
  speechCompatibleExpressionWeight,
  suppressCompetingExpression,
} from './ExpressivePerformanceController';
export type {
  ExpressiveMorphWeights,
  ExpressivePerformanceFrame,
} from './ExpressivePerformanceController';
export {
  GNM_SPEECH_MORPH_TARGETS,
  applyGnmSpeechMorphWeights,
  toGnmSpeechMorphWeights,
} from './GnmSpeechMorphAdapter';
export type {
  GnmSpeechMorphTarget,
  GnmSpeechMorphWeights,
} from './GnmSpeechMorphAdapter';
export { SPEECH_RIG_TARGETS } from './types';
export type { SpeechRigTarget, SpeechRigWeights } from './types';
