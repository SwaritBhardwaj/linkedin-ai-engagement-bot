import { chromium } from 'playwright';
import Anthropic from '@anthropic-ai/sdk';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { config as loadEnv } from 'dotenv';
loadEnv();

// ─── Config ───────────────────────────────────────────────────────────────────
const CONFIG = {
  anthropicKey: process.env.ANTHROPIC_API_KEY || '',
  model: process.env.MODEL || 'claude-sonnet-4-6',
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

// ─── Claude ───────────────────────────────────────────────────────────────────
const anthropic = new Anthropic({ apiKey: CONFIG.anthropicKey });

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
    const res = await anthropic.messages.create({
      model: CONFIG.model,
      max_tokens: 400,
      messages: [{ role: 'user', content: prompt }],
    });

    const text = res.content[0].text.trim();
    const lines = text.split('\n').filter(l => l.trim());
    const comments = [];

    for (const line of lines) {
      const match = line.match(/^\d+\.\s*(.+)/);
      if (match) {
        let comment = match[1].trim().replace(/^["']|["']$/g, '');
        if (comment === 'SKIP' || comment.length < 5 || comment.length > 300) {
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
    console.log(`⚠️  Claude error: ${err.message}`);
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
  if (!CONFIG.anthropicKey) {
    console.log('❌ Missing ANTHROPIC_API_KEY in .env file');
    console.log('   Get one at: https://console.anthropic.com/settings/keys');
    process.exit(1);
  }

  console.log('🚀 LinkedIn Bot starting...');
  console.log(`   Model: ${CONFIG.model}`);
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
  await page.goto('https://www.linkedin.com/feed/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);

  if (page.url().includes('/login') || page.url().includes('/uas/')) {
    console.log('❌ Session expired. Run "npm run login" again.');
    await browser.close();
    process.exit(1);
  }

  console.log('✅ On feed. Engaging...\n');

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
      const likeButtons = Array.from(document.querySelectorAll('button')).filter(b => b.innerText === 'Like');
      const results = [];
      likeButtons.forEach((btn, idx) => {
        let el = btn;
        for (let i = 0; i < 15; i++) {
          el = el.parentElement;
          if (!el) break;
          if (el.innerText && el.innerText.length > 200) {
            const lines = el.innerText.split('\n').filter(l => l.trim());
            let author = '';
            for (const line of lines) {
              if (line !== 'Feed post' && line.length > 3 && line.length < 60 && !line.includes('reposted') && !line.includes('commented') && !line.includes('follow')) {
                author = line.trim();
                break;
              }
            }
            results.push({ idx, author, text: el.innerText.substring(0, 2000) });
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

      // Like
      if (Math.random() < CONFIG.likeProbability) {
        try {
          await page.evaluate((idx) => {
            const btns = Array.from(document.querySelectorAll('button')).filter(b => b.innerText === 'Like');
            if (btns[idx]) btns[idx].click();
          }, post.idx);
          postsLiked++;
          console.log(`👍 Liked: ${post.author}`);
          await page.waitForTimeout(randomDelay(500, 1500));
        } catch {}
      }

      if (!comment) {
        console.log(`⏭️  Skip: ${post.author}`);
        continue;
      }

      // Open comment box
      await page.evaluate((idx) => {
        const btns = Array.from(document.querySelectorAll('button')).filter(b => b.innerText === 'Comment');
        if (btns[idx]) { btns[idx].scrollIntoView({ block: 'center' }); btns[idx].click(); }
      }, post.idx);
      await page.waitForTimeout(1000);

      // Type comment
      await page.evaluate((commentText) => {
        const editors = Array.from(document.querySelectorAll('[contenteditable="true"]'))
          .filter(e => e.offsetHeight > 0 && (e.innerText.trim() === '' || e.innerText.trim() === '\n'));
        if (!editors.length) return;
        const editor = editors[editors.length - 1];
        editor.focus();
        editor.innerHTML = `<p>${commentText}</p>`;
        editor.dispatchEvent(new Event('input', { bubbles: true }));
      }, comment);

      await page.waitForTimeout(500);

      // Click submit
      const submitted = await page.evaluate(() => {
        const editors = Array.from(document.querySelectorAll('[contenteditable="true"]'))
          .filter(e => e.offsetHeight > 0 && e.innerText.trim().length > 3);
        if (!editors.length) return false;
        const editor = editors[editors.length - 1];
        const editorRect = editor.getBoundingClientRect();
        const allBtns = Array.from(document.querySelectorAll('button'))
          .filter(b => b.innerText.trim() === 'Comment' && b.offsetHeight > 0);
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
        history.commented.push({ author: post.author, comment, time: new Date().toISOString() });
        history.authors.push(post.author);
        saveHistory();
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

  await browser.close();
}

main().catch(err => { console.error('❌ Fatal:', err.message); process.exit(1); });
