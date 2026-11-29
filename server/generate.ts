import { runPiBuilder } from './pi-builder.js';
import { Store } from './store.js';
import { ModelConfig } from './model-config.js';
export class Generator {
    private sessions = new Map<string, any>();
    constructor(private store: Store, private config: ModelConfig, private data: string) { }
    cancel(id: string) { void this.sessions.get(id)?.abort().catch(() => { }); }
    async runTask(id: string, remaining = Infinity) { const token = await this.store.claim(id, remaining); if (!token)
        return; await runPiBuilder(this.store, this.config, this.data, id, this.sessions, undefined, token); }
}
