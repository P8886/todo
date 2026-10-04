import fs from "node:fs";
import { deflateSync } from "node:zlib";
import { chromium } from "@playwright/test";

const source = fs.readFileSync("apps/web/src/components/icons/todo-logo.tsx", "utf8");
const paths = [...source.matchAll(/<path[^>]+\/>/g)].map(([path]) => path
  .replaceAll("strokeWidth", "stroke-width")
  .replaceAll("strokeLinecap", "stroke-linecap")
  .replaceAll("strokeLinejoin", "stroke-linejoin")
  .replaceAll("fillOpacity", "fill-opacity")
  .replaceAll("currentColor", "#F8FAFC")
  .replaceAll("hsl(var(--primary))", "#FFFFFF"));
if (paths.length !== 3) throw new Error("Expected the three canonical Todo logo paths.");
const size = 56;
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">${body}</svg>`;
const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
try {
  const page = await browser.newPage();
  const render = async (body) => page.evaluate(async ({ source, size }) => {
    const image = new Image();
    image.src = "data:image/svg+xml;base64," + btoa(source);
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    return Array.from(ctx.getImageData(0, 0, size, size).data);
  }, { source: svg(body), size });
  const base = Buffer.from(await render(paths.slice(0, 2).join("")));
  const check = await render(paths[2]);
  const mask = Buffer.from(check.filter((_, index) => index % 4 === 3));
  const output = {
    size,
    base: deflateSync(base).toString("base64"),
    check: deflateSync(mask).toString("base64"),
  };
  fs.writeFileSync("packages/shared/data/email-logo.json", JSON.stringify(output, null, 2) + "\n");
  console.log("Generated email logo pixels directly from TodoLogo.tsx.");
} finally {
  await browser.close();
}
