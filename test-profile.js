import { chromium } from 'playwright';

async function main() {
  const browser = await chromium.launchPersistentContext('./browser-data', { headless: true });
  const page = await browser.newPage();
  await page.goto('https://www.linkedin.com/in/prantikmazumdar/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  
  const buttons = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('button, a[role="button"]')).map(b => ({
      text: b.innerText ? b.innerText.trim() : '',
      aria: b.getAttribute('aria-label') || '',
      class: b.className || ''
    })).filter(b => b.text || b.aria);
  });
  
  console.log(JSON.stringify(buttons, null, 2));
  await browser.close();
}
main();
