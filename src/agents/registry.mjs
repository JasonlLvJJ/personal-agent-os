export const ResearchAgent = Object.freeze({
  id: 'ResearchAgent',
  rule: /\b(research|investigate|compare|sources?|evidence|analyze)\b/i,
  instruction: 'Summarize evidence and identify gaps.'
})

export const PlanningAgent = Object.freeze({
  id: 'PlanningAgent',
  rule: /\b(plan|planning|roadmap|schedule|steps?|milestones?)\b/i,
  instruction: 'Draft actionable steps and highlight dependencies.'
})

export const agents = Object.freeze([ResearchAgent, PlanningAgent])
