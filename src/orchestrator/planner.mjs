import { route } from './router.mjs'

export function plan({ id, text, createdAt = Date.now(), state }, now = Date.now()) {
  if (typeof id !== 'string' || !id.trim()) throw new TypeError('Expected task ID')
  const selected = route(text)
  const urgent = state === 'failed' || /\b(urgent|asap|today|overdue)\b/i.test(text)
  const important = now - createdAt >= 3 * 86400000 || /\b(important|tomorrow|this week)\b/i.test(text)
  const clauses = text.split(/[.;,\n]+/).map(s => s.trim()).filter(Boolean)
  const steps = selected.map(({ id: agentId, rule, instruction }) => {
    const focus = clauses.filter(s => rule.test(s)).join('; ') || text
    return { agentId, prompt: instruction + '\n' + focus }
  })
  return { id, priority: urgent ? 0 : important ? 1 : 2, steps,
    summary: steps.map(step => step.agentId).join(' -> ') }
}
