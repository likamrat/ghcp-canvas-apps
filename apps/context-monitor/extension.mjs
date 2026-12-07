import { joinSession, createCanvas, CanvasError } from "@github/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { readSnapshot } from "./source.mjs";
import { startServer } from "./server.mjs";
import { createSettings } from "./settings.mjs";

const servers = new Map();
const settings = createSettings();
function snapshot() {
    const preferences = settings.read();
    return { ...readSnapshot({ thresholds: preferences.thresholds }), settings: preferences };
}
function action(handler) {
    return (ctx) => {
        try { return handler(ctx); }
        catch (error) {
            throw new CanvasError(error.code ?? "context_monitor_error", error.message);
        }
    };
}
const handlers = {
    snapshot,
    get_settings: () => settings.read(),
    set_thresholds: ctx => settings.update(ctx.input),
};
const [declaration] = manifest.canvases;
const canvas = createCanvas({
            ...declaration,
            actions: declaration.actions.map(entry => ({ ...entry, handler: action(handlers[entry.name]) })),
            open: async (ctx) => {
                let entry = servers.get(ctx.instanceId);
                if (!entry) {
                    entry = await startServer(snapshot, settings);
                    servers.set(ctx.instanceId, entry);
                }
                return { title: "Context Monitor", url: entry.url };
            },
            onClose: async (ctx) => {
                const entry = servers.get(ctx.instanceId);
                if (entry && !entry.hasBrowserWindow()) {
                    servers.delete(ctx.instanceId);
                    await entry.close();
                }
            },
});
await joinSession({ canvases: [canvas] });
