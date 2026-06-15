import { requireModelCorpus } from "../Domain/corpus.ts"

export class LocalModelCorpusStore {
  constructor(private readonly path: string) {}

  async read() {
    return requireModelCorpus(await Bun.file(this.path).json())
  }
}
