/**
 * dsh-approval-zh — translate DeepSeek Harness approval prompt text to Chinese.
 *
 * Scope: display text only. The approval waterfall still receives the same
 * request, the same answerers, and the same decision. The plugin mutates the
 * user-visible `displayReason` (or `reason` fallback) before the browser bridge
 * forwards it, so no approval is approved, denied, or delayed beyond the
 * translation timeout.
 *
 * @module dsh-approval-zh
 */

import {
  createTranslator,
  translateApprovalRequest,
  translateUserQuestionRequest,
} from './lib/translate.js'
import { createSelfTest, createSelfTestHandler, SELFTEST_ROUTE } from './lib/selftest.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'dsh-approval-zh'

/** The approval waterfall is the only required host service. */
export const inject = ['approval']

const DEFAULTS = Object.freeze({
  enabled: true,
  target: 'zh-Hans',
  timeoutMs: 8000,
  displayWaitMs: 4000,
  llmDelayMs: 1200,
  useLlm: true,
  maxTextChars: 4000,
  minProseChars: 3,
  translateReason: true,
  translateDisplayReason: true,
  translateUserQuestions: true,
  debug: false,
})

/**
 * Normalize user configuration without trusting its runtime shape.
 * @param {unknown} input - raw Cordis config.
 * @returns {object} complete configuration.
 */
export function normalizeConfig(input) {
  const source = input !== null && typeof input === 'object' ? input : {}
  return {
    enabled: source.enabled !== false,
    target:
      typeof source.target === 'string' && source.target.trim().length > 0
        ? source.target.trim()
        : DEFAULTS.target,
    timeoutMs: clamp(Number(source.timeoutMs), 1000, 20000, DEFAULTS.timeoutMs),
    displayWaitMs: clamp(Number(source.displayWaitMs), 500, 20000, DEFAULTS.displayWaitMs),
    llmDelayMs: clamp(Number(source.llmDelayMs), 200, 5000, DEFAULTS.llmDelayMs),
    useLlm: source.useLlm !== false,
    maxTextChars: clamp(Number(source.maxTextChars), 200, 12000, DEFAULTS.maxTextChars),
    minProseChars: clamp(Number(source.minProseChars), 0, 200, DEFAULTS.minProseChars),
    translateReason: source.translateReason !== false,
    translateDisplayReason: source.translateDisplayReason !== false,
    translateUserQuestions: source.translateUserQuestions !== false,
    debug: source.debug === true,
    glossary:
      source.glossary !== null && typeof source.glossary === 'object' && !Array.isArray(source.glossary)
        ? source.glossary
        : {},
  }
}

/**
 * Install the display-only translation listener.
 *
 * The listener always calls `next()`, including after a translation failure.
 * A thrown listener would fail the approval waterfall closed and reject the
 * operation, which this plugin must never do.
 * @param {object} ctx - Cordis plugin context.
 * @param {unknown} input - raw Cordis config.
 */
export function apply(ctx, input) {
  const config = normalizeConfig(input)
  if (!config.enabled) return
  const getLlm = () => {
    try {
      return ctx.get('llm')
    } catch {
      return undefined
    }
  }
  const translator = createTranslator(config, { getLlm })
  /** Resolve any live session that can supply a model route for the self-test. */
  const getAgent = () => {
    try {
      const service = ctx.get('sessions')
      const sessions = typeof service?.list === 'function' ? service.list() : []
      for (const session of sessions) {
        try {
          const header = session?.requestHeader?.()
          if (header?.config?.provider && header?.config?.model) return { session }
        } catch {
          // A session without a usable header is simply not a candidate.
        }
      }
    } catch {
      // No session registry: the model channel stays unavailable.
    }
    return undefined
  }
  const selfTest = createSelfTest({ config, translator, getAgent })
  ctx.on(
    'approval/request',
    async (request, next) => {
      try {
        await translateApprovalRequest(request, translator, config)
      } catch (error) {
        if (config.debug) {
          console.warn('[dsh-approval-zh] translation skipped:', error?.message ?? error)
        }
      }
      return next()
    },
    { prepend: true },
  )
  if (config.translateUserQuestions) {
    ctx.on(
      'user-questions/request',
      async (request, next) => {
        try {
          await translateUserQuestionRequest(request, translator, config)
        } catch (error) {
          if (config.debug) {
            console.warn('[dsh-approval-zh] question translation skipped:', error?.message ?? error)
          }
        }
        return next()
      },
      { prepend: true },
    )
  }
  if (typeof ctx.inject === 'function') ctx.inject(['webServer'], (scope) => {
    scope.effect(
      () =>
        scope.webServer.register({
          kind: 'exact',
          auth: 'anonymous', auth: 'anonymous',
          path: SELFTEST_ROUTE,
          handler: createSelfTestHandler({ selfTest }),
        }),
      'dsh-approval-zh: self-test route',
    )
  })
  if (config.debug) {
    console.log(
      `[dsh-approval-zh] loaded; target=${config.target}, timeout=${config.timeoutMs}ms, llm=${config.useLlm && getLlm() !== undefined}`,
    )
  }
}

/**
 * Clamp a numeric setting.
 * @param {number} value - candidate.
 * @param {number} minimum - inclusive lower bound.
 * @param {number} maximum - inclusive upper bound.
 * @param {number} fallback - default.
 * @returns {number} clamped value.
 */
function clamp(value, minimum, maximum, fallback) {
  if (!Number.isFinite(value)) return fallback
  return Math.min(maximum, Math.max(minimum, Math.trunc(value)))
}
