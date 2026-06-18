import { config } from 'dotenv';
config();
async function listModels() {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${process.env.GEMINI_API_KEY}`);
  const data = await res.json();
  if (data.models) {
    console.log(data.models.map(m => m.name).filter(n => n.includes('gemini')));
  } else {
    console.log("Error:", data);
  }
}
listModels();
