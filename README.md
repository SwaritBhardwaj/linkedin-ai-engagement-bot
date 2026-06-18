# LinkedIn AI Bot

An AI-powered bot that scrolls your LinkedIn feed, likes posts, and drops comments that sound like you wrote them. Uses Claude for comment generation with full personality control.

## Features

- Scrolls your LinkedIn feed automatically
- Likes posts (~75% of them)
- Generates contextual comments using Claude AI
- Skips ads, job posts, and engagement bait
- Fully customizable personality via `personality.md`
- Persistent login (log in once with 2FA, never again)
- Batches API calls to minimize cost (~$0.02/session)
- Tracks comment history to avoid repeating yourself

## Requirements

- [Node.js](https://nodejs.org/) 18+
- An [Anthropic API key](https://console.anthropic.com/settings/keys) (Claude)
- A LinkedIn account

## Setup

```bash
# 1. Clone and install
git clone https://github.com/YOUR_USERNAME/linkedin-ai-bot.git
cd linkedin-ai-bot
npm install

# 2. Install browser
npm run setup

# 3. Create .env file with your API key
cp .env.example .env
# Edit .env and add your ANTHROPIC_API_KEY

# 4. Log into LinkedIn (one time — handles 2FA)
npm run login
# Browser opens → log in manually → session saves automatically
```

## Usage

```bash
npm start
```

Or on Windows, double-click `RUN.bat`.

The bot will:
1. Open your LinkedIn feed
2. Scroll through posts
3. Like and comment based on your personality settings
4. Stop after 10 comments (configurable)

## Customization

### Change the personality

Edit `personality.md` to change how the bot comments. This file controls:
- Tone and voice
- What to comment on vs skip
- How to match post energy
- Rules about being nice/mean

### Change settings

Edit `.env`:

```env
ANTHROPIC_API_KEY=sk-ant-your-key    # Required
MODEL=claude-sonnet-4-6               # Which Claude model to use
MAX_COMMENTS=10                       # Comments per session
LIKE_PROBABILITY=0.75                 # Chance to like each post (0-1)
HEADLESS=false                        # Run browser hidden (true/false)
```

## Cost

The bot batches 5 posts per API call. A typical 10-comment session uses 2-4 API calls, costing ~$0.01-0.03.

## How it works

1. Uses Playwright with a persistent browser profile (no credentials stored in code)
2. Finds posts by locating Like/Comment buttons in the DOM
3. Sends batches of posts to Claude with your personality prompt
4. Claude generates comments or says SKIP
5. Bot types the comment and clicks submit
6. Tracks history to avoid duplicate engagement

## Disclaimer

This tool is for educational purposes. Use responsibly. Automated engagement may violate LinkedIn's Terms of Service. The author is not responsible for any account restrictions.

## License

MIT
