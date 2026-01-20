const express = require("express");
const axios = require("axios");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json());

// ------------------------------------------------
// ENV VARIABLES (Render)
// ------------------------------------------------
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const MEMORY_URL = process.env.MEMORY_URL;   // https://api.npoint.io/5ab86a62a858a96416ec
const USAGE_URL = process.env.USAGE_URL;     // https://api.npoint.io/6d7235d256694c8ecda4
const MONTHLY_LIMIT = 10000;

// ------------------------------------------------
// USAGE LIMIT HANDLING
// ------------------------------------------------
async function loadUsage() {
  try {
    const res = await axios.get(USAGE_URL);
    return res.data;
  } catch {
    return { month: new Date().getMonth(), count: 0 };
  }
}

async function saveUsage(data) {
  await axios.put(USAGE_URL, data, {
    headers: { "Content-Type": "application/json" }
  });
}

async function checkAndUpdateUsage() {
  let usage = await loadUsage();
  const currentMonth = new Date().getMonth();

  if (usage.month !== currentMonth) {
    usage.month = currentMonth;
    usage.count = 0;
  }

  if (usage.count >= MONTHLY_LIMIT) {
    return { allowed: false, usage };
  }

  usage.count++;
  await saveUsage(usage);
  return { allowed: true, usage };
}

// ------------------------------------------------
// MEMORY SYSTEM
// ------------------------------------------------
async function loadMemory() {
  try {
    const res = await axios.get(MEMORY_URL);
    return res.data;
  } catch {
    return {
      name: "Pikco",
      mood: "neutral",
      language: "hinglish",
      personality: "warm",
      facts: {}
    };
  }
}

async function saveMemory(data) {
  await axios.put(MEMORY_URL, data, {
    headers: { "Content-Type": "application/json" }
  });
}

async function updateMemory(key, value) {
  let mem = await loadMemory();
  mem[key] = value;
  await saveMemory(mem);
}

// ------------------------------------------------
// PERSONALITIES
// ------------------------------------------------
const PERSONALITIES = {
  warm: "You are warm, caring, soft, and emotionally supportive.",
  flirt: "You are playful, teasing, charming, and slightly flirty.",
  formal: "You are professional, polite, calm, and serious.",
  energetic: "You are high-energy, fun, motivating, and enthusiastic.",
  sarcastic: "You are witty, sharp, and sarcastic in a friendly way."
};

// ------------------------------------------------
// EMOTIONAL VOICES
// ------------------------------------------------
const VOICES = {
  neutral: "CLOUD_FEMALE_1",
  happy: "CLOUD_FEMALE_2",
  sad: "CLOUD_FEMALE_3",
  angry: "CLOUD_FEMALE_4"
};

// ------------------------------------------------
// LANGUAGE MODE
// ------------------------------------------------
function bilingualFormat(userText, mode) {
  if (mode === "hinglish") return `Reply naturally in Hinglish: ${userText}`;
  if (mode === "hindi") return `Reply ONLY in Hindi: ${userText}`;
  return `Reply ONLY in English: ${userText}`;
}

// ------------------------------------------------
// MAIN CHAT ROUTE
// ------------------------------------------------
app.post("/chat", async (req, res) => {
  const { text } = req.body;

  if (!text) {
    return res.status(400).json({ error: "Missing text input." });
  }

  const check = await checkAndUpdateUsage();
  if (!check.allowed) {
    return res.status(429).json({
      error: "Monthly limit reached.",
      used: check.usage.count,
      limit: MONTHLY_LIMIT
    });
  }

  try {
    // Load Astra memory
    let mem = await loadMemory();

    // Basic emotional detection
    const t = text.toLowerCase();
    if (t.includes("sad") || t.includes("hurt")) mem.mood = "sad";
    else if (t.includes("angry") || t.includes("annoyed")) mem.mood = "angry";
    else if (t.includes("happy") || t.includes("excited")) mem.mood = "happy";
    await saveMemory(mem);

    // Personality selection
    const personalityBlock =
      PERSONALITIES[mem.personality] || PERSONALITIES.warm;

    // Language formatting
    const languageBlock = bilingualFormat(text, mem.language);

    // FINAL PROMPT FOR GEMINI
    const finalPrompt = `
Astra is an AI assistant.
User: ${mem.name}
Current mood: ${mem.mood}
Personality: ${mem.personality}

${personalityBlock}

User said: "${text}"
Respond following the language rule: ${languageBlock}
`;

    // --------------------------
    // 1️⃣ ASTRA TEXT GENERATION
    // --------------------------
    const chatResponse = await axios({
      url: `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent`,
      method: "POST",
      params: { key: GEMINI_API_KEY },
      data: {
        contents: [{ parts: [{ text: finalPrompt }] }]
      }
    });

    const replyText =
      chatResponse.data?.candidates?.[0]?.content?.parts?.[0]?.text ||
      "I'm having trouble thinking right now.";

    // --------------------------
    // 2️⃣ SELECT VOICE BY MOOD
    // --------------------------
    const chosenVoice = VOICES[mem.mood] || VOICES.neutral;

    // --------------------------
    // 3️⃣ TEXT → TTS AUDIO
    // --------------------------
    const ttsResponse = await axios({
      url: `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-tts:generate`,
      method: "POST",
      params: { key: GEMINI_API_KEY },
      data: {
        input: { text: replyText },
        voice: { name: chosenVoice, languageCode: "en-US" },
        audioConfig: { audioEncoding: "MP3" }
      }
    });

    const audio = ttsResponse.data.audioContent;

    res.json({
      success: true,
      text: replyText,
      audio,
      memory: mem,
      remaining: MONTHLY_LIMIT - check.usage.count
    });

  } catch (err) {
    console.error(err.response?.data || err);
    res.status(500).json({ error: "Astra backend crashed." });
  }
});

// ------------------------------------------------
app.get("/", (req, res) => {
  res.send("Astra backend is running 💙");
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log("Astra server online on port", port));
