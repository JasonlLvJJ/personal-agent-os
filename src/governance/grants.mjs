import { randomUUID } from 'node:crypto'
import { normalize } from './version-store.mjs'

// Only the trusted host can issue or revoke a grant. Bind it to one revision.
export class Grants {
  #store
  #items
  #disk

  constructor(versions, { store = versions.store } = {}) {
    this.#store = versions
    this.#disk = store
    this.#items = new Map(store?.get('grants') ?? [])
  }

  issue({ owner, topic, version, recipient }) {
    normalize(recipient)
    const source = this.#store.current(owner, topic)
    if (!source || source.localOnly || source.version !== version || owner === recipient) {
      throw new Error('Sharing denied')
    }
    const id = randomUUID()
    this.#items.set(id, { owner, topic: source.topic, version, recipient })
    this.#disk?.set('grants', [...this.#items])
    return id
  }

  read(id, agentId) {
    const grant = this.#items.get(id)
    if (!grant || grant.recipient !== agentId) return undefined
    const source = this.#store.current(grant.owner, grant.topic)
    if (source && !source.localOnly && source.version === grant.version) return source.text
  }

  revoke(id) {
    const removed = this.#items.delete(id)
    if (removed) this.#disk?.set('grants', [...this.#items])
    return removed
  }
}

export { Grants as GrantStore }
