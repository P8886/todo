import logo from "../data/email-logo.json";

/** 将网页 SVG 生成的覆盖率直接绘成 HTML 色块，保留路径与主题色，不使用图片。 */
export function emailLogoHtml(accent: string, background: string): string {
  const foreground = hexRgb(accent);
  const backdrop = hexRgb(background);
  const cellSize = 14 / logo.size;
  const rows: string[] = [];
  for (let row = 0; row < logo.size; row++) {
    const colors: string[] = [];
    for (let column = 0; column < logo.size; column++) {
      const index = row * logo.size + column;
      const offset = index * 4;
      const baseOpacity = logo.base[offset + 3]! / 255;
      const checkOpacity = logo.check[index]! / 255;
      const rgb = backdrop.map((channel, component) => {
        const base = logo.base[offset + component]! * baseOpacity + channel * (1 - baseOpacity);
        return Math.round(foreground[component]! * checkOpacity + base * (1 - checkOpacity));
      });
      colors.push("#" + rgb.map((channel) => channel.toString(16).padStart(2, "0")).join(""));
    }
    const cells: string[] = [];
    for (let column = 0; column < colors.length;) {
      const color = colors[column]!;
      let end = column + 1;
      while (end < colors.length && colors[end] === color) end++;
      cells.push(`<td colspan="${end - column}" bgcolor="${color}" style="padding:0;"></td>`);
      column = end;
    }
    rows.push(`<tr style="height:${cellSize}px;">${cells.join("")}</tr>`);
  }
  const columns = `<col style="width:${cellSize}px;">`.repeat(logo.size);
  return `<table role="presentation" class="email-todo-logo" width="14" height="14" cellpadding="0" cellspacing="0" border="0" style="width:14px;height:14px;table-layout:fixed;border-collapse:collapse;font-size:0;line-height:0;"><colgroup>${columns}</colgroup>${rows.join("")}</table>`;
}

function hexRgb(value: string): number[] {
  return [1, 3, 5].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16));
}
