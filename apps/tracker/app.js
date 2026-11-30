import { createRefreshCycle } from "./refresh.mjs";
import { hexToHsl, hslToHex, statusColorPattern, statusTextColor } from "./status-color.mjs";

const byId = id => document.getElementById(id);
const token = document.querySelector('meta[name="tracker-token"]').content;
const pageUrl = new URL(location.href);
const boardMenu = byId("board-menu");
const boardMenuButton = byId("board-menu-button");
const boardSearch = byId("board-search");
const boardOptions = byId("board-options");
const columnsMenu = byId("columns-menu");
const tableWrap = byId("table-wrap");
const columnHeaders = [...tableWrap.querySelectorAll("thead th")];
const columnWidths = new Map();
const resizeMenu = byId("resize-column-menu");
const resetWidths = byId("reset-column-widths");
const statusFilter = byId("status-filter");
const statusFilterOptions = byId("status-filter-options");
const statusFilterChoices = byId("status-filter-choices");
const selectedStatuses = new Set();
const statusCounts = byId("status-counts");
const clearFiltersButton = byId("clear-filters");
const showHidden = byId("show-hidden");
const toggleSubtasks = byId("toggle-subtasks");
const expandedParents = new Set();
const expandedNotes = new Set();
const hiddenColumns = new Set();
const search = byId("search");
const rows = byId("rows");
const nameDialog = byId("name-dialog");
const sessionSearch = byId("session-search");
const sessionOptions = byId("session-options");
const itemDialog = byId("item-dialog");
const removeDialog = byId("remove-dialog");
const nameForm = byId("name-form");
const statusDialog = byId("status-dialog");
const statusForm = byId("status-form");
const statusChoice = byId("status-choice");
const statusName = byId("status-name");
const statusTip = byId("status-tip");
const statusHex = byId("status-hex");
const statusNativeColor = byId("status-native-color");
const statusWheel = byId("status-wheel");
const wheelMarker = byId("status-wheel-marker");
const wheelSpectrum = byId("status-wheel-spectrum");
const wheelContext = wheelSpectrum.getContext("2d", { willReadFrequently: true });
const statusPreview = byId("status-preview");
const colorSliders = ["status-hue", "status-saturation", "status-lightness"].map(byId);
const validStatusColor = new RegExp(statusColorPattern);
const itemForm = byId("item-form");
const removeForm = byId("remove-form");
let preferredId = pageUrl.searchParams.get("board");
let boards = [], data = null, snapshot = "", revision = 0, reading = false, saving = false;
let naming, editing, deleting, statusEditor, statusDraft;
const autoRefresh = byId("auto-refresh");
const refreshCycle = createRefreshCycle({
    refresh() {
        if (document.querySelector("dialog[open], .board-menu:popover-open, .column-resize.dragging")) {
            refreshCycle.setInterval(Number(autoRefresh.value));
            return;
        }
        void load();
    },
});

async function post(path, input) {
    const response = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json", "x-tracker-token": token },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(12000),
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error), { code: result.code });
    return result;
}
const action = (name, input = {}) => post("/api", { action: name, input });

function showMessage(element, message) {
    element.textContent = message;
    element.hidden = !message;
}

function readableError(error) {
    return ["TimeoutError", "TypeError"].includes(error.name)
        ? "Tracker could not reach its local service. Refresh and try again."
        : error.message;
}

function setOptions(select, entries, selected) {
    select.replaceChildren(...entries.map(([id, label]) => new Option(label, id)));
    if (entries.some(([id]) => id === selected)) select.value = selected;
}

function renderBoardMenu(selected) {
    byId("board-menu-label").textContent = selected?.name ?? "Trackers";
    boardMenuButton.ariaLabel = selected ? `Trackers: ${selected.name}` : "Trackers";
    const linkSession = byId("board-session");
    boardMenu.querySelector(".board-menu-actions").hidden = !selected;
    byId("delete-board").hidden = !selected;
    linkSession.hidden = !selected;
    byId("board-session-action").textContent = selected?.sessionId ? "Change linked session" : "Link Copilot session";
    linkSession.dataset.tip = selected?.sessionId
        ? "Change or remove this tracker's session link. The tracker stays open."
        : "Associate this tracker with a Copilot session.";
    renderBoardOptions(selected?.id);
}

function renderBoardOptions(currentId = data?.board.id) {
    const query = boardSearch.value.trim().normalize("NFC").toLowerCase();
    const matches = boards
        .filter(({ name, sessionName }) => [name, sessionName].some(text => text?.normalize("NFC").toLowerCase().includes(query)))
        .sort((a, b) => Number(b.id === currentId) - Number(a.id === currentId) || a.name.localeCompare(b.name));
    boardOptions.replaceChildren(...matches.map(({ id, name, sessionName }) => {
        const entry = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.boardId = id;
        const title = document.createElement("span");
        title.className = "board-option-name";
        title.textContent = name;
        button.append(title);
        if (id === currentId) {
            button.ariaCurrent = "true";
            const badge = document.createElement("span");
            badge.className = "board-option-current";
            badge.ariaHidden = "true";
            badge.textContent = "Open";
            button.append(badge);
        }
        if (sessionName) {
            const session = document.createElement("span");
            session.className = "board-option-session";
            session.textContent = `Session: ${sessionName}`;
            button.append(session);
        }
        entry.append(button);
        return entry;
    }));
    boardOptions.parentElement.scrollTop = 0;
    showMessage(byId("board-search-empty"), matches.length ? "" : query ? "No matching trackers." : "No saved trackers yet.");
}

function positionMenu(menu, button, opening = false) {
    if (!opening && !menu.matches(":popover-open")) return;
    if (opening) menu.classList.add("measuring");
    const trigger = button.getBoundingClientRect();
    const below = innerHeight - trigger.bottom - 16;
    const above = trigger.top - 16;
    menu.style.removeProperty("max-height");
    const openBelow = below >= menu.offsetHeight || below >= above;
    menu.style.maxHeight = `min(26rem, ${Math.max(0, openBelow ? below : above)}px)`;
    menu.style.left = `${Math.max(12, Math.min(trigger.left, innerWidth - menu.offsetWidth - 12))}px`;
    menu.style.top = openBelow ? `${trigger.bottom + 5}px` : "auto";
    menu.style.bottom = openBelow ? "auto" : `${innerHeight - trigger.top + 5}px`;
    if (opening) menu.classList.remove("measuring");
}

function setBoardUrl(id) {
    if (id) pageUrl.searchParams.set("board", id);
    else pageUrl.searchParams.delete("board");
    history.replaceState(null, "", pageUrl);
}

function showWelcome(message) {
    byId("board").hidden = true;
    showMessage(byId("welcome"), message);
}

