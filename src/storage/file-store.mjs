import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

// One writer per file. Synchronous changes in one turn share an atomic snapshot.
export class FileStore {
  #path
  #state
  #pending = Promise.resolve()
  #scheduled = false
  #error

  static async open(path) {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    let state
    try {
      state = JSON.parse(await readFile(path, 'utf8'))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      state = { format: 1 }
    }
    if (state?.format !== 1) throw new Error('Unsupported store format')
    return new FileStore(path, state)
  }

  constructor(path, state) {
    this.#path = path
    this.#state = state
  }

  get(key) {
    return structuredClone(this.#state[key])
  }

  set(key, value) {
    if (this.#error) throw this.#error
    this.#state[key] = structuredClone(value)
    if (this.#scheduled) return
    this.#scheduled = true
    this.#pending = this.#pending.then(async () => {
      this.#scheduled = false
      if (this.#error) return
      const data = JSON.stringify(this.#state)
      const temp = this.#path + '.' + randomUUID() + '.tmp'
      try {
        const file = await open(temp, 'wx', 0o600)
        try {
          await file.writeFile(data)
          await file.sync()
        } finally {
          await file.close()
        }
        await rename(temp, this.#path)
      } finally {
        await rm(temp, { force: true })
      }
    }).catch(error => { this.#error = error })
  }

  async flush() {
    await this.#pending
    if (this.#error) throw this.#error
  }
}
