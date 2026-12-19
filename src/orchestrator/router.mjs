import { agents, PlanningAgent } from '../agents/registry.mjs'

export function route(text) {
  if (typeof text !== 'string' || !text.trim()) throw new TypeError('Expected task text')
  const matches = agents.filter(agent => agent.rule.test(text))
  return matches.length ? matches : [PlanningAgent]
}