async function load({ manual = false } = {}) {
    const current = ++revision;
    const oldBoard = data?.board.id;
    reading = true;
    refreshCycle.setBusy(true);
    if (manual) byId("refresh").disabled = true;
    try {
        const { boards: available } = await action("list_boards");
        if (current !== revision) return;
        const target = available.find(board => board.id === preferredId) ?? available[0];
        const next = target ? await action("get_board", { boardId: target.id, includeDetails: true }) : null;
        if (current !== revision) return;
        const nextSnapshot = JSON.stringify([available, next]);
        preferredId = target?.id ?? null;
        setBoardUrl(preferredId);
        if (byId("error").textContent) showMessage(byId("error"), "");
        if (snapshot === nextSnapshot) return;
        snapshot = nextSnapshot;
        if (oldBoard !== target?.id || JSON.stringify(boards) !== JSON.stringify(available)) {
            boards = available;
            renderBoardMenu(target);
        }
        boardMenuButton.disabled = false;
        const previousStatuses = data?.statuses;
        data = next;
        if (!data) {
            showWelcome("No trackers yet. Choose New tracker from the Trackers menu to get started.");
            return;
        }
        if (oldBoard !== target.id) {
            clearFilters();
            showHidden.checked = false;
            expandedParents.clear();
            expandedNotes.clear();
        }
        if (oldBoard !== target.id || !previousStatuses || previousStatuses.length !== data.statuses.length ||
            data.statuses.some(({ id, label }, index) => id !== previousStatuses[index].id || label !== previousStatuses[index].label)) {
            renderStatusFilterChoices(data.statuses);
        }
        byId("board-title").textContent = data.board.name;
        showMessage(byId("board-session-name"), data.board.sessionName ? `Copilot session: ${data.board.sessionName}` : "");
        byId("welcome").hidden = true;
        byId("board").hidden = false;
        renderRows();
    } catch (error) {
        if (current !== revision) return;
        preferredId = oldBoard ?? null;
        showMessage(byId("error"), readableError(error));
        if (!snapshot || byId("board").hidden) showWelcome("Could not load trackers. Use Refresh to try again.");
    } finally {
        if (current === revision) {
            reading = false;
            refreshCycle.setBusy(saving);
        }
        if (manual) byId("refresh").disabled = false;
    }
}

function clearFilters() {
    search.value = "";
    selectedStatuses.clear();
}

function renderStatusFilterChoices(statuses) {
    const available = new Set(statuses.map(({ id }) => id));
    for (const id of selectedStatuses) if (!available.has(id)) selectedStatuses.delete(id);
    statusFilterChoices.replaceChildren(...statuses.map(({ id, label }) => {
        const choice = document.createElement("label");
        choice.className = "check-filter";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.value = id;
        choice.append(checkbox, label);
        return choice;
    }));
}

function syncStatusFilter() {
    const size = selectedStatuses.size;
    byId("status-filter-value").textContent = size === 0 ? "All statuses"
        : size === 1 ? data.statuses.find(({ id }) => selectedStatuses.has(id)).label
            : `${size} selected`;
    for (const checkbox of statusFilterChoices.querySelectorAll("input")) {
        checkbox.checked = selectedStatuses.has(checkbox.value);
    }
}

function renderNote(container, item, layout) {
    container.hidden = hiddenColumns.has("update");
    if (!item.note) return;
    const expanded = expandedNotes.has(item.id);
    const text = document.createElement("p");
    text.className = expanded ? "note-text note-expanded" : "note-text";
    text.id = `note-${layout}-${item.id}`;
    text.textContent = item.note;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "note-toggle";
    button.hidden = true;
    button.textContent = expanded ? "Show less" : "Show more";
    button.ariaLabel = `${button.textContent} of the update for ${item.title}`;
    button.ariaExpanded = String(expanded);
    button.setAttribute("aria-controls", text.id);
    button.dataset.focus = `note-${layout}-${item.id}`;
    button.addEventListener("click", () => {
        if (!expandedNotes.delete(item.id)) expandedNotes.add(item.id);
        renderRows();
    });
    const line = document.createElement("div");
    line.className = "copyable";
    line.append(text, copyButton("update", () => item.note, `copy-note-${layout}-${item.id}`, item.title));
    container.append(line, button);
}

function updateNoteControls() {
    const measurements = [...rows.querySelectorAll(".note-toggle")].map(button => {
        const text = byId(button.getAttribute("aria-controls"));
        return [button, text.clientHeight > 0 && (text.classList.contains("note-expanded") || text.scrollHeight > text.clientHeight)];
    });
    for (const [button, visible] of measurements) button.hidden = !visible;
}

function copyWithSelection(text, dialog) {
    const focused = document.activeElement;
    const selection = window.getSelection();
    const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
    const buffer = document.createElement("textarea");
    buffer.className = "visually-hidden clipboard-buffer";
    buffer.value = text;
    buffer.readOnly = true;
    buffer.tabIndex = -1;
    buffer.setAttribute("aria-hidden", "true");
    (dialog ?? document.body).append(buffer);
    try {
        buffer.select();
        return document.execCommand("copy");
    } finally {
        buffer.remove();
        focused?.focus({ preventScroll: true });
        if (selection) {
            selection.removeAllRanges();
            for (const range of ranges) selection.addRange(range);
        }
    }
}

async function copyText(text, dialog) {
    let cause;
    if (navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text);
            return;
        } catch (error) {
            cause = error;
        }
    }
    // The host can block the Clipboard API in a canvas while allowing user-initiated selection copying.
    if (copyWithSelection(text, dialog)) return;
    throw new Error("Clipboard write was denied.", { cause });
}

const copyNoticeTimers = new WeakMap();
function showCopyNotice(notice, message, failed = false) {
    clearTimeout(copyNoticeTimers.get(notice));
    notice.dataset.failed = String(failed);
    notice.textContent = notice.textContent === message ? `${message}\u00a0` : message;
    copyNoticeTimers.set(notice, setTimeout(() => { notice.textContent = ""; }, failed ? 5000 : 2400));
}

function copyButton(field, getText, focusKey, itemTitle) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "copy-control";
    button.dataset.tip = `Copy ${field}`;
    button.ariaLabel = itemTitle ? `Copy ${field} for ${itemTitle}` : `Copy ${field}`;
    if (focusKey) button.dataset.focus = focusKey;
    button.append(byId("copy-icon").content.cloneNode(true));
    const icon = button.querySelector("use");
    let resetTimer;
    button.addEventListener("click", async () => {
        const dialog = button.closest("dialog");
        const notice = byId(dialog ? "item-copy-notice" : "copy-notice");
        hideTip();
        try {
            await copyText(getText(), dialog);
            if (dialog && (!dialog.open || !button.isConnected)) return;
            clearTimeout(resetTimer);
            button.dataset.copied = "";
            icon.setAttribute("href", "/ui-icons.svg#check");
            resetTimer = setTimeout(() => {
                delete button.dataset.copied;
                icon.setAttribute("href", "/ui-icons.svg#copy");
            }, 2000);
            showCopyNotice(notice, "Copied to clipboard");
        } catch (error) {
            console.warn("Tracker: clipboard copy failed.", error);
            if (!dialog || (dialog.open && button.isConnected)) {
                const hint = !dialog && field === "update" ? "Open the item to copy its update manually." : "Select the text to copy it manually.";
                showCopyNotice(notice, `Could not copy. ${hint}`, true);
            }
        }
    });
    return button;
}

