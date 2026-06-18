import { getProfiles, saveProfiles, cleanupExpiredProfiles } from './csv-manager.js';

export async function processConnections(page, maxDailyConnections = 15, sandboxMode = false) {
  console.log('\n🔄 Starting Auto-Connection Pipeline...');
  cleanupExpiredProfiles();
  
  const profiles = getProfiles();
  const waitingProfiles = profiles.filter(p => p.status === 'WAITING_FOR_REPLY');
  
  if (waitingProfiles.length === 0) {
    console.log('   No profiles waiting for reply. Skipping.');
    return;
  }

  console.log(`   Checking notifications for ${waitingProfiles.length} profiles...`);
  
  await page.goto('https://www.linkedin.com/notifications/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  
  // Extract profile URLs from notifications that contain interaction keywords
  const interactingUrls = await page.evaluate(() => {
    const urls = new Set();
    const cards = Array.from(document.querySelectorAll('article, .nt-card, .scaffold-finite-scroll__content > div'));
    
    for (const card of cards) {
      const text = card.innerText ? card.innerText.toLowerCase() : '';
      if (text.includes('replied') || text.includes('comment') || text.includes('mention') || text.includes('like')) {
        const links = Array.from(card.querySelectorAll('a[href*="/in/"]'));
        for (const link of links) {
          try {
            const urlObj = new URL(link.href);
            urls.add(urlObj.origin + urlObj.pathname); // normalize
          } catch(e) {}
        }
      }
    }
    return Array.from(urls);
  });

  const matchedProfiles = [];
  for (const waiting of waitingProfiles) {
    try {
      const wUrl = new URL(waiting.profileUrl);
      const normalizedWaiting = wUrl.origin + wUrl.pathname;
      if (interactingUrls.some(u => u.includes(normalizedWaiting) || normalizedWaiting.includes(u))) {
        matchedProfiles.push(waiting);
      }
    } catch(e) {}
  }

  console.log(`   Found ${matchedProfiles.length} replies/interactions!`);

  let connectionsSent = 0;

  for (const match of matchedProfiles) {
    if (connectionsSent >= maxDailyConnections) {
      console.log('   Reached daily connection limit.');
      break;
    }

    console.log(`   Navigating to ${match.author} to connect...`);
    await page.goto(match.profileUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);

    const connectSuccess = await page.evaluate(async (isSandbox) => {
      const delay = (ms) => new Promise(r => setTimeout(r, ms));
      
      const findTextEl = (selector, text) => {
        return Array.from(document.querySelectorAll(selector)).find(el => 
          el.innerText && el.innerText.trim() === text
        );
      };

      // 1. Try to find main Connect button
      let connectBtn = findTextEl('button', 'Connect');
      if (!connectBtn) {
        connectBtn = Array.from(document.querySelectorAll('button')).find(b => 
          b.getAttribute('aria-label') && b.getAttribute('aria-label').includes('Connect with')
        );
      }

      // 2. If not found, click More
      if (!connectBtn) {
        const moreBtn = findTextEl('button', 'More') || 
                        Array.from(document.querySelectorAll('button')).find(b => 
                          b.getAttribute('aria-label') && b.getAttribute('aria-label').includes('More actions')
                        );
        if (moreBtn) {
          moreBtn.click();
          await delay(1000);
          // Look inside dropdown
          connectBtn = findTextEl('div, span, button', 'Connect');
        }
      }

      if (connectBtn) {
        if (!isSandbox) connectBtn.click();
        await delay(2000);
        
        // Handle modals (Send without a note / Send)
        const sendBtn = findTextEl('button', 'Send without a note') || findTextEl('button', 'Send');
        if (sendBtn) {
          if (!isSandbox) sendBtn.click();
          await delay(1000);
          return true;
        }
        
        // If modal didn't appear but button changed state to Pending
        return true; 
      }
      return false;
    }, sandboxMode);

    if (connectSuccess) {
      console.log(sandboxMode ? `   🧪 [SANDBOX] Found Connect button for ${match.author} (Would connect)` : `   ✅ Connection sent to ${match.author}`);
      match.status = 'CONNECTED';
      connectionsSent++;
    } else {
      console.log(`   ⚠️ Could not find Connect button for ${match.author}`);
      // Mark as failed so we don't keep trying forever
      match.status = 'CONNECT_FAILED';
    }
    
    // Update CSV only if not in sandbox mode
    if (!sandboxMode) {
      const allProfiles = getProfiles();
      const target = allProfiles.find(p => p.profileUrl === match.profileUrl);
      if (target) {
        target.status = match.status;
        saveProfiles(allProfiles);
      }
    }
    
    await page.waitForTimeout(3000);
  }
}
