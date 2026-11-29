export const statusColorPattern = "^#[0-9a-fA-F]{6}$";

export function hexToHsl(hex) {
    const [r, g, b] = hex.slice(1).match(/../g).map(channel => Number.parseInt(channel, 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const delta = max - min;
    const lightness = (max + min) / 2;
    if (!delta) return [0, 0, lightness * 100];
    const hue = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
    return [(hue * 60 + 360) % 360, delta / (1 - Math.abs(2 * lightness - 1)) * 100, lightness * 100];
}

export function hslToHex(hue, saturation, lightness) {
    const l = lightness / 100;
    const amplitude = saturation / 100 * Math.min(l, 1 - l);
    const channel = offset => {
        const k = (offset + hue / 30) % 12;
        const value = l - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1));
        return Math.round(value * 255).toString(16).padStart(2, "0");
    };
    return `#${[0, 8, 4].map(channel).join("")}`;
}
