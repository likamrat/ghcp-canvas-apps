import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readCopilotSessions } from "./sessions.mjs";
import { statusColorPattern } from "./status-color.mjs";

const text = (maxLength, minLength = 1) => ({ type: "string", minLength, maxLength });
const object = (properties, required = Object.keys(properties)) =>
    ({ type: "object", properties, required, additionalProperties: false });
const boardId = text(64);
const itemId = text(64);
const boardName = text(100);
const sessionId = text(128, 0);
const version = { type: "integer", minimum: 1 };
const boardKey = object({ boardId });
const fields = { title: text(160), statusId: text(64), owner: text(100, 0), note: text(2000, 0), url: text(2048, 0) };
const itemKey = { boardId, itemId, version };
const statusFields = { label: text(32), tooltip: text(200, 0), color: { ...text(7, 7), pattern: statusColorPattern } };
const statusUpdate = { statusId: text(64), version, changes: { ...object(statusFields, []), minProperties: 1 } };
export const openSchema = { ...object({ boardId, boardName }, []), maxProperties: 1 };
export const actions = {
    list_boards: ["Find named trackers saved on this computer.", object({})],
    create_board: ["Create a named tracker. Optionally link a Copilot session by ID from list_sessions.", object({
        name: boardName, sessionId,
    }, ["name"])],
    list_sessions: ["List local Copilot session names and IDs available to link to a tracker.", object({})],
    set_board_session: ["Set the linked Copilot session by ID on user request. Use an empty sessionId to unlink.", object({ boardId, sessionId })],
    get_board: ["Read a tracker's summary items, status IDs, and current item versions. Set includeDetails to true only when drill-down is needed.", object({
        boardId, includeDetails: { type: "boolean" },
    }, ["boardId"])],
    add_status: ["Add a filterable status with an optional hover tip and #RRGGBB color.", object({
        boardId, ...statusFields,
    }, ["boardId", "label"])],
    update_status: ["Edit a status without changing its ID. Use the version from get_board and send only changed fields. An empty tooltip clears the description.", object({
        boardId, ...statusUpdate,
    })],
    save_statuses: ["Save multiple status edits and optionally one new status in one transaction. Each edit uses the version from get_board. A conflict rejects the entire save.", {
        ...object({
            boardId,
            updates: { type: "array", minItems: 1, items: object(statusUpdate) },
            newStatus: object(statusFields, ["label"]),
        }, ["boardId"]),
        minProperties: 2,
    }],
    add_items: ["Add work items at summary level by default. Supply parentId only for an explicitly wanted detail under a summary item. Use status IDs from get_board.", object({
        boardId,
        items: { type: "array", minItems: 1, maxItems: 50, items: object({ ...fields, parentId: itemId }, ["title"]) },
    })],
    update_item: ["Patch one item using its current version from get_board. Send only changed fields; never retry a conflict without rereading.", object({
        ...itemKey, changes: { ...object({ ...fields, hidden: { type: "boolean" } }, []), minProperties: 1 },
    })],
    remove_item: ["Permanently remove one item only on explicit user request. Use the current item version from get_board.", object(itemKey)],
};

const defaults = [
    ["todo", "To do", "neutral", "Work has not started."],
    ["in-progress", "In progress", "amber", "Work is underway."],
    ["in-review", "In review", "purple", "Work is ready for feedback or is being reviewed."],
    ["packaged", "Packaged", "blue", "A package was built and checked. That does not mean it was merged or deployed."],
    ["ready-to-merge", "Ready to merge", "teal", "Review is complete and the change is ready to merge."],
    ["awaiting-deployment", "Awaiting deployment", "amber", "The change is merged, but is not live in the target environment yet."],
    ["verified-live", "Verified live", "green", "The deployment was verified in the target environment."],
    ["blocked", "Blocked", "red", "Work cannot continue until a blocker is resolved."],
    ["paused", "Paused", "amber", "Work is intentionally on hold."],
    ["done", "Done", "green", "Work is complete."],
];

export class TrackerError extends Error {
    constructor(code, message, status) {
        super(message);
        this.code = code;
        this.status = status;
    }
}

function invalid(message) {
    throw new TrackerError("invalid_input", message, 400);
}

