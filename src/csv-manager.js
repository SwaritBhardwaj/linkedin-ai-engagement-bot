import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve('data');
const CSV_FILE = path.join(DATA_DIR, 'commented_profiles.csv');

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Ensure CSV file exists with headers
if (!fs.existsSync(CSV_FILE)) {
  fs.writeFileSync(CSV_FILE, 'author,profileUrl,commentedAt,status\n');
}

/**
 * Escapes a string for CSV
 */
function escapeCsv(str) {
  if (!str) return '';
  const stringified = String(str);
  if (stringified.includes(',') || stringified.includes('"') || stringified.includes('\n')) {
    return `"${stringified.replace(/"/g, '""')}"`;
  }
  return stringified;
}

/**
 * Reads the CSV and parses into an array of objects
 */
export function getProfiles() {
  if (!fs.existsSync(CSV_FILE)) return [];
  const content = fs.readFileSync(CSV_FILE, 'utf-8');
  const lines = content.split('\n').filter(l => l.trim().length > 0);
  const profiles = [];
  
  // Skip header
  for (let i = 1; i < lines.length; i++) {
    // Basic regex to split by comma outside quotes
    const row = lines[i].match(/(?:\\"|[^",]+|"(?:\\"|[^"])*")*/g)
      .filter(r => r !== '')
      .map(r => r.replace(/^"|"$/g, '').replace(/""/g, '"'));
      
    if (row.length >= 4) {
      profiles.push({
        author: row[0],
        profileUrl: row[1],
        commentedAt: row[2],
        status: row[3]
      });
    }
  }
  return profiles;
}

/**
 * Saves an array of profile objects back to the CSV
 */
export function saveProfiles(profiles) {
  let content = 'author,profileUrl,commentedAt,status\n';
  for (const p of profiles) {
    content += `${escapeCsv(p.author)},${escapeCsv(p.profileUrl)},${escapeCsv(p.commentedAt)},${escapeCsv(p.status)}\n`;
  }
  fs.writeFileSync(CSV_FILE, content);
}

/**
 * Add a new profile to the CSV
 */
export function recordProfileComment(author, profileUrl) {
  if (!profileUrl || !profileUrl.includes('/in/')) return; // Only track real profile URLs
  
  const profiles = getProfiles();
  // Check if we already have them waiting
  const existing = profiles.find(p => p.profileUrl === profileUrl);
  if (existing) {
    existing.commentedAt = new Date().toISOString();
    existing.status = 'WAITING_FOR_REPLY';
  } else {
    profiles.push({
      author,
      profileUrl,
      commentedAt: new Date().toISOString(),
      status: 'WAITING_FOR_REPLY'
    });
  }
  saveProfiles(profiles);
}

/**
 * Clean up profiles older than 7 days that haven't replied
 */
export function cleanupExpiredProfiles() {
  const profiles = getProfiles();
  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
  const now = Date.now();
  
  const filtered = profiles.filter(p => {
    if (p.status === 'WAITING_FOR_REPLY') {
      const commentedAt = new Date(p.commentedAt).getTime();
      if (now - commentedAt > SEVEN_DAYS_MS) {
        return false; // Remove from list
      }
    }
    return true;
  });
  
  saveProfiles(filtered);
}
