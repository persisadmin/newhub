/**
 * Back-compat shim — the LLM layer is now a single gateway with a chain of
 * model ids. New code should import from "./providers" or "./settings" directly.
 */
export { chat, isLlmConfigured, testProvider, testAllModels } from "./providers";
export type { ChatMessage, ChatOptions } from "./providers";
export {
  getLlmSettings,
  filterChain,
  getModelChain,
  getLlmFeatures,
  saveLlmSettings,
  parseModelIds,
  modelChainId,
  MAX_MODEL_IDS,
  type ModelConfig,
  type LlmSettings,
  type LlmFeatures,
} from "./settings";