const itemCopyFields = [["item-name", "title"], ["item-note", "update"]];
function syncItemCopyControls() {
    for (const [id] of itemCopyFields) {
        byId(`${id}-copy`).firstElementChild.disabled = saving || !byId(id).value.trim();
    }
}

function row(item, status, { parent, contextOnly = false, showSubtasksColumn, subtaskCount = 0, matchingCount = subtaskCount }) {
    const tr = document.createElement("tr");
    const work = document.createElement("th");
    work.scope = "row";
    if (parent || contextOnly) {
        tr.className = parent ? "subtask-row" : "context-row";
        const context = document.createElement("span");
        context.className = "visually-hidden";
        context.textContent = parent ? `Subtask of ${parent.title}: ` : "Parent of matching subtasks: ";
        work.append(context);
    }
    const title = document.createElement("button");
    title.type = "button";
    title.className = "item-name";
    title.dataset.focus = `item-${item.id}`;
    title.textContent = item.title;
    title.addEventListener("click", () => openItem(item));
    const titleLine = document.createElement("div");
    titleLine.className = "copyable";
    titleLine.append(title, copyButton("title", () => item.title, `copy-title-${item.id}`, item.title));
    work.append(titleLine);
    if (item.owner || item.url || item.hidden || parent?.hidden) {
        const meta = document.createElement("div");
        meta.className = "item-meta";
        if (item.hidden || parent?.hidden) {
            const label = document.createElement("span");
            label.className = "item-visibility-label";
            label.textContent = item.hidden ? "Hidden" : "Hidden with parent";
            meta.append(label);
        }
        if (item.owner) {
            const owner = document.createElement("span");
            owner.textContent = item.owner;
            meta.append(owner);
        }
        if (item.url) {
            const link = document.createElement("a");
            link.textContent = "Source";
            link.ariaLabel = `Source for ${item.title} (opens in a new tab)`;
            link.href = item.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.dataset.focus = `source-${item.id}`;
            link.dataset.tip = "Open source in a new tab";
            meta.append(link);
        }
        work.append(meta);
    }
    if (item.note) {
        const note = document.createElement("div");
        note.className = "narrow-note item-note";
        const label = document.createElement("span");
        label.className = "visually-hidden";
        label.textContent = "Latest update: ";
        note.append(label);
        renderNote(note, item, "narrow");
        work.append(note);
    }
    const state = document.createElement("td");
    state.hidden = hiddenColumns.has("status");
    const badge = document.createElement("span");
    badge.className = "status status-tag status-tone";
    applyStatusColor(badge, status);
    badge.textContent = status.label;
    const tip = status.tooltip;
    badge.dataset.tip = tip ? `${status.label}: ${tip}` : status.label;
    badge.tabIndex = 0;
    badge.dataset.focus = `status-${item.id}`;
    state.append(badge);
    if (tip) {
        const description = document.createElement("span");
        description.id = `status-description-${item.id}`;
        description.hidden = true;
        description.textContent = tip;
        badge.setAttribute("aria-describedby", description.id);
        state.append(description);
    }
    const note = document.createElement("td");
    note.className = "wide-note item-note";
    renderNote(note, item, "wide");
    tr.append(work, state, note);
    if (showSubtasksColumn) {
        const cell = document.createElement("td");
        cell.className = "subtasks-cell";
        if (subtaskCount) {
            const expanded = expandedParents.has(item.id);
            const hasPartialMatch = matchingCount > 0 && matchingCount < subtaskCount;
            const count = hasPartialMatch ? matchingCount : subtaskCount;
            const label = hasPartialMatch ? `${count} of ${subtaskCount} subtasks match`
                : `${count} ${count === 1 ? "subtask" : "subtasks"}`;
            const toggle = document.createElement("button");
            toggle.type = "button";
            toggle.className = "subtask-toggle";
            toggle.dataset.focus = `subtasks-${item.id}`;
            toggle.dataset.tip = `${expanded ? "Hide" : "Show"} ${hasPartialMatch ? "matching subtasks" :
                `${count} ${count === 1 ? "subtask" : "subtasks"}`}`;
            toggle.ariaLabel = `${label} for ${item.title}`;
            toggle.ariaExpanded = String(expanded);
            toggle.append(byId("subtask-icon").content.cloneNode(true), String(count));
            toggle.addEventListener("click", () => {
                if (!expandedParents.delete(item.id)) expandedParents.add(item.id);
                renderRows();
            });
            cell.append(toggle);
        }
        tr.append(cell);
    }
    return tr;
}

let statusSummarySnapshot;
function renderStatusSummary(items) {
    const total = items.length;
    byId("board-count").textContent = `${total} ${total === 1 ? "item" : "items"}`;
    byId("status-summary").hidden = !total;
    const counts = new Map();
    for (const { statusId } of items) counts.set(statusId, (counts.get(statusId) ?? 0) + 1);
    const entries = data.statuses.filter(({ id }) => counts.has(id))
        .map(({ id, label, tone, color }) => ({ id, label, tone, color, count: counts.get(id) }));
    const nextSnapshot = JSON.stringify(entries);
    let focused;
    if (nextSnapshot !== statusSummarySnapshot) {
        focused = statusCounts.contains(document.activeElement) && document.activeElement.dataset.statusId;
        renderStatusTags(entries);
        statusSummarySnapshot = nextSnapshot;
    }
    const buttons = [...statusCounts.querySelectorAll("button")];
    for (const button of buttons) {
        button.ariaPressed = String(selectedStatuses.has(button.dataset.statusId));
    }
    if (focused) {
        const replacement = buttons.find(button => button.dataset.statusId === focused);
        (replacement ?? statusFilter).focus({ preventScroll: true });
    }
}

function renderStatusTags(entries) {
    const segments = document.createDocumentFragment();
    const labels = document.createDocumentFragment();
    for (const { id, label, tone, color, count } of entries) {
        const segment = document.createElement("span");
        segment.className = "status-tone";
        applyStatusColor(segment, { tone, color });
        segment.style.flexGrow = String(count);
        segments.append(segment);
        const entry = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "status-filter-tag status-tag status-tone";
        applyStatusColor(button, { tone, color });
        button.dataset.statusId = id;
        const number = document.createElement("strong");
        number.textContent = String(count);
        const text = document.createElement("span");
        text.append(number, ` ${label}`);
        button.append(text, byId("selected-status-icon").content.cloneNode(true));
        entry.append(button);
        labels.append(entry);
    }
    byId("status-distribution").replaceChildren(segments);
    statusCounts.replaceChildren(labels);
}

function applyStatusColor(element, { tone, color }) {
    element.dataset.tone = tone;
    const custom = Boolean(color && validStatusColor.test(color));
    element.classList.toggle("custom-status-color", custom);
    if (custom) {
        element.style.setProperty("--status-hue", color);
        element.style.setProperty("--status-ink", statusTextColor(color));
    } else {
        element.style.removeProperty("--status-hue");
        element.style.removeProperty("--status-ink");
    }
}