function validate(schema, value, field = "Input") {
    switch (schema.type) {
        case "object": {
            if (!value || typeof value !== "object" || Array.isArray(value)) invalid(`${field} must be an object.`);
            const keys = Object.keys(value);
            if (keys.length < (schema.minProperties ?? 0) || keys.length > (schema.maxProperties ?? Infinity)) {
                invalid(`${field} has the wrong number of fields.`);
            }
            for (const key of schema.required) {
                if (!Object.hasOwn(value, key)) invalid(`${key} is required.`);
            }
            return Object.fromEntries(keys.map(key => {
                if (!Object.hasOwn(schema.properties, key)) invalid(`Unexpected field: ${key}.`);
                return [key, validate(schema.properties[key], value[key], key)];
            }));
        }
        case "array":
            if (!Array.isArray(value) || value.length < schema.minItems || value.length > schema.maxItems) {
                invalid(`${field} must contain between ${schema.minItems} and ${schema.maxItems} entries.`);
            }
            return value.map(entry => validate(schema.items, entry, field));
        case "string": {
            if (typeof value !== "string") invalid(`${field} must be text.`);
            const trimmed = value.trim();
            if (trimmed.length < schema.minLength || value.length > schema.maxLength || trimmed.includes("\0")) {
                invalid(`${field} must be between ${schema.minLength} and ${schema.maxLength} characters without null characters.`);
            }
            if (schema.pattern && !new RegExp(schema.pattern).test(trimmed)) invalid(`${field} must be a #RRGGBB hex color.`);
            return trimmed;
        }
        case "integer":
            if (!Number.isSafeInteger(value) || value < schema.minimum) invalid(`${field} must be a positive integer.`);
            return value;
        case "boolean":
            if (typeof value !== "boolean") invalid(`${field} must be true or false.`);
            return value;
        default:
            throw new Error(`Unsupported Tracker schema type: ${schema.type}`);
    }
}

const nameKey = (name) => name.normalize("NFC").toLowerCase();
const defaultsById = new Map(defaults.map(([id, , tone, tooltip], index) => [id, { id, tone, tooltip, index }]));
const defaultStatuses = new Map(defaults.map(([id, label]) => [nameKey(label), defaultsById.get(id)]));

function builtInStatus(status) {
    return defaultsById.get(status.defaultId ?? status.id) ?? defaultStatuses.get(nameKey(status.label));
}

function statusPresentation({ defaultId, ...status }) {
    const label = nameKey(status.label);
    const builtin = builtInStatus({ ...status, defaultId });
    const waitingForAccessibility = label === "awaiting accessibility" || label === "awaiting accessibility sign-off";
    return {
        ...status,
        tone: builtin?.tone ?? (waitingForAccessibility ? "amber" : status.tone),
        tooltip: status.tooltip ?? builtin?.tooltip ?? null,
    };
}

