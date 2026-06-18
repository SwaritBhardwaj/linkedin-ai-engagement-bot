import { chromium } from 'playwright';

(async () => {
  try {
    const browser = await chromium.launchPersistentContext('./browser-data', { headless: true });
    const page = browser.pages()[0] || await browser.newPage();
    await page.goto('https://www.linkedin.com/feed/');
    await page.waitForTimeout(5000);
    console.log('Current URL:', page.url());
    
    const debugInfo = await page.evaluate(() => {
      const allEls = document.querySelectorAll('*');
      let postContainer = null;
      for (const el of allEls) {
        if (el.innerText && el.innerText.startsWith('Feed post') && el.innerText.length > 200) {
          postContainer = el;
          break; // Grab the first one
        }
      }
      
      let clickables = [];
      if (postContainer) {
        const els = postContainer.querySelectorAll('button, a, [role="button"], svg');
        clickables = Array.from(els).map(el => ({
          tag: el.tagName,
          class: el.className,
          aria: el.getAttribute('aria-label'),
          text: el.innerText ? el.innerText.trim() : null
        }));
      }

      return {
        postHTML: postContainer ? postContainer.outerHTML.substring(0, 1500) : null,
        clickables
      };
    });

    console.log(JSON.stringify(debugInfo, null, 2));
    await browser.close();
  } catch (err) {
    console.error(err);
  }
})();
