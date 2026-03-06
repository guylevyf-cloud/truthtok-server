import express from 'express';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import fetch from 'node-fetch';
import FormData from 'form-data';
import cors from 'cors';

const execFileAsync = promisify(execFile);
const app = express();

app.use(cors());
app.use(express.json());

const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY;

// ── בדיקת תקינות ──────────────────────────
app.get('/', (req, res) => {
  res.json({ status: 'TruthTok server running ✓' });
});

// ── נקודת הקצה הראשית ────────────────────
app.post('/check', async (req, res) => {
  const { url } = req.body;

  if (!url || !url.includes('tiktok.com')) {
    return res.status(400).json({ error: 'נא לשלוח קישור TikTok תקין' });
  }

  const tmpFile = `/tmp/tiktok_${Date.now()}.mp4`;

  try {
    console.log('⬇️  מוריד סרטון:', url);

    // הורדת הסרטון עם yt-dlp
    await execFileAsync('yt-dlp', [
      url,
      '--output', tmpFile,
      '--format', 'mp4/best[ext=mp4]/best',
      '--max-filesize', '50m',
      '--no-playlist',
      '--quiet',
    ], { timeout: 60000 });

    if (!fs.existsSync(tmpFile)) {
      throw new Error('הורדת הסרטון נכשלה');
    }

    const fileSize = fs.statSync(tmpFile).size;
    console.log('✅ הסרטון הורד:', Math.round(fileSize / 1024 / 1024 * 10) / 10, 'MB');

    // המרה ל-base64 לשליחה ל-Claude
    const videoBuffer = fs.readFileSync(tmpFile);
    const base64Video = videoBuffer.toString('base64');

    console.log('🤖 שולח ל-Claude לניתוח...');

    // שליחה ל-Claude עם הוידאו
    const claudeRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ANTHROPIC_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-opus-4-5-20251101',
        max_tokens: 1500,
        tools: [{ type: 'web_search_20250305', name: 'web_search' }],
        messages: [{
          role: 'user',
          content: [
            {
              type: 'video',
              source: {
                type: 'base64',
                media_type: 'video/mp4',
                data: base64Video,
              },
            },
            {
              type: 'text',
              text: `צפה בסרטון TikTok הזה ובדוק עובדות.

אתה מומחה בדיקת עובדות. זהה את כל הטענות שנאמרות בסרטון ובדוק אם הן נכונות.

ענה אך ורק ב-JSON בלי backticks:
{
  "verdict_en": "good"|"bad"|"mixed"|"neutral",
  "verdict": "<פסיקה קצרה בעברית>",
  "score": <0-100>,
  "summary": "<2 משפטים בעברית>",
  "analysis": "<3-5 משפטים מפורטים>",
  "claims": [
    {
      "text": "<הטענה שנאמרה>",
      "tag": "<נכון|שגוי|חלקי|לא ניתן לאימות>",
      "type": "good"|"bad"|"mixed"|"neutral",
      "icon": "✓"|"✗"|"~"|"?",
      "explanation": "<הסבר קצר>"
    }
  ]
}`
            }
          ]
        }]
      })
    });

    const claudeData = await claudeRes.json();

    if (claudeData.error) {
      throw new Error(claudeData.error.message);
    }

    const text = (claudeData.content || [])
      .filter(b => b.type === 'text')
      .map(b => b.text)
      .join('');

    const result = JSON.parse(text.replace(/```json|```/g, '').trim());

    console.log('✅ ניתוח הושלם:', result.verdict);
    res.json(result);

  } catch (err) {
    console.error('❌ שגיאה:', err.message);
    res.status(500).json({ error: err.message || 'שגיאה בעיבוד הסרטון' });
  } finally {
    // מחיקת הקובץ הזמני
    if (fs.existsSync(tmpFile)) {
      fs.unlinkSync(tmpFile);
    }
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 TruthTok server פועל על פורט ${PORT}`);
});