function renderStatusColor(hex, wheelPoint) {
    statusNativeColor.value = hex;
    const { status, color } = statusDraft;
    statusDraft.wheelPoint = wheelPoint;
    applyStatusColor(statusPreview, { tone: status?.tone ?? "neutral", color: hex === color ? status?.color : hex });
    const [hue, saturation, lightness] = hexToHsl(hex);
    wheelMarker.hidden = !wheelPoint && (saturation !== 100 || lightness !== 50);
    const radians = hue * Math.PI / 180;
    const [x, y] = wheelPoint ?? [0.5 + 0.4 * Math.sin(radians), 0.5 - 0.4 * Math.cos(radians)];
    statusWheel.style.setProperty("--wheel-x", `${x * 100}%`);
    statusWheel.style.setProperty("--wheel-y", `${y * 100}%`);
}

function setStatusColor(hex, wheelPoint) {
    statusHex.value = hex;
    statusHex.setCustomValidity("");
    statusHex.removeAttribute("aria-invalid");
    hexToHsl(hex).forEach((value, index) => { colorSliders[index].value = String(value); });
    renderStatusColor(hex, wheelPoint);
}

function loadStatusDraft() {
    const id = statusChoice.value;
    statusDraft = statusEditor.drafts.get(id);
    if (!statusDraft) {
        const status = statusEditor.statuses.find(entry => entry.id === id);
        applyStatusColor(statusPreview, { tone: status?.tone ?? "neutral", color: status?.color });
        const color = status?.color ?? defaultStatusColor();
        statusDraft = { id, status, color };
        statusName.value = status?.label ?? "";
        statusTip.value = status?.tooltip ?? "";
        setStatusColor(color);
    } else {
        const { label, tooltip, hex, swatch, sliders, wheelPoint } = statusDraft;
        statusName.value = label;
        statusTip.value = tooltip;
        statusHex.value = hex;
        colorSliders.forEach((input, index) => { input.value = sliders[index]; });
        renderStatusColor(swatch, wheelPoint);
    }
    statusName.setCustomValidity("");
    statusName.removeAttribute("aria-invalid");
    syncStatusHexValidity();
    statusHex.removeAttribute("aria-invalid");
    statusPreview.textContent = statusName.value.trim() || "Status name";
    captureStatusDraft();
}

function statusChanges(draft) {
    const { status, color } = draft;
    const label = draft.label.trim();
    const tooltip = draft.tooltip.trim();
    const hex = draft.hex.trim().toLowerCase();
    return {
        ...(label !== (status?.label ?? "") ? { label } : {}),
        ...(tooltip !== (status?.tooltip ?? "") ? { tooltip } : {}),
        ...(hex !== color ? { color: hex } : {}),
    };
}

function captureStatusDraft() {
    Object.assign(statusDraft, {
        label: statusName.value, tooltip: statusTip.value, hex: statusHex.value,
        swatch: statusNativeColor.value, sliders: colorSliders.map(input => input.value),
    });
    const { id, status } = statusDraft;
    const dirty = Object.keys(statusChanges(statusDraft)).length > 0;
    if (dirty) statusEditor.drafts.set(id, statusDraft);
    else statusEditor.drafts.delete(id);

    const option = [...statusChoice.options].find(option => option.value === id);
    const label = status?.label ?? "New status";
    const optionText = dirty ? `${label} (unsaved)` : label;
    if (option.textContent !== optionText) option.textContent = optionText;
    const count = statusEditor.drafts.size;
    const pending = count ? `${count} unsaved ${count === 1 ? "status" : "statuses"}` : "";
    const announcement = byId("status-pending");
    if (announcement.textContent !== pending) announcement.textContent = pending;
    byId("status-save-label").textContent = count === 1 && statusEditor.drafts.has("") ? "Add status" : "Save changes";
}

function syncStatusHexValidity() {
    const hex = statusHex.value.trim().toLowerCase();
    statusHex.setCustomValidity(validStatusColor.test(hex) ? "" : "Enter a color like #6787a9.");
    if (statusHex.validity.valid) statusHex.removeAttribute("aria-invalid");
    return hex;
}

function defaultStatusColor() {
    const pixel = document.createElement("canvas");
    pixel.width = pixel.height = 1;
    const context = pixel.getContext("2d");
    // Sample the theme's unforced fill so the swatch represents the default tag, not its base hue.
    context.fillStyle = getComputedStyle(statusPreview).getPropertyValue("--status-fill");
    context.fillRect(0, 0, 1, 1);
    return readPixelHex(context, 0, 0);
}

function readPixelHex(context, x, y) {
    const rgb = context.getImageData(x, y, 1, 1).data.slice(0, 3);
    return `#${Array.from(rgb, channel => channel.toString(16).padStart(2, "0")).join("")}`;
}

function openStatusManager() {
    if (!data) return;
    statusEditor = { boardId: data.board.id, statuses: data.statuses, drafts: new Map() };
    setOptions(statusChoice, [["", "New status"], ...statusEditor.statuses.map(({ id, label }) => [id, label])], "");
    showMessage(statusForm.querySelector(".error"), "");
    loadStatusDraft();
    statusDialog.showModal();
    paintStatusWheel();
}

function updateStatusColorFromSliders() {
    const hex = hslToHex(...colorSliders.map(input => input.valueAsNumber));
    statusHex.value = hex;
    statusHex.setCustomValidity("");
    statusHex.removeAttribute("aria-invalid");
    renderStatusColor(hex);
}

function paintStatusWheel(width = wheelSpectrum.getBoundingClientRect().width) {
    const size = Math.round(width * devicePixelRatio);
    if (!size || (wheelSpectrum.width === size && wheelSpectrum.height === size)) return;
    wheelSpectrum.width = wheelSpectrum.height = size;
    const gradient = wheelContext.createConicGradient(-Math.PI / 2, size / 2, size / 2);
    ["#f00", "#ff0", "#0f0", "#0ff", "#00f", "#f0f", "#f00"].forEach((color, i) => gradient.addColorStop(i / 6, color));
    wheelContext.fillStyle = gradient;
    wheelContext.fillRect(0, 0, size, size);
}

function pointStatusWheel(event) {
    const { left, top, width, height } = wheelSpectrum.getBoundingClientRect();
    paintStatusWheel(width);
    const x = (event.clientX - left) / width - 0.5;
    const y = (event.clientY - top) / height - 0.5;
    const scale = Math.min(1, (0.5 - 1 / wheelSpectrum.width) / Math.hypot(x, y));
    const point = [0.5 + x * scale, 0.5 + y * scale];
    const [pixelX, pixelY] = point.map(value => Math.floor(value * wheelSpectrum.width));
    // Sample the bitmap the user sees, not a separately calculated hue.
    setStatusColor(readPixelHex(wheelContext, pixelX, pixelY), point);
    captureStatusDraft();
}

