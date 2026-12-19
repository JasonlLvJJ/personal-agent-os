export function normalize(value) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError('Expected a nonempty string')
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

export class VersionStore {
  #history
  store

  constructor({ store } = {}) {
    this.store = store
    this.#history = new Map(store?.get('versions') ?? [])
    for (const chain of this.#history.values()) chain.forEach(Object.freeze)
  }

  history(owner, topic) {
    return [...(this.#history.get(JSON.stringify([owner, normalize(topic)])) ?? [])]
  }

  current(owner, topic) {
    return this.history(owner, topic).at(-1)
  }

  // The host commits reviewed content using optimistic concurrency.
  commit({ owner, topic, text, localOnly = true }, expectedVersion = 0) {
    normalize(owner)
    normalize(text)
    topic = normalize(topic)
    const chain = this.history(owner, topic)
    if (chain.length !== expectedVersion) throw new Error('Version conflict')
    const entry = Object.freeze({ owner, topic, text, localOnly: localOnly !== false,
      version: chain.length + 1, at: Date.now() })
    this.#history.set(JSON.stringify([owner, topic]), [...chain, entry])
    this.store?.set('versions', [...this.#history])
    return entry
  }
}
