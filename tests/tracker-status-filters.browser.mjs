// Evaluate on a local Tracker fixture with a custom-colored In review item and a Blocked item.
async () => {
    if (location.hostname !== "127.0.0.1" || document.title !== "Tracker") throw Error("Open a local Tracker fixture.");
    const tag = id => document.querySelector(`.status-filter-tag[data-status-id="${id}"]`);
    const custom = tag("in-review"), builtIn = tag("blocked");
    if (!custom?.classList.contains("custom-status-color") || !builtIn) throw Error("Fixture is missing the required statuses.");
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const rgb = color => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data];
    };
    const luminance = ([r, g, b]) => [r, g, b].map(c => c / 255)
        .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const { body } = document;
    const savedTheme = body.dataset.colorMode;
    const savedBodyStyle = body.getAttribute("style");
    const savedTagStyle = custom.getAttribute("style");
    const restoreStyle = (element, style) => style === null
        ? element.removeAttribute("style") : element.setAttribute("style", style);
    const tags = [custom, builtIn];
    const selected = element => element.getAttribute("aria-pressed") === "true";
    const originallySelected = tags.map(selected);
    const { statusTextColor } = await import("/status-color.mjs");
    let variants = 0, minimum = Infinity;
    try {
        for (const element of tags) if (!selected(element)) element.click();
        for (const [mode, surface, ink] of [
            ["light"], ["dark"],
            ["light", "#767676", "#737373"], ["dark", "#757575", "#767676"],
        ]) {
            body.dataset.colorMode = mode;
            if (surface) {
                body.style.setProperty("--background-color-default", surface);
                body.style.setProperty("--text-color-default", ink);
            }
            const canvas = getComputedStyle(body).backgroundColor;
            const cases = ["#000000", "#ffffff", "#8000ff", "#ff0000", "#00ff00", "#0000ff", "#757575", "#767676",
                `#${rgb(canvas).slice(0, 3).map(c => c.toString(16).padStart(2, "0")).join("")}`];
            for (const fill of cases) {
                custom.style.setProperty("--status-hue", fill);
                custom.style.setProperty("--status-ink", statusTextColor(fill));
                const style = getComputedStyle(custom);
                const border = rgb(style.borderTopColor);
                const ratio = contrast(luminance(border), luminance(rgb(canvas)));
                if (ratio < 3 || border[3] !== 255 || parseFloat(style.borderTopWidth) < 2) {
                    throw Error(`${mode}, fill ${fill}, canvas ${canvas}: selection border contrast ${ratio.toFixed(2)}:1`);
                }
                if (String(border) !== String(rgb(getComputedStyle(builtIn).borderTopColor))) {
                    throw Error(`${mode}, fill ${fill}: selected border differs from built-in status`);
                }
                if (String(rgb(style.backgroundColor)) !== String(rgb(fill))) throw Error(`Tag did not retain ${fill}`);
                if (String(border) === String(rgb(fill)) && !style.boxShadow.includes(canvas)) {
                    throw Error(`${fill}: matching border and fill have no separator`);
                }
                const check = getComputedStyle(custom.querySelector("svg"));
                if (check.visibility !== "visible" || contrast(luminance(rgb(check.stroke)), luminance(rgb(fill))) < 4.5) {
                    throw Error(`${fill}: selected checkmark is not readable`);
                }
                minimum = Math.min(minimum, ratio);
                variants++;
            }
        }
        custom.click();
        const style = getComputedStyle(custom);
        if (selected(custom) || rgb(style.borderTopColor)[3] !== 0 ||
            getComputedStyle(custom.querySelector("svg")).visibility !== "hidden" || !selected(builtIn)) {
            throw Error("Deselection did not remove only the clicked tag's selection indicator");
        }
        return { variants, minimumBorderContrast: minimum };
    } finally {
        restoreStyle(custom, savedTagStyle);
        restoreStyle(body, savedBodyStyle);
        if (savedTheme === undefined) delete body.dataset.colorMode;
        else body.dataset.colorMode = savedTheme;
        tags.forEach((element, index) => {
            if (selected(element) !== originallySelected[index]) element.click();
        });
    }
}