function renderRows({ all = false } = {}) {
    if (!data) return;
    const hiddenIds = new Set(data.items.filter(item => item.hidden).map(item => item.id));
    const hiddenCount = data.items.filter(item => hiddenIds.has(item.id) || hiddenIds.has(item.parentId)).length;
    if (!hiddenCount) showHidden.checked = false;
    byId("hidden-filter").hidden = !hiddenCount;
    byId("hidden-filter-label").textContent = `Show hidden items (${hiddenCount})`;
    const visibleItems = showHidden.checked ? data.items
        : data.items.filter(item => !hiddenIds.has(item.id) && !hiddenIds.has(item.parentId));
    const summary = visibleItems.filter(item => !item.parentId);
    syncStatusFilter();
    renderStatusSummary(summary);
    const query = search.value.trim().toLowerCase();
    const filtered = Boolean(query || selectedStatuses.size);
    clearFiltersButton.hidden = !filtered;
    const statuses = new Map(data.statuses.map(status => [status.id, status]));
    const matches = item => (!selectedStatuses.size || selectedStatuses.has(item.statusId)) &&
        (!query || [item.title, item.owner, item.note].some(text => text.toLowerCase().includes(query)));
    const subtasksByParent = new Map();
    for (const item of visibleItems) {
        if (!item.parentId) continue;
        if (!subtasksByParent.has(item.parentId)) subtasksByParent.set(item.parentId, []);
        subtasksByParent.get(item.parentId).push(item);
    }
    for (const id of expandedParents) {
        if (!subtasksByParent.has(id)) expandedParents.delete(id);
    }
    const allWereExpanded = [...subtasksByParent.keys()].every(id => expandedParents.has(id));
    if (all) {
        if (allWereExpanded) expandedParents.clear();
        else for (const id of subtasksByParent.keys()) expandedParents.add(id);
    }
    const hasSubtasks = subtasksByParent.size > 0;
    const showSubtasksColumn = hasSubtasks && !hiddenColumns.has("subtasks");
    const allExpanded = hasSubtasks && expandedParents.size === subtasksByParent.size;
    byId("status-column").hidden = hiddenColumns.has("status");
    byId("update-column").hidden = hiddenColumns.has("update");
    byId("subtasks-column").hidden = !showSubtasksColumn;
    toggleSubtasks.hidden = !hasSubtasks || (showSubtasksColumn && subtasksByParent.size < 2);
    toggleSubtasks.ariaExpanded = String(allExpanded);
    toggleSubtasks.textContent = allExpanded ? "Collapse all" : "Expand all";
    const focused = document.activeElement?.dataset.focus;
    const contents = document.createDocumentFragment();
    for (const item of summary) {
        const summaryMatches = matches(item);
        const subtasks = subtasksByParent.get(item.id) ?? [];
        const matchingSubtasks = subtasks.filter(matches);
        if (!summaryMatches && !matchingSubtasks.length) continue;
        contents.append(row(item, statuses.get(item.statusId), {
            contextOnly: !summaryMatches, showSubtasksColumn, subtaskCount: subtasks.length, matchingCount: matchingSubtasks.length,
        }));
        if (expandedParents.has(item.id)) {
            for (const subtask of matchingSubtasks) contents.append(row(subtask, statuses.get(subtask.statusId), { parent: item, showSubtasksColumn }));
        }
    }
    const shown = contents.childElementCount;
    if (tipTarget && rows.contains(tipTarget)) hideTip();
    rows.replaceChildren(contents);
    tableWrap.hidden = !shown;
    syncColumnWidths();
    if (focused) {
        const control = [...rows.querySelectorAll("[data-focus]")].find(entry => entry.dataset.focus === focused);
        (control ?? byId("add-item")).focus({ preventScroll: true });
    }
    const count = filtered ? `${shown} ${shown === 1 ? "row" : "rows"} shown` : "";
    if (byId("result-count").textContent !== count) byId("result-count").textContent = count;
    byId("no-rows").hidden = Boolean(shown);
    if (!shown) {
        const allHidden = !visibleItems.length && hiddenCount > 0;
        byId("no-rows-title").textContent = allHidden ? "All items are hidden" : filtered ? "No matching items" : "No items yet";
        byId("no-rows-detail").textContent = allHidden ? "Select Show hidden items to view or restore them."
            : filtered ? "Try another search or clear the filters."
                : "Add a work item, or ask Copilot to add the work you want to follow.";
    }
}

function openName(kind) {
    const board = data?.board;
    const linking = kind === "session";
    const linked = linking ? board?.sessionId ?? "" : "";
    naming = { kind, boardId: board?.id, sessionId: linked, sessions: [{ id: "", label: "No session linked" }] };
    if (linked) naming.sessions.push({ id: linked, label: board.sessionName });
    const field = byId("name-input");
    byId("name-title").textContent = linking ? "Link Copilot session" : "New tracker";
    byId("name-label").textContent = "Tracker name";
    byId("name-submit-label").textContent = linking ? "Save session" : "Create tracker";
    byId("name-field").hidden = linking;
    field.disabled = linking;
    field.value = "";
    field.maxLength = 100;
    field.placeholder = "e.g. Release readiness";
    sessionSearch.value = "";
    showMessage(byId("session-picker-status"), "");
    showMessage(nameForm.querySelector(".error"), "");
    renderSessionOptions();
    void loadSessionPicker(naming);
    nameDialog.showModal();
}

function renderSessionOptions() {
    const query = sessionSearch.value.trim().toLowerCase();
    const list = document.createDocumentFragment();
    for (const { id, label } of naming.sessions) {
        if (query && !label.toLowerCase().includes(query)) continue;
        const option = document.createElement("label");
        option.className = "session-option";
        option.dataset.tip = id ? label : "Use this tracker without a linked Copilot session.";
        const input = document.createElement("input");
        input.type = "radio";
        input.className = "session-choice";
        input.name = "linked-session";
        input.value = id;
        input.checked = id === naming.sessionId;
        option.append(input, label);
        list.append(option);
    }
    if (!list.childElementCount) {
        const empty = document.createElement("p");
        empty.className = "session-option muted";
        empty.textContent = "No matching sessions.";
        list.append(empty);
    }
    sessionOptions.replaceChildren(list);
}

async function loadSessionPicker(request) {
    const status = byId("session-picker-status");
    showMessage(status, "Loading Copilot sessions...");
    try {
        const { sessions } = await action("list_sessions");
        if (naming !== request || !nameDialog.open) return;
        const duplicateNames = new Map();
        for (const { name } of sessions) duplicateNames.set(name, (duplicateNames.get(name) ?? 0) + 1);
        const options = sessions.sort((a, b) => Number(b.current) - Number(a.current)).map(({ id, name, archived, current }) => ({
            id, label: `${name}${duplicateNames.get(name) > 1 ? ` \u00b7 ${id.slice(0, 8)}` : ""}${current ? " (this session)" : archived ? " (archived)" : ""}`,
        }));
        const focused = sessionOptions.contains(document.activeElement) ? document.activeElement.value : null;
        request.sessions = [...request.sessions.filter(entry => !options.some(option => option.id === entry.id)), ...options];
        renderSessionOptions();
        if (focused !== null) [...sessionOptions.querySelectorAll("input")].find(input => input.value === focused)?.focus();
        showMessage(status, sessions.length ? "" : "No Copilot sessions found on this computer.");
    } catch (error) {
        if (naming === request && nameDialog.open) showMessage(status, readableError(error));
    }
}

