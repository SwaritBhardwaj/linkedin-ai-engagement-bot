import { chromium } from 'playwright';
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { config as loadEnv } from 'dotenv';
import { recordProfileComment, cleanupExpiredProfiles } from './csv-manager.js';
import { processConnections } from './connections.js';
loadEnv();

// ─── Config ───────────────────────────────────────────────────────────────────
const CONFIG = {
  useGemini: process.env.USE_GEMINI === 'true',
  geminiKey: process.env.GEMINI_API_KEY || '',
  anthropicKey: process.env.ANTHROPIC_API_KEY || '',
  model: process.env.MODEL || (process.env.USE_GEMINI === 'true' ? 'gemini-1.5-flash-latest' : 'claude-sonnet-4-6'),
  sandboxMode: process.env.SANDBOX_MODE === 'true',
  maxComments: parseInt(process.env.MAX_COMMENTS) || 10,
  maxScrolls: 60,
  commentDelayMin: 2000,
  commentDelayMax: 5000,
  scrollDelayMin: 1000,
  scrollDelayMax: 2000,
  likeProbability: parseFloat(process.env.LIKE_PROBABILITY) || 0.75,
  headless: process.env.HEADLESS === 'true',
  userDataDir: './browser-data',
};

function randomDelay(min, max) {
  return Math.floor(Math.random() * (max - min)) + min;
}

const BATCH_SIZE = 5;

// Load personality from file — edit personality.md to change how comments sound
const STYLE_PROMPT = readFileSync('./personality.md', 'utf-8');

// ─── State ────────────────────────────────────────────────────────────────────
const HISTORY_FILE = './comment-history.json';
let history = { commented: [], authors: [] };
if (existsSync(HISTORY_FILE)) {
  try { history = JSON.parse(readFileSync(HISTORY_FILE, 'utf-8')); } catch {}
}
function saveHistory() {
  writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 2));
}

// ─── AI Clients ───────────────────────────────────────────────────────────────
const anthropic = CONFIG.anthropicKey ? new Anthropic({ apiKey: CONFIG.anthropicKey }) : null;
const genAI = CONFIG.geminiKey ? new GoogleGenerativeAI(CONFIG.geminiKey) : null;

