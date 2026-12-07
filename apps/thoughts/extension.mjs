import { joinSession, createCanvas, CanvasError } from "@github/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { createStore } from "./store.mjs";
import { startServer } from "./server.mjs";

const store = createStore();
const servers = new Map();
const [declaration] = manifest.canvases;
const canvas = createCanvas({
            ...declaration,
            actions: declaration.actions.map(action => ({
                ...action,
                handler: (ctx) => {
                    try {
                        return store.run(action.name, ctx.input ?? {});
                    } catch (error) {
                        throw new CanvasError(error.code ?? "idea_inbox_error", error.message);
                    }
                },
            })),
            open: async (ctx) => {
                let entry = servers.get(ctx.instanceId);
                if (!entry) {
                    entry = await startServer(store);
                    servers.set(ctx.instanceId, entry);
                }
                return { title: "Thoughts", url: entry.url };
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
