import { joinSession, createCanvas, CanvasError } from "@github/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { createCatalog } from "./source.mjs";
import { queryArtifacts } from "./model.mjs";
import { startServer } from "./server.mjs";

const catalog = createCatalog();
const servers = new Map();
const handler = callback => async context => {
    try { return await callback(context); }
    catch (error) { throw new CanvasError(error.code ?? "artifacts_error", error.message); }
};
const handlers = {
    list_sessions: ({ sessionId }) => catalog.sessions(sessionId),
    async query_artifacts({ input }) {
        const { sessionId, includeChildren, includeArchived, offset = 0, limit = 16, ...filters } = input;
        queryArtifacts([], filters);
        const result = await catalog.artifacts(sessionId, { includeChildren, includeArchived });
        const matching = queryArtifacts(result.artifacts, filters);
        return { sessionId: result.sessionId, artifacts: matching.slice(offset, offset + limit), total: result.artifacts.length,
            matching: matching.length, offset, limit, warnings: result.warnings, collectedAt: result.collectedAt };
    },
    get_artifact: ({ input }) => catalog.metadata(input.id),
    async read_artifact({ input: { id, version, offset = 0, limit = 10000 } }) {
        const result = await catalog.read(id, { version });
        return { metadata: result.metadata, content: result.content?.slice(offset, offset + limit) ?? null,
            offset, totalCharacters: result.content?.length ?? 0, more: (result.content?.length ?? 0) > offset + limit };
    },
    register_artifact: ({ input, sessionId }) => catalog.publish({ ...input, sessionId: input.sessionId ?? sessionId }),
    list_revisions: ({ input }) => catalog.revisions(input.id),
    set_pinned: ({ input }) => catalog.pin(input.id, input.pinned),
};
const [declaration] = manifest.canvases;
const canvas = createCanvas({
    ...declaration,
    actions: declaration.actions.map(entry => ({ ...entry, handler: handler(handlers[entry.name]) })),
    open: async context => {
        let entry = servers.get(context.instanceId);
        if (!entry) {
            const source = createCatalog();
            try {
                entry = { ...await startServer(source, { sessionId: context.input?.sessionId ?? context.sessionId }), source };
                servers.set(context.instanceId, entry);
            } catch (error) { source.close(); throw error; }
        }
        return { title: "Artifacts", url: entry.url };
    },
    onClose: async ({ instanceId }) => {
        const entry = servers.get(instanceId);
        if (entry && !entry.hasBrowserWindow()) {
            servers.delete(instanceId);
            await entry.close();
            entry.source.close();
        }
    },
});
await joinSession({ canvases: [canvas] });
