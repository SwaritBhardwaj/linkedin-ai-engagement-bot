import { chromium } from 'playwright';

/**
 * One-time login script. Opens a browser for you to log in manually.
 * Handles 2FA, captcha, whatever LinkedIn throws at you.
 * Session is saved to ./browser-data and reused by the bot.
 *
 * Usage: npm run login
 */

async function main() {
  console.log('🔐 Opening browser for LinkedIn login...');
  console.log('   Log in manually, complete 2FA if needed.\n');

  const browser = await chromium.launchPersistentContext('./browser-data', {
    headless: false,
    viewport: { width: 1366, height: 768 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    args: ['--disable-blink-features=AutomationControlled'],
  });

  const page = browser.pages()[0] || await browser.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });

  await page.goto('https://www.linkedin.com/login');

  console.log('⏳ Waiting for you to reach the feed...');
  await page.waitForURL('**/feed/**', { timeout: 300000 });

  console.log('✅ Login successful! Session saved.');
  console.log('   Run the bot with: npm start\n');

  await browser.close();
}

main().catch(err => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});