function openItem(item) {
    editing = { boardId: data.board.id, item };
    byId("item-title").textContent = item ? "Edit item" : "Add item";
    byId("save-item-label").textContent = item ? "Save changes" : "Add item";
    byId("remove-item").hidden = !item;
    byId("item-visibility").hidden = !item;
    byId("hide-item").checked = Boolean(item?.hidden);
    const hiddenParent = item?.parentId && data.items.some(candidate => candidate.id === item.parentId && candidate.hidden);
    byId("hide-item-help").textContent = hiddenParent ? "This subtask also stays hidden while its parent is hidden."
        : item?.parentId ? "Use Show hidden items to find and restore it."
            : "This also hides its subtasks. Use Show hidden items to find and restore it.";
    setOptions(byId("item-status"), data.statuses.map(({ id, label }) => [id, label]),
        item?.statusId ?? (selectedStatuses.size === 1 ? selectedStatuses.values().next().value : "todo"));
    const parents = data.items.filter(candidate => !candidate.parentId);
    const parentField = byId("item-parent");
    parentField.disabled = Boolean(item) || !parents.length;
    byId("item-parent-field").hidden = parentField.disabled;
    setOptions(parentField, [["", "None (summary item)"], ...parents.map(({ id, title }) => [id, title])], "");
    for (const [id, value] of [["item-name", item?.title], ["item-owner", item?.owner],
        ["item-note", item?.note], ["item-url", item?.url]]) byId(id).value = value ?? "";
    for (const [id, field] of itemCopyFields) {
        byId(`${id}-copy`).replaceChildren(copyButton(field, () => byId(id).value));
    }
    syncItemCopyControls();
    showMessage(itemForm.querySelector(".error"), "");
    itemDialog.showModal();
}

function setSaving(form, value) {
    saving = value;
    refreshCycle.setBusy(reading || saving);
    form.setAttribute("aria-busy", String(value));
    for (const button of form.querySelectorAll("button")) button.disabled = value;
    if (form === statusForm) {
        for (const field of form.querySelectorAll("input, textarea, select")) field.disabled = value;
    }
    if (form === itemForm) syncItemCopyControls();
}

async function submit(form, run, message) {
    if (saving) return;
    const errorField = form.querySelector(".error");
    showMessage(errorField, "");
    setSaving(form, true);
    try {
        await run();
        byId("notice").textContent = message;
        await load();
    } catch (error) {
        showMessage(errorField, error.name === "TimeoutError"
            ? "Tracker did not confirm the save. Close this form and refresh before trying again."
            : readableError(error));
    } finally {
        setSaving(form, false);
    }
}

nameForm.addEventListener("submit", event => {
    event.preventDefault();
    const label = byId("name-input").value;
    const { kind, boardId, sessionId } = naming;
    void submit(nameForm, async () => {
        if (kind === "board") {
            const created = await action("create_board", { name: label, sessionId });
            preferredId = created.id;
        } else {
            if (sessionId !== (data.board.sessionId ?? "")) await action("set_board_session", { boardId, sessionId });
        }
        nameDialog.close();
    }, kind === "board" ? "Tracker created." : "Session saved.");
});

statusForm.addEventListener("submit", event => {
    event.preventDefault();
    if (saving) return;
    captureStatusDraft();
    const { boardId, drafts } = statusEditor;
    for (const draft of drafts.values()) {
        const invalidName = !draft.label.trim();
        if (!invalidName && validStatusColor.test(draft.hex.trim())) continue;
        statusChoice.value = draft.id;
        loadStatusDraft();
        const invalidField = invalidName ? statusName : statusHex;
        if (invalidName) statusName.setCustomValidity("Enter a status name.");
        invalidField.setAttribute("aria-invalid", "true");
        invalidField.reportValidity();
        return;
    }
    if (!drafts.size) {
        if (statusDraft.status) statusDialog.close();
        else {
            statusName.setCustomValidity("Enter a status name.");
            statusName.setAttribute("aria-invalid", "true");
            statusName.reportValidity();
        }
        return;
    }
    const updates = [];
    let newStatus;
    for (const draft of drafts.values()) {
        const changes = statusChanges(draft);
        if (draft.status) updates.push({ statusId: draft.id, version: draft.status.version, changes });
        else newStatus = changes;
    }
    void submit(statusForm, async () => {
        await action("save_statuses", { boardId, ...(updates.length ? { updates } : {}), ...(newStatus ? { newStatus } : {}) });
        statusDialog.close();
    }, drafts.size === 1 ? (newStatus ? "Status added." : "Status updated.") : `${drafts.size} statuses saved.`);
});

itemForm.addEventListener("submit", event => {
    event.preventDefault();
    const { boardId, item } = editing;
    const values = Object.fromEntries([...new FormData(itemForm)].map(([key, value]) => [key, value.trim()]));
    if (!values.parentId) delete values.parentId;
    void submit(itemForm, async () => {
        if (item) {
            const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== item[key]));
            if (byId("hide-item").checked !== Boolean(item.hidden)) changes.hidden = byId("hide-item").checked;
            if (Object.keys(changes).length) await action("update_item", { boardId, itemId: item.id, version: item.version, changes });
        } else {
            await action("add_items", { boardId, items: [values] });
            if (values.parentId) expandedParents.add(values.parentId);
        }
        itemDialog.close();
    }, item ? "Item updated." : "Item added.");
});

removeForm.addEventListener("submit", event => {
    event.preventDefault();
    const { boardId, item } = deleting;
    void submit(removeForm, async () => {
        if (item) await action("remove_item", { boardId, itemId: item.id, version: item.version });
        else await post("/api/delete-board", { boardId });
        removeDialog.close();
        if (item) itemDialog.close();
    }, item ? "Item deleted." : "Tracker deleted.");
});

function confirmDelete(board, item) {
    deleting = { boardId: board.id, item };
    const label = item ? "Delete item" : "Delete tracker";
    byId("remove-title").textContent = `${label}?`;
    byId("remove-description").textContent = item
        ? `Delete "${item.title}" from this tracker? This cannot be undone.`
        : `Delete "${board.name}" and all its items, subtasks, and statuses? This cannot be undone.`;
    byId("confirm-delete-label").textContent = label;
    showMessage(removeForm.querySelector(".error"), "");
    removeDialog.showModal();
}