function validateUrl(url) {
    if (!url) return;
    const parsed = URL.parse(url);
    if (!parsed || !["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) {
        invalid("Use an HTTP or HTTPS link without credentials.");
    }
}

export function createStore(path = join(
    process.env.COPILOT_HOME || join(homedir(), ".copilot"),
    "extensions", "tracker-data", "artifacts", "tracker.sqlite",
), { readSessions = readCopilotSessions } = {}) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    db.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS boards (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, nameKey TEXT NOT NULL UNIQUE, createdAt TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS statuses (
            boardId TEXT NOT NULL REFERENCES boards(id), id TEXT NOT NULL, label TEXT NOT NULL,
            labelKey TEXT NOT NULL, tone TEXT NOT NULL,
            PRIMARY KEY (boardId, id), UNIQUE (boardId, labelKey)
        );
        CREATE TABLE IF NOT EXISTS items (
            id TEXT PRIMARY KEY, boardId TEXT NOT NULL, statusId TEXT NOT NULL,
            title TEXT NOT NULL, owner TEXT NOT NULL, note TEXT NOT NULL, url TEXT NOT NULL,
            createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
            FOREIGN KEY (boardId, statusId) REFERENCES statuses(boardId, id)
        );
        CREATE INDEX IF NOT EXISTS items_by_board ON items(boardId);
    `);

    function transaction(mode, run) {
        db.exec(mode);
        try {
            const result = run();
            db.exec("COMMIT");
            return result;
        } catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }
    }

    transaction("BEGIN IMMEDIATE", () => {
        const columns = db.prepare("PRAGMA table_info(items)").all();
        if (!columns.some(column => column.name === "parentId")) {
            db.exec("ALTER TABLE items ADD COLUMN parentId TEXT REFERENCES items(id) ON DELETE RESTRICT");
        }
        if (!columns.some(column => column.name === "hidden")) {
            db.exec("ALTER TABLE items ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1))");
        }
        db.exec("CREATE INDEX IF NOT EXISTS items_by_parent ON items(parentId)");
        const boardColumns = db.prepare("PRAGMA table_info(boards)").all();
        if (!boardColumns.some(column => column.name === "sessionId")) {
            db.exec("ALTER TABLE boards ADD COLUMN sessionId TEXT; ALTER TABLE boards ADD COLUMN sessionName TEXT");
        }
        const statusColumns = new Set(db.prepare("PRAGMA table_info(statuses)").all().map(({ name }) => name));
        for (const [name, definition] of [["tooltip", "TEXT"], ["color", "TEXT"], ["defaultId", "TEXT"], ["version", "INTEGER NOT NULL DEFAULT 1"]]) {
            if (!statusColumns.has(name)) db.exec(`ALTER TABLE statuses ADD COLUMN ${name} ${definition}`);
        }
        const backfillStatus = db.prepare(`
            INSERT INTO statuses (boardId, id, label, labelKey, tone, tooltip)
            SELECT b.id, ?, ?, ?, ?, ? FROM boards b
            WHERE NOT EXISTS (SELECT 1 FROM statuses s WHERE s.boardId = b.id AND s.defaultId = ?)
            ON CONFLICT DO NOTHING
        `);
        for (const [id, label, tone, tooltip] of defaults) backfillStatus.run(id, label, nameKey(label), tone, tooltip, id);
    });

    function sessions() {
        try {
            return readSessions();
        } catch (error) {
            console.error("Tracker session metadata:", error.message);
            throw new TrackerError("copilot_sessions_unavailable",
                "Copilot sessions are unavailable right now. You can still use a tracker without a linked session.", 503);
        }
    }

    function resolveSession(id) {
        if (!id) return [null, null];
        const session = sessions().find(entry => entry.id === id || entry.aliases.includes(id));
        if (!session) throw new TrackerError("copilot_session_not_found", "That Copilot session was not found. Reopen the picker and choose another session.", 404);
        return [session.id, session.name];
    }

    function requireBoard(id) {
        const board = db.prepare("SELECT id, name, sessionId, sessionName FROM boards WHERE id = ?").get(id);
        if (!board) throw new TrackerError("board_not_found", "Tracker not found. Choose an existing tracker.", 404);
        return board;
    }

    function requireStatus(id, statusId) {
        if (!db.prepare("SELECT 1 FROM statuses WHERE boardId = ? AND id = ?").get(id, statusId)) {
            invalid("Choose a status from this tracker.");
        }
    }

    const insertStatus = db.prepare("INSERT INTO statuses (boardId, id, label, labelKey, tone, tooltip) VALUES (?, ?, ?, ?, ?, ?)");
    const readStatus = db.prepare("SELECT id, label, tone, tooltip, color, defaultId, version FROM statuses WHERE boardId = ? AND id = ?");
    const listBoards = db.prepare("SELECT id, name, sessionId, sessionName FROM boards ORDER BY name COLLATE NOCASE, id");
    const readItem = db.prepare("SELECT * FROM items WHERE id = ?");
    const formatItem = (item) => ({ ...item, hidden: Boolean(item.hidden) });
    const changed = () => new TrackerError("item_changed",
        "This item changed or was removed in another chat. Reopen it before trying again.", 409);

    function addStatus(boardId, { label, tooltip, color }) {
        const id = randomUUID();
        const result = db.prepare(`INSERT INTO statuses (boardId, id, label, labelKey, tone, tooltip, color)
            VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(boardId, labelKey) DO NOTHING`)
            .run(boardId, id, label, nameKey(label), "neutral", tooltip ?? null, color?.toLowerCase() ?? null);
        if (!result.changes) throw duplicateStatus(label);
        return statusPresentation(readStatus.get(boardId, id));
    }

    function duplicateStatus(label) {
        return new TrackerError("duplicate_status", `A status named "${label}" already exists on this tracker.`, 409);
    }

    function saveStatuses(boardId, updates = [], newStatus) {
        return transaction("BEGIN IMMEDIATE", () => {
            requireBoard(boardId);
            const edits = new Map();
            for (const { statusId, version, changes } of updates) {
                if (edits.has(statusId)) invalid("Include each status only once.");
                const status = readStatus.get(boardId, statusId);
                if (!status) throw new TrackerError("status_not_found", "That status is not on this tracker.", 404);
                if (status.version !== version) {
                    throw new TrackerError("status_changed", `"${status.label}" changed in another view. No status changes were saved. Reopen Manage statuses to edit the latest version.`, 409);
                }
                edits.set(statusId, { status, changes });
            }
            const labels = new Set();
            const finalLabels = db.prepare("SELECT id, label FROM statuses WHERE boardId = ?").all(boardId)
                .map(({ id, label }) => edits.get(id)?.changes.label ?? label);
            if (newStatus) finalLabels.push(newStatus.label);
            for (const label of finalLabels) {
                const key = nameKey(label);
                if (labels.has(key)) throw duplicateStatus(label);
                labels.add(key);
            }

            // Free renamed keys before writing the final names, so valid renames can swap names.
            const reserveKey = db.prepare("UPDATE statuses SET labelKey = char(0) || id WHERE boardId = ? AND id = ?");
            for (const [id, { status, changes }] of edits) {
                if (changes.label && nameKey(changes.label) !== nameKey(status.label)) reserveKey.run(boardId, id);
            }
            const update = db.prepare(`UPDATE statuses SET label = ?, labelKey = ?, tone = ?, tooltip = ?, color = ?, defaultId = ?, version = version + 1
                WHERE boardId = ? AND id = ?`);
            const statuses = [];
            for (const [id, { status, changes }] of edits) {
                const label = changes.label ?? status.label;
                update.run(label, nameKey(label), statusPresentation(status).tone,
                    changes.tooltip ?? status.tooltip, changes.color?.toLowerCase() ?? status.color,
                    builtInStatus(status)?.id ?? null, boardId, id);
                statuses.push(statusPresentation(readStatus.get(boardId, id)));
            }
            if (newStatus) statuses.push(addStatus(boardId, newStatus));
            return { statuses };
        });
    }

    return {
        close: () => db.close(),
        deleteBoard(raw) {
            const { boardId } = validate(boardKey, raw);
            return transaction("BEGIN IMMEDIATE", () => {
                requireBoard(boardId);
                db.prepare("DELETE FROM items WHERE boardId = ? AND parentId IS NOT NULL").run(boardId);
                db.prepare("DELETE FROM items WHERE boardId = ?").run(boardId);
                db.prepare("DELETE FROM statuses WHERE boardId = ?").run(boardId);
                db.prepare("DELETE FROM boards WHERE id = ?").run(boardId);
                return { id: boardId };
            });
        },
        resolveOpen(input = {}) {
            const { boardId, boardName } = validate(openSchema, input);
            if (boardId) return requireBoard(boardId);
            if (!boardName) return null;
            const board = db.prepare("SELECT id, name FROM boards WHERE nameKey = ?").get(nameKey(boardName));
            if (!board) throw new TrackerError("board_not_found", "No tracker has that name. Use list_boards to find it.", 404);
            return board;
        },
        run(name, raw = {}, currentSessionId) {
            if (!Object.hasOwn(actions, name)) invalid("Unknown Tracker action.");
            const input = validate(actions[name][1], raw);
            const now = new Date().toISOString();
            switch (name) {
                case "list_boards":
                    return { boards: listBoards.all() };
                case "list_sessions":
                    return { sessions: sessions().map(({ id, name, aliases, archived }) => ({
                        id, name, archived, current: aliases.includes(currentSessionId),
                    })) };
                case "set_board_session": {
                    requireBoard(input.boardId);
                    const link = resolveSession(input.sessionId);
                    db.prepare("UPDATE boards SET sessionId = ?, sessionName = ? WHERE id = ?").run(...link, input.boardId);
                    return requireBoard(input.boardId);
                }
                case "create_board": {
                    const link = resolveSession(input.sessionId);
                    return transaction("BEGIN IMMEDIATE", () => {
                        const id = randomUUID();
                        const { name } = input;
                        const result = db.prepare(`INSERT INTO boards (id, name, nameKey, createdAt, sessionId, sessionName)
                            VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(nameKey) DO NOTHING`)
                            .run(id, name, nameKey(name), now, ...link);
                        if (!result.changes) throw new TrackerError("duplicate_board", "A tracker with that name already exists.", 409);
                        for (const [statusId, label, tone, tooltip = null] of defaults) {
                            insertStatus.run(id, statusId, label, nameKey(label), tone, tooltip);
                        }
                        return requireBoard(id);
                    });
                }
                case "get_board":
                    return transaction("BEGIN", () => ({
                        board: requireBoard(input.boardId),
                        statuses: db.prepare("SELECT id, label, tone, tooltip, color, defaultId, version FROM statuses WHERE boardId = ? ORDER BY rowid").all(input.boardId)
                            .sort((a, b) => (builtInStatus(a)?.index ?? defaults.length) - (builtInStatus(b)?.index ?? defaults.length))
                            .map(statusPresentation),
                        items: db.prepare(input.includeDetails
                            ? "SELECT * FROM items WHERE boardId = ? ORDER BY rowid"
                            : "SELECT * FROM items WHERE boardId = ? AND parentId IS NULL ORDER BY rowid").all(input.boardId).map(formatItem),
                    }));
                case "add_status": {
                    const { boardId, ...newStatus } = input;
                    return saveStatuses(boardId, [], newStatus).statuses[0];
                }
                case "update_status": {
                    const { boardId, ...update } = input;
                    return saveStatuses(boardId, [update]).statuses[0];
                }
                case "save_statuses":
                    return saveStatuses(input.boardId, input.updates, input.newStatus);
                case "add_items":
                    return transaction("BEGIN IMMEDIATE", () => {
                        const { boardId, items } = input;
                        requireBoard(boardId);
                        const insert = db.prepare(`
                            INSERT INTO items (id, boardId, statusId, title, owner, note, url, createdAt, updatedAt, parentId)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        `);
                        return {
                            items: items.map(({ title, statusId = "todo", owner = "", note = "", url = "", parentId = null }) => {
                                requireStatus(boardId, statusId);
                                validateUrl(url);
                                if (parentId && !db.prepare(
                                    "SELECT 1 FROM items WHERE id = ? AND boardId = ? AND parentId IS NULL"
                                ).get(parentId, boardId)) invalid("Choose a summary item from this tracker as the parent.");
                                const id = randomUUID();
                                insert.run(id, boardId, statusId, title, owner, note, url, now, now, parentId);
                                return formatItem(readItem.get(id));
                            }),
                        };
                    });
                case "update_item":
                    return transaction("BEGIN IMMEDIATE", () => {
                        const { boardId, itemId, version, changes } = input;
                        const { title, statusId, owner, note, url, hidden } = changes;
                        if (url !== undefined) validateUrl(url);
                        if (statusId !== undefined) requireStatus(boardId, statusId);
                        const result = db.prepare(`
                            UPDATE items SET title = COALESCE(?, title), statusId = COALESCE(?, statusId),
                                owner = COALESCE(?, owner), note = COALESCE(?, note), url = COALESCE(?, url),
                                hidden = COALESCE(?, hidden),
                                updatedAt = ?, version = version + 1 WHERE boardId = ? AND id = ? AND version = ?
                        `).run(title ?? null, statusId ?? null, owner ?? null, note ?? null, url ?? null,
                            hidden === undefined ? null : Number(hidden), now, boardId, itemId, version);
                        if (!result.changes) throw changed();
                        return formatItem(readItem.get(itemId));
                    });
                case "remove_item":
                    return transaction("BEGIN IMMEDIATE", () => {
                        const { boardId, itemId, version } = input;
                        const item = readItem.get(itemId);
                        if (item?.boardId !== boardId || item.version !== version) throw changed();
                        if (db.prepare("SELECT 1 FROM items WHERE parentId = ?").get(itemId)) {
                            throw new TrackerError("item_has_details",
                                "This item still has subtasks. Open the subtasks and remove them first, or keep this item.", 409);
                        }
                        db.prepare("DELETE FROM items WHERE id = ?").run(itemId);
                        return { id: itemId };
                    });
            }
        },
    };
}
