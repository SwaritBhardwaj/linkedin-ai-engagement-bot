import { GoogleGenerativeAI } from '@google/generative-ai';
import { config } from 'dotenv';
config();
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
async function testModel(modelName) {
  try {
    const model = genAI.getGenerativeModel({ model: modelName });
    const result = await model.generateContent("Say hello!");
    console.log(`[${modelName}] Success: ${result.response.text()}`);
  } catch(e) {
    console.log(`[${modelName}] Error:`, e.message);
  }
}
async function run() {
  await testModel('gemini-flash-latest');
  await testModel('gemini-2.5-flash');
  await testModel('gemini-2.5-flash-lite');
}
run();
