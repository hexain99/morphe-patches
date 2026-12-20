// The refiner's decision model: which Decisions API and model the settings choose, and the call,
// which the ai plugin's requestDecision makes, with its cost logged. The key is one of the ai
// plugin's credentials, as embeddings use its Gemini one.
import { type DecisionProvider, type DecisionRequest, GEMINI_DECISION_MODELS, OPENAI_DECISION_MODEL, OPENROUTER_DECISION_MODEL, requestDecision } from '../../../ai/src/decide.ts';
import type { Config } from '../defaults.ts';
import type { CallCost } from '../types.ts';
import type { CostContext, CostLog } from './cost.ts';

export { type DecisionProvider, GEMINI_DECISION_MODELS, OPENAI_DECISION_MODEL, OPENROUTER_DECISION_MODEL, OPENROUTER_DECISION_MODELS } from '../../../ai/src/decide.ts';

/** The Decisions API the settings' API connection calls for: Gemini's for a Gemini key, OpenAI's for an OpenAI-compatible server, else OpenRouter's. */
export function decisionProvider(config: Config): DecisionProvider {
  const apiType = config.autoExtApiType || 'key';
  return apiType === 'key' ? 'gemini' : apiType === 'openai' ? 'openai' : 'openrouter';
}

/** The decision model the settings choose for a Decisions API. */
export function decisionModel(config: Config, provider: DecisionProvider): string {
  if (provider === 'openai') return OPENAI_DECISION_MODEL;
  return provider === 'gemini' ? config.refinerDecisionGeminiModel || GEMINI_DECISION_MODELS[0] : config.refinerDecisionModel || OPENROUTER_DECISION_MODEL;
}

/** A call of a Decisions API, with what its cost is logged under. */
export interface DecideRequest extends Omit<DecisionRequest, 'signal'> {
  costContext?: CostContext | null;
}

/** The probability of each question's statement, by question ID, or why there is none. */
export type DecideResult = { nouls: Record<string, number>; cost: CallCost | null } | { error: string };

/** Never rejects: a call that fails resolves to an error. */
export type Decide = (request: DecideRequest) => Promise<DecideResult>;

export function createDecide(fetch: typeof globalThis.fetch, costs: CostLog): Decide {
  return async (request) => {
    const answer = await requestDecision(fetch, request);
    if ('error' in answer) return answer;
    let cost: CallCost | null = null;
    try {
      const ctx = request.costContext || { feature: 'decide', chatKey: 'global' };
      cost = costs.record({ chatKey: ctx.chatKey, feature: ctx.feature, model: request.model, inTok: answer.inTok, outTok: answer.outTok, cost: answer.cost });
    } catch {
      // The cost log is not worth failing a decision for.
    }
    return { nouls: answer.nouls, cost };
  };
}
