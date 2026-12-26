// O anki ekranı ve bildirimleri gösterir.
import { attach } from "./ortak.mjs";
const { page } = await attach();
await page.screenshot({ path: process.argv[2] });
console.log("bildirimler:", await page.locator(".notice").allTextContents());
console.log("olaylar:", await page.evaluate(() => JSON.stringify(window.__olay ?? null)), await page.evaluate(() => typeof window.__TAURI_INTERNALS__.runCallback));
process.exit();