for (const dialog of [nameDialog, statusDialog, itemDialog, removeDialog]) {
    dialog.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
    dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
}
itemForm.addEventListener("input", syncItemCopyControls);
itemDialog.addEventListener("close", () => {
    const notice = byId("item-copy-notice");
    clearTimeout(copyNoticeTimers.get(notice));
    notice.textContent = "";
    if (!saving) void load();
});
function closeBoardMenu() {
    boardMenu.hidePopover();
    boardMenuButton.focus({ preventScroll: true });
}
byId("new-board").addEventListener("click", () => { closeBoardMenu(); openName("board"); });
byId("board-session").addEventListener("click", () => { closeBoardMenu(); openName("session"); });
byId("delete-board").addEventListener("click", () => {
    const board = data?.board;
    closeBoardMenu();
    if (board) confirmDelete(board);
});
for (const [menu, button] of [[boardMenu, boardMenuButton], [columnsMenu, byId("columns-button")], [statusFilterOptions, statusFilter]]) {
    menu.addEventListener("beforetoggle", event => {
        if (event.newState === "open") {
            if (menu === boardMenu) {
                boardSearch.value = "";
                renderBoardOptions();
            }
            positionMenu(menu, button, true);
        } else if (tipTarget && menu.contains(tipTarget)) hideTip();
    });
    window.addEventListener("resize", () => positionMenu(menu, button));
    window.addEventListener("scroll", () => positionMenu(menu, button), { passive: true });
}
columnsMenu.addEventListener("change", ({ target }) => {
    if (target.checked) hiddenColumns.delete(target.value);
    else hiddenColumns.add(target.value);
    renderRows();
});
const columnLayout = () => {
    const headers = columnHeaders.filter(header => header.getClientRects().length);
    const total = tableWrap.getBoundingClientRect().width;
    const minimums = headers.map(header => Math.min(
        header.id === "subtasks-column" ? 64 : 80, Math.floor(total / headers.length),
    ));
    return { headers, total, minimums, key: headers.map(header => header.id).join(",") };
};
let noteMeasurement;
function applyColumnWidths({ headers, total, minimums }, shares) {
    const spare = total - minimums.reduce((sum, width) => sum + width, 0);
    headers.forEach((header, index) => {
        header.style.width = shares ? `${minimums[index] + shares[index] * spare}px` : "";
    });
    if (!noteMeasurement) noteMeasurement = requestAnimationFrame(() => {
        noteMeasurement = null;
        updateNoteControls();
    });
}
function syncColumnWidths() {
    const layout = columnLayout();
    for (const header of columnHeaders) {
        const index = layout.headers.indexOf(header);
        header.querySelector(".column-resize").hidden = index < 0 || index === layout.headers.length - 1;
    }
    if (resizeMenu.matches(":popover-open") && !resizeHandle.getClientRects().length) resizeMenu.hidePopover();
    applyColumnWidths(layout, columnWidths.get(layout.key));
}
function startColumnResize(header) {
    const layout = columnLayout();
    const index = layout.headers.indexOf(header);
    const widths = layout.headers.map(cell => cell.getBoundingClientRect().width);
    const direction = getComputedStyle(header).direction === "rtl" ? -1 : 1;
    return { ...layout, index, widths, direction };
}
function resizeColumn(layout, delta) {
    const { index, widths, minimums } = layout;
    const left = widths[index], right = widths[index + 1];
    const minDelta = Math.min(0, minimums[index] - left);
    const maxDelta = Math.max(0, right - minimums[index + 1]);
    const change = Math.max(minDelta, Math.min(maxDelta, delta));
    if (!change && !columnWidths.has(layout.key)) return left;
    const resized = widths.map((width, i) => width + (i === index ? change : i === index + 1 ? -change : 0));
    // Store the share of space above the minimums so a smaller canvas still fits.
    const extras = resized.map((width, i) => Math.max(0, width - minimums[i]));
    const spare = extras.reduce((sum, width) => sum + width, 0);
    if (!spare) return left;
    const shares = extras.map(width => width / spare);
    columnWidths.set(layout.key, shares);
    applyColumnWidths(layout, shares);
    resetWidths.hidden = false;
    return resized[index];
}
function announceWidth(label, width) {
    byId("resize-column-result").textContent = `${label}: ${Math.round(width)} pixels wide.`;
}
let resizeHandle;
for (const header of columnHeaders) {
    const label = header.textContent.trim();
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "column-resize";
    handle.hidden = true;
    handle.ariaLabel = `Resize ${label} column`;
    handle.ariaExpanded = "false";
    handle.setAttribute("aria-controls", resizeMenu.id);
    handle.setAttribute("aria-describedby", "resize-column-help");
    header.append(handle);
    let drag, moved, width;
    handle.addEventListener("pointerdown", event => {
        if (event.button !== 0 || !event.isPrimary) return;
        moved = false;
        drag = { ...startColumnResize(header), x: event.clientX };
        handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", event => {
        if (!drag || !handle.hasPointerCapture(event.pointerId)) return;
        const delta = (event.clientX - drag.x) * drag.direction;
        if (!moved && Math.abs(delta) < 4) return;
        moved = true;
        handle.classList.add("dragging");
        width = resizeColumn(drag, delta);
    });
    handle.addEventListener("lostpointercapture", () => {
        if (moved) announceWidth(label, width);
        drag = null;
        handle.classList.remove("dragging");
    });
    handle.addEventListener("keydown", event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const layout = startColumnResize(header);
        announceWidth(label, resizeColumn(layout, (event.key === "ArrowRight" ? 16 : -16) * layout.direction));
    });
    handle.addEventListener("click", event => {
        if (moved && event.detail) return;
        if (resizeMenu.matches(":popover-open")) {
            resizeMenu.hidePopover();
            if (resizeHandle === handle) return;
        }
        resizeHandle = handle;
        byId("resize-column-name").textContent = label;
        positionMenu(resizeMenu, handle, true);
        resizeMenu.showPopover({ source: handle });
        handle.ariaExpanded = "true";
    });
}
resizeMenu.addEventListener("beforetoggle", event => {
    if (event.newState === "closed") resizeHandle.ariaExpanded = "false";
});
resizeMenu.addEventListener("click", ({ target }) => {
    if (!target.dataset.widthStep) return;
    const width = resizeColumn(startColumnResize(resizeHandle.parentElement), Number(target.dataset.widthStep));
    announceWidth(byId("resize-column-name").textContent, width);
    positionMenu(resizeMenu, resizeHandle);
});
resetWidths.addEventListener("click", () => {
    columnWidths.clear();
    syncColumnWidths();
    resetWidths.hidden = true;
    columnsMenu.hidePopover();
    byId("columns-button").focus();
    byId("resize-column-result").textContent = "Default column widths restored.";
});
let tableWidth;
new ResizeObserver(([entry]) => {
    if (entry.contentRect.width === tableWidth) return;
    tableWidth = entry.contentRect.width;
    syncColumnWidths();
    if (resizeMenu.matches(":popover-open")) positionMenu(resizeMenu, resizeHandle);
}).observe(tableWrap);
sessionSearch.addEventListener("input", renderSessionOptions);
sessionOptions.addEventListener("change", event => { naming.sessionId = event.target.value; });
byId("manage-statuses").addEventListener("click", openStatusManager);
statusChoice.addEventListener("change", () => {
    captureStatusDraft();
    loadStatusDraft();
});
statusName.addEventListener("input", () => {
    statusName.setCustomValidity("");
    statusName.removeAttribute("aria-invalid");
    statusPreview.textContent = statusName.value.trim() || "Status name";
});
statusNativeColor.addEventListener("input", () => setStatusColor(statusNativeColor.value));
statusNativeColor.addEventListener("change", () => {
    setStatusColor(statusNativeColor.value);
    captureStatusDraft();
});
statusHex.addEventListener("input", () => {
    const hex = syncStatusHexValidity();
    if (statusHex.validity.valid) {
        hexToHsl(hex).forEach((value, index) => { colorSliders[index].value = String(value); });
        renderStatusColor(hex);
    }
});
for (const input of colorSliders) input.addEventListener("input", updateStatusColorFromSliders);
statusForm.addEventListener("input", captureStatusDraft);
wheelSpectrum.addEventListener("pointerdown", event => {
    if (saving || event.button !== 0 || !event.isPrimary) return;
    wheelSpectrum.setPointerCapture(event.pointerId);
    pointStatusWheel(event);
});
wheelSpectrum.addEventListener("pointermove", event => {
    if (!saving && wheelSpectrum.hasPointerCapture(event.pointerId)) pointStatusWheel(event);
});
new ResizeObserver(() => paintStatusWheel()).observe(wheelSpectrum);
byId("add-item").addEventListener("click", () => openItem());
byId("remove-item").addEventListener("click", () => confirmDelete({ id: editing.boardId }, editing.item));
byId("refresh").addEventListener("click", () => void load({ manual: true }));
boardSearch.addEventListener("input", () => renderBoardOptions());
boardSearch.addEventListener("keydown", event => {
    if (event.isComposing || event.key !== "Enter" || boardOptions.children.length !== 1) return;
    event.preventDefault();
    boardOptions.querySelector("button").click();
});
boardOptions.addEventListener("click", event => {
    const button = event.target.closest("[data-board-id]");
    if (!button) return;
    closeBoardMenu();
    if (button.dataset.boardId === preferredId) return;
    preferredId = button.dataset.boardId;
    void load();
});
search.addEventListener("input", renderRows);
function toggleStatusFilter(id, selected) {
    if (selected) selectedStatuses.add(id);
    else selectedStatuses.delete(id);
    renderRows();
}
statusFilterChoices.addEventListener("change", ({ target }) => toggleStatusFilter(target.value, target.checked));
statusCounts.addEventListener("click", event => {
    const button = event.target.closest("button[data-status-id]");
    if (!button) return;
    const id = button.dataset.statusId;
    toggleStatusFilter(id, !selectedStatuses.has(id));
});
showHidden.addEventListener("change", renderRows);
toggleSubtasks.addEventListener("click", () => renderRows({ all: true }));
clearFiltersButton.addEventListener("click", () => {
    clearFilters();
    renderRows();
    search.focus();
});

