import { joinSession, createCanvas, CanvasError } from "@github/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { createCatalog } from "./source.mjs";
import { queryImages } from "./model.mjs";
import { startServer } from "./server.mjs";

const servers = new Map();
const catalog = createCatalog();
const action = (handler) => async (ctx) => {
    try { return await handler(ctx); }
    catch (error) { throw new CanvasError(error.code ?? "screenshots_error", error.message); }
};

const handlers = {
    list_sessions: () => catalog.sessions(),
    async query_images({ input }) {
        const { sessionId, includeChildren, includeArchived, offset = 0, limit = 8, ...filters } = input;
        queryImages([], filters);
        catalog.sessions();
        const result = await catalog.images(sessionId, { includeChildren, includeArchived });
        const query = queryImages(result.images, filters);
        return { sessionId: result.sessionId, images: query.images.slice(offset, offset + limit),
            total: query.total, matching: query.images.length, offset, limit,
            warnings: result.warnings, collectedAt: result.collectedAt };
    },
    get_image: ({ input }) => catalog.metadata(input.id),
};
const [declaration] = manifest.canvases;
const canvas = createCanvas({
        ...declaration,
        actions: declaration.actions.map(entry => ({ ...entry, handler: action(handlers[entry.name]) })),
        open: async (ctx) => {
            let entry = servers.get(ctx.instanceId);
            if (!entry) {
                entry = await startServer(createCatalog(), { sessionId: ctx.input?.sessionId ?? ctx.sessionId });
                servers.set(ctx.instanceId, entry);
            }
            return { title: "Screenshots", url: entry.url };
        },
        onClose: async ({ instanceId }) => {
            const entry = servers.get(instanceId);
            if (entry && !entry.hasBrowserWindow()) { servers.delete(instanceId); await entry.close(); }
        },
});
await joinSession({ canvases: [canvas] });