async function generateCommentsBatch(posts) {
  const recentComments = history.commented.slice(-6).map(c => c.comment);
  const postsText = posts.map((p, i) => `${i + 1}. [${p.author}]: "${p.text.substring(0, 400)}"`).join('\n\n');

  const prompt = `${STYLE_PROMPT}

OUTPUT FORMAT: one comment per line, numbered. ONLY output the final comment text you'd actually post on linkedin. no quotes, no reasoning, no classification, no analysis. just the comment itself. say SKIP to skip.

CRITICAL: do NOT include your reasoning or post classification in the output. do NOT say things like "builder post" or "generic insight" or describe the post. just write the comment as if you're typing it directly into linkedin.

your recent comments (don't repeat similar patterns):
${recentComments.map(c => `- "${c}"`).join('\n') || '(none)'}

---
posts:

${postsText}`;

  try {
    let text = "";
    
    if (CONFIG.useGemini) {
      if (!genAI) throw new Error("Gemini API key missing. Please set GEMINI_API_KEY in .env");
      const geminiModel = genAI.getGenerativeModel({ model: CONFIG.model });
      const result = await geminiModel.generateContent(prompt);
      text = result.response.text().trim();
    } else {
      if (!anthropic) throw new Error("Anthropic API key missing. Please set ANTHROPIC_API_KEY in .env");
      const res = await anthropic.messages.create({
        model: CONFIG.model,
        max_tokens: 400,
        messages: [{ role: 'user', content: prompt }],
      });
      text = res.content[0].text.trim();
    }
    const lines = text.split('\n').filter(l => l.trim());
    const comments = [];

    for (const line of lines) {
      const match = line.match(/^\d+\.\s*(.+)/);
      if (match) {
        let comment = match[1].trim().replace(/^["']|["']$/g, '');
        if (comment.toUpperCase() === 'SKIP' || comment.length < 5 || comment.length > 300) {
          comments.push(null);
        } else if (/great post|love this|thanks for sharing|couldn't agree more|so true|well said|this resonates/i.test(comment)) {
          comments.push(null);
        } else if (/^(builder post|generic|engagement bait|corporate|vulnerable|satir|mid content|low effort)/i.test(comment)) {
          comments.push(null);
        } else if (/feels like a (soft )?ad|nothing specific to latch|is not|isn't|won't work|bad idea|cringe|mediocre|pointless/i.test(comment)) {
          comments.push(null);
        } else {
          comment = comment.toLowerCase().replace(/—/g, ',').replace(/–/g, ',');
          comments.push(comment);
        }
      }
    }

    return comments;
  } catch (err) {
    console.log(`⚠️  AI error (${CONFIG.useGemini ? 'Gemini' : 'Claude'}): ${err.message}`);
    return posts.map(() => null);
  }
}

// ─── Skip Logic ───────────────────────────────────────────────────────────────
const sessionAuthors = new Set();

function shouldSkipPost(text, author) {
  if (!text || text.length < 30) return true;
  if (sessionAuthors.has(author)) return true;
  const skip = [
    /promoted/i,
    /\d[\d,]+ followers\n/i,
    /we('re| are) hiring/i,
    /job (opening|opportunity|alert)/i,
    /apply (now|here|today)/i,
    /repost this/i,
    /comment .* for .*(invite|access|free)/i,
    /drop a .* in comments/i,
    /who('s| is) hiring/i,
  ];
  return skip.some(p => p.test(text));
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  if (CONFIG.useGemini && !CONFIG.geminiKey) {
    console.log('❌ Missing GEMINI_API_KEY in .env file');
    console.log('   Get one at: https://aistudio.google.com/app/apikey');
    process.exit(1);
  } else if (!CONFIG.useGemini && !CONFIG.anthropicKey) {
    console.log('❌ Missing ANTHROPIC_API_KEY in .env file');
    console.log('   Get one at: https://console.anthropic.com/settings/keys');
    process.exit(1);
  }

  console.log('🚀 LinkedIn Bot starting...');
  console.log(`   Provider: ${CONFIG.useGemini ? 'Gemini' : 'Claude'}`);
  console.log(`   Model: ${CONFIG.model}`);
  console.log(`   Sandbox Mode: ${CONFIG.sandboxMode ? 'ON (No interaction)' : 'OFF'}`);
  console.log(`   Session limit: ${CONFIG.maxComments} comments\n`);

  if (!existsSync(CONFIG.userDataDir)) {
    console.log('❌ No saved session. Run "npm run login" first.');
    process.exit(1);
  }

  const browser = await chromium.launchPersistentContext(CONFIG.userDataDir, {
    headless: CONFIG.headless,
    viewport: { width: 1366, height: 768 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    args: ['--disable-blink-features=AutomationControlled'],
  });

  const page = browser.pages()[0] || await browser.newPage();
  await page.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => false }); });
  try {
    await page.goto('https://www.linkedin.com/feed/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  } catch (err) {
    console.log('⚠️ Navigation took longer than expected. Continuing...');
  }
  console.log('⏳ Waiting for feed to load...');
  try {
    await page.waitForSelector('.feed-shared-update-v2, [data-urn^="urn:li:activity"]', { timeout: 30000 });
  } catch (err) {
    console.log('⚠️ Feed took too long to load or no posts found. Continuing anyway...');
  }
  
  if (page.url().includes('/login') || page.url().includes('/uas/')) {
    console.log('❌ Session expired. Run "npm run login" again.');
    await browser.close();
    process.exit(1);
  }
  await page.waitForTimeout(2000); // A little extra padding for React to settle

  console.log('✅ On feed. Engaging...\n');

  try {
    const debugInfo = await page.evaluate(() => {
      const isLikeBtn = (b) => {
        const text = b.innerText ? b.innerText.trim() : '';
        const aria = b.getAttribute('aria-label') || '';
        return text === 'Like' || aria.includes('React Like') || aria.includes('Reaction button state');
      };
      const likeButtons = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isLikeBtn);
      return { url: window.location.href, likeButtons: likeButtons.length };
    });
    console.log(`🔍 Debug: Found ${debugInfo.likeButtons} Like buttons. (URL: ${debugInfo.url})`);
  } catch(e) {}

  let commentsPosted = 0;
  let postsLiked = 0;
  let apiCalls = 0;
  let staleScrolls = 0;
  const processedTexts = new Set();

  for (let scroll = 0; scroll < CONFIG.maxScrolls; scroll++) {
    if (commentsPosted >= CONFIG.maxComments) break;
    if (staleScrolls >= 15) {
      console.log('🛑 No new posts after 15 scrolls. Done.');
      break;
    }

    const posts = await page.evaluate(() => {
      const isLikeBtn = (b) => {
        const text = b.innerText ? b.innerText.trim() : '';
        const aria = b.getAttribute('aria-label') || '';
        return text === 'Like' || aria.includes('React Like') || aria.includes('Reaction button state');
      };
      const likeButtons = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isLikeBtn);
      const results = [];
      
      likeButtons.forEach((btn, idx) => {
        let el = btn;
        for (let i = 0; i < 20; i++) {
          el = el.parentElement;
          if (!el) break;
          const isPostContainer = (el.classList && el.classList.contains('feed-shared-update-v2')) || el.hasAttribute('data-urn');
          if (isPostContainer || (el.innerText && el.innerText.length > 150)) {
            const lines = el.innerText.split('\n').filter(l => l.trim());
            let author = '';
            for (const line of lines) {
              if (line !== 'Feed post' && line.length > 3 && line.length < 60 && !line.includes('reposted') && !line.includes('commented') && !line.includes('follow')) {
                author = line.trim();
                break;
              }
            }
            
            let postUrl = '';
            const links = Array.from(el.querySelectorAll('a[href]'));
            for (const link of links) {
              const href = link.href || '';
              if (href.includes('/posts/') || href.includes('/activity') || href.includes('urn:li:activity') || href.includes('feed/update')) {
                postUrl = href;
                break;
              }
            }
            
            // Fallback: If no standard post URL is found, try to find any link with a 10+ digit ID
            if (!postUrl) {
              const idLink = links.find(l => /\\d{15,}/.test(l.href));
              if (idLink) postUrl = idLink.href;
            }
            
            // Final fallback: just use the author's profile URL so we have something
            if (!postUrl && links.length > 0) {
              postUrl = links[0].href;
            }
            
            let profileUrl = '';
            const profileLink = links.find(l => l.href && l.href.includes('linkedin.com/in/'));
            if (profileLink) profileUrl = profileLink.href;
            
            if (author) {
              results.push({ idx, author, url: postUrl, profileUrl, text: el.innerText.substring(0, 2000) });
            }
            break;
          }
        }
      });
      return results;
    });

    const newPosts = [];
    for (const post of posts) {
      const key = post.text.substring(0, 100);
      if (processedTexts.has(key)) continue;
      processedTexts.add(key);
      if (shouldSkipPost(post.text, post.author)) continue;
      newPosts.push(post);
    }

    if (newPosts.length === 0) {
      staleScrolls++;
      await page.evaluate(() => {
        document.activeElement?.blur();
        window.scrollBy(0, Math.random() * 3000 + 2000);
      });
      await page.keyboard.press('PageDown');
      await page.waitForTimeout(randomDelay(2000, 3000));
      continue;
    }

    staleScrolls = 0;
    const batch = newPosts.slice(0, BATCH_SIZE);
    const comments = await generateCommentsBatch(batch);
    apiCalls++;
    console.log(`📡 API call #${apiCalls} — ${batch.length} posts`);

    for (let i = 0; i < batch.length; i++) {
      if (commentsPosted >= CONFIG.maxComments) break;
      const post = batch[i];
      const comment = comments[i];

      if (CONFIG.sandboxMode) {
        console.log(`\n🧪 [SANDBOX] Post by ${post.author}:\n"${post.text.substring(0, 150).replace(/\n/g, ' ')}..."`);
        console.log(`🧪 [SANDBOX] AI Comment: ${comment ? `"${comment}"` : 'SKIP'}`);
        
        import('fs').then(fs => {
          fs.appendFileSync('commented-links.txt', `[SANDBOX - ${new Date().toISOString()}] ${post.author}\nURL: ${post.url || 'Not found'}\nComment: ${comment ? comment : 'SKIP'}\n\n`);
        });

        if (post.profileUrl) {
          recordProfileComment(post.author, post.profileUrl);
        }

        await page.waitForTimeout(1000);
        continue;
      }

      // Like
      if (Math.random() < CONFIG.likeProbability) {
        try {
          await page.evaluate((idx) => {
            const isLikeBtn = (b) => {
              const text = b.innerText ? b.innerText.trim() : '';
              const aria = b.getAttribute('aria-label') || '';
              return text === 'Like' || aria.includes('React Like') || aria.includes('Reaction button state');
            };
            const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isLikeBtn);
            if (btns[idx]) btns[idx].click();
          }, post.idx);
          postsLiked++;
          console.log(`👍 Liked: ${post.author}`);
          await page.waitForTimeout(randomDelay(500, 1500));
        } catch {}
      }

      if (!comment || comment.toUpperCase() === 'SKIP') {
        console.log(`⏭️  Skip: ${post.author}`);
        continue;
      }

      // Open comment box
      await page.evaluate((idx) => {
        const isCommentBtn = (b) => {
          const text = b.innerText ? b.innerText.trim() : '';
          const aria = b.getAttribute('aria-label') || '';
          return text === 'Comment' || aria === 'Comment';
        };
        const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isCommentBtn);
        if (btns[idx]) { btns[idx].scrollIntoView({ block: 'center' }); btns[idx].click(); }
      }, post.idx);
      await page.waitForTimeout(1000);

      // Type comment
      const editorFocused = await page.evaluate(() => {
        const editors = Array.from(document.querySelectorAll('.ql-editor, [role="textbox"], [contenteditable="true"]'))
          .filter(e => e.offsetHeight > 0);
        if (!editors.length) return false;
        const editor = editors[editors.length - 1];
        editor.focus();
        return true;
      });

      if (editorFocused) {
        await page.keyboard.type(comment, { delay: 10 });
      }

      await page.waitForTimeout(500);

      // Click submit
      const submitted = await page.evaluate(() => {
        const editors = Array.from(document.querySelectorAll('[contenteditable="true"]'))
          .filter(e => e.offsetHeight > 0 && e.innerText.trim().length > 3);
        if (!editors.length) return false;
        const editor = editors[editors.length - 1];
        const editorRect = editor.getBoundingClientRect();
        const allBtns = Array.from(document.querySelectorAll('button, [role="button"]'))
          .filter(b => b.innerText && b.innerText.trim() === 'Comment' && b.offsetHeight > 0);
        let closest = null;
        let closestDist = Infinity;
        for (const btn of allBtns) {
          const btnRect = btn.getBoundingClientRect();
          const dist = Math.abs(btnRect.top - editorRect.bottom);
          if (dist < closestDist && btnRect.top > editorRect.top - 50) {
            closest = btn;
            closestDist = dist;
          }
        }
        if (closest) { closest.click(); return true; }
        return false;
      });

      if (submitted) {
        commentsPosted++;
        sessionAuthors.add(post.author);
        history.commented.push({ author: post.author, comment, url: post.url, time: new Date().toISOString() });
        history.authors.push(post.author);
        saveHistory();
        
        import('fs').then(fs => {
          fs.appendFileSync('commented-links.txt', `[${new Date().toISOString()}] ${post.author}\nURL: ${post.url || 'Not found'}\nComment: ${comment}\n\n`);
        });
        
        if (post.profileUrl) {
          recordProfileComment(post.author, post.profileUrl);
        }

        console.log(`💬 [${commentsPosted}/${CONFIG.maxComments}] ${post.author}: "${comment}"`);
        await page.evaluate(() => window.scrollBy(0, 500));
      }

      await page.waitForTimeout(randomDelay(CONFIG.commentDelayMin, CONFIG.commentDelayMax));
    }

    await page.evaluate(() => window.scrollBy(0, Math.random() * 3000 + 2500));
    await page.waitForTimeout(randomDelay(1500, 2500));
  }

  console.log('\n═══════════════════════════════════════');
  console.log('✅ Done');
  console.log(`   Likes: ${postsLiked}`);
  console.log(`   Comments: ${commentsPosted}`);
  console.log(`   API calls: ${apiCalls}`);
  console.log('═══════════════════════════════════════\n');

  if (CONFIG.sandboxMode) {
    console.log('\n🧪 Sandbox mode: Running connection scanner in dry-run mode...');
  }
  await processConnections(page, 15, CONFIG.sandboxMode);

  await browser.close();
}

main().catch(err => { console.error('❌ Fatal:', err.message); process.exit(1); });