const browserButton = byId("open-browser");
if (pageUrl.searchParams.get("view") === "browser") browserButton.hidden = true;
browserButton.addEventListener("click", async () => {
    browserButton.disabled = true;
    const status = byId("browser-status");
    try {
        await post("/api/open-browser", preferredId ? { boardId: preferredId } : {});
        showMessage(status, "Opened in your browser. Keep this Copilot session running.");
    } catch (error) {
        showMessage(status, readableError(error));
    } finally {
        browserButton.disabled = false;
    }
});

const tooltip = byId("tracker-tooltip");
const tipTrigger = target => target instanceof Element ? target.closest("[data-tip]") : null;
let tipTarget, openTipTimer, closeTipTimer, hovered, keyboardFocused;

function hideTip() {
    clearTimeout(openTipTimer);
    clearTimeout(closeTipTimer);
    openTipTimer = null;
    tooltip.hidePopover();
    tooltip.hidden = true;
    tipTarget = null;
}

function showTip(target) {
    if (tipTarget !== target) {
        hideTip();
        tipTarget = target;
    }
    clearTimeout(closeTipTimer);
    if (openTipTimer || !tooltip.hidden) return;
    openTipTimer = setTimeout(() => {
        openTipTimer = null;
        if (!target.isConnected || target.disabled) {
            hideTip();
            return;
        }
        tooltip.textContent = target.dataset.tip;
        (target.closest("dialog[open]") ?? document.body).append(tooltip);
        tooltip.hidden = false;
        tooltip.showPopover();
        const trigger = target.getBoundingClientRect();
        const { width, height } = tooltip.getBoundingClientRect();
        tooltip.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, trigger.left + (trigger.width - width) / 2))}px`;
        tooltip.style.top = `${trigger.top >= height + 12 ? trigger.top - height - 4 : trigger.bottom + 4}px`;
    }, 280);
}

function scheduleTipClose() {
    clearTimeout(openTipTimer);
    clearTimeout(closeTipTimer);
    openTipTimer = null;
    const target = tipTarget;
    closeTipTimer = setTimeout(() => {
        hideTip();
        if (keyboardFocused && keyboardFocused !== target && keyboardFocused.isConnected) showTip(keyboardFocused);
    }, 150);
}

document.addEventListener("pointerover", event => {
    if (event.pointerType === "touch") return;
    const target = tipTrigger(event.target);
    if (target && target !== hovered) {
        hovered = target;
        showTip(target);
    } else if (tooltip.contains(event.target) && !tooltip.hidden) clearTimeout(closeTipTimer);
});
document.addEventListener("pointerout", event => {
    if (event.pointerType === "touch") return;
    const target = tipTrigger(event.target);
    if (target && target !== tipTrigger(event.relatedTarget)) {
        hovered = null;
        if (target !== keyboardFocused && target === tipTarget) scheduleTipClose();
    } else if (tooltip.contains(event.target) && !tooltip.contains(event.relatedTarget) && tipTarget !== keyboardFocused) {
        scheduleTipClose();
    }
});
document.addEventListener("focusin", event => {
    const target = tipTrigger(event.target);
    if (target && event.target.matches(":focus-visible")) {
        keyboardFocused = target;
        showTip(target);
    }
});
document.addEventListener("focusout", event => {
    if (tipTrigger(event.target) === keyboardFocused && keyboardFocused) {
        keyboardFocused = null;
        if (tipTrigger(event.target) !== hovered) hideTip();
    }
});
document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !tipTarget) return;
    if (!tooltip.hidden) event.preventDefault();
    hideTip();
});
document.addEventListener("pointerdown", hideTip);
window.addEventListener("scroll", hideTip, { passive: true });
window.addEventListener("resize", hideTip);

autoRefresh.addEventListener("change", () => refreshCycle.setInterval(Number(autoRefresh.value)));
document.addEventListener("visibilitychange", () => refreshCycle.setHidden(document.hidden));
window.addEventListener("pagehide", () => refreshCycle.stop());
window.addEventListener("pageshow", () => refreshCycle.resume());
refreshCycle.setHidden(document.hidden);
refreshCycle.setInterval(Number(autoRefresh.value));
void load();
