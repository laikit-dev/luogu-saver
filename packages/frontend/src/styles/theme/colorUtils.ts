interface RgbColor {
    r: number;
    g: number;
    b: number;
    a: number;
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

function toHexByte(value: number): string {
    return clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0');
}

export function parseCssColor(input: string): RgbColor {
    const normalized = input.trim().toLowerCase();
    if (normalized === 'transparent') {
        return { r: 0, g: 0, b: 0, a: 0 };
    }

    const hexMatch = normalized.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/);
    if (hexMatch?.[1]) {
        const hex = hexMatch[1];
        if (hex.length === 3 || hex.length === 4) {
            const r = Number.parseInt(hex[0]! + hex[0]!, 16);
            const g = Number.parseInt(hex[1]! + hex[1]!, 16);
            const b = Number.parseInt(hex[2]! + hex[2]!, 16);
            const a = hex.length === 4 ? Number.parseInt(hex[3]! + hex[3]!, 16) / 255 : 1;
            return { r, g, b, a };
        }
        const r = Number.parseInt(hex.slice(0, 2), 16);
        const g = Number.parseInt(hex.slice(2, 4), 16);
        const b = Number.parseInt(hex.slice(4, 6), 16);
        const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
        return { r, g, b, a };
    }

    const rgbMatch = normalized.match(
        /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/
    );
    if (rgbMatch) {
        const r = clamp(Number.parseFloat(rgbMatch[1]!), 0, 255);
        const g = clamp(Number.parseFloat(rgbMatch[2]!), 0, 255);
        const b = clamp(Number.parseFloat(rgbMatch[3]!), 0, 255);
        const rawAlpha = rgbMatch[4];
        let a = 1;
        if (rawAlpha !== undefined) {
            a = rawAlpha.endsWith('%')
                ? Number.parseFloat(rawAlpha.slice(0, -1)) / 100
                : Number.parseFloat(rawAlpha);
        }
        return { r, g, b, a: clamp(a, 0, 1) };
    }

    throw new Error(`Unsupported CSS color value: ${input}`);
}

/**
 * Mixes two CSS colors in sRGB space using premultiplied alpha so the output is a concrete
 * `#rrggbb` or `rgba(...)` string accepted by Naive UI and `seemly`.
 */
export function mixThemeColor(color: string, colorRatio: number, base: string): string {
    const fg = parseCssColor(color);
    const bg = parseCssColor(base);
    const w1 = clamp(colorRatio / 100, 0, 1);
    const w2 = 1 - w1;
    const alpha = fg.a * w1 + bg.a * w2;

    if (alpha <= 0) {
        return 'rgba(0, 0, 0, 0)';
    }

    const r = (fg.r * fg.a * w1 + bg.r * bg.a * w2) / alpha;
    const g = (fg.g * fg.a * w1 + bg.g * bg.a * w2) / alpha;
    const b = (fg.b * fg.a * w1 + bg.b * bg.a * w2) / alpha;

    if (alpha >= 0.999) {
        return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
    }

    return `rgba(${clamp(Math.round(r), 0, 255)}, ${clamp(Math.round(g), 0, 255)}, ${clamp(Math.round(b), 0, 255)}, ${Number(alpha.toFixed(3))})`;
}
