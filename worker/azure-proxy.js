/**
 * GA SPEAK AI — Azure Speech 프록시 (Cloudflare Workers)
 *
 * 목적: 브라우저 코드에 Azure 키를 절대 넣지 않고, 여러 사용자가 같은 키를
 *       서버(Worker) 뒤에 안전하게 두고 발음 평가(assess)와 TTS(tts)를 쓰게 한다.
 *
 * 엔드포인트 (모두 POST, JSON 요청/응답, CORS 허용):
 *   POST /assess  { audio: "<Base64 16kHz 16-bit mono WAV>", referenceText: "...", language?: "en-US", format?: "detailed", prosody?: false }
 *                 -> Azure Pronunciation Assessment 응답(JSON)을 그대로 반환
 *   POST /tts     { text: "...", voice?: "en-US-JennyNeural", rate?: 1.0, language?: "en-US" }
 *                 -> Azure Neural TTS 오디오(audio/mpeg)를 그대로 반환
 *
 * 환경 변수(Secret) — 코드에 키를 쓰지 말고 `wrangler secret put`으로 넣는다:
 *   AZURE_SPEECH_KEY     : Azure Speech 구독 키 (필수)
 *   AZURE_SPEECH_REGION  : Azure 리전, 기본 koreacentral (선택)
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400'
};

const MAX_AUDIO_B64_CHARS = 8 * 1024 * 1024; // ≈ 6MB WAV (15초 16kHz mono보다 충분히 큼)
const VOICE_RE = /^[a-z]{2,3}-[A-Z]{2}(-[A-Za-z]+)?-[A-Za-z]+Neural$/;
const REGION_RE = /^[a-z0-9]+$/i;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function utf8ToB64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function regionOf(env) {
  const r = String((env && env.AZURE_SPEECH_REGION) || '').trim();
  return REGION_RE.test(r) ? r.toLowerCase() : 'koreacentral';
}

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function handleAssess(request, env) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: 'JSON body required: { audio(Base64 WAV), referenceText, language?, format?, prosody? }' }, 400);
  }
  const audioB64 = typeof body.audio === 'string' ? body.audio : '';
  const referenceText = typeof body.referenceText === 'string' ? body.referenceText : '';
  if (!audioB64) return json({ error: 'audio (Base64 16kHz mono WAV) is required' }, 400);
  if (audioB64.length > MAX_AUDIO_B64_CHARS) return json({ error: 'audio too large (keep recordings under 15 seconds)' }, 413);

  const language = /^[a-z]{2}-[A-Z]{2}$/.test(String(body.language || '')) ? body.language : 'en-US';
  const format = body.format === 'simple' ? 'simple' : 'detailed';

  const assessment = {
    ReferenceText: referenceText,
    GradingSystem: 'HundredMark',
    Granularity: 'Phoneme',
    Dimension: 'Comprehensive',
    EnableMiscue: true
  };
  if (body.prosody === true) assessment.EnableProsodyAssessment = true;

  const region = regionOf(env);
  const url = `https://${region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=${encodeURIComponent(language)}&format=${format}`;

  const azureRes = await fetch(url, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY,
      'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000',
      'Pronunciation-Assessment': utf8ToB64(JSON.stringify(assessment)),
      'Accept': 'application/json'
    },
    body: b64ToBytes(audioB64)
  });

  const text = await azureRes.text();
  return new Response(text, {
    status: azureRes.status,
    headers: {
      ...CORS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

async function handleTts(request, env) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: 'JSON body required: { text, voice?, rate? }' }, 400);
  }
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return json({ error: 'text is required' }, 400);
  if (text.length > 600) return json({ error: 'text too long (max 600 chars)' }, 400);

  const voice = VOICE_RE.test(String(body.voice || '')) ? body.voice : 'en-US-JennyNeural';
  const rateNum = (typeof body.rate === 'number' && body.rate >= 0.25 && body.rate <= 2.5) ? body.rate : 1.0;
  const pct = rateNum === 1 ? '+0%' : `${Math.round((rateNum - 1) * 100)}%`;
  const lang = voice.split('-').slice(0, 2).join('-');

  const ssml = `<speak version="1.0" xml:lang="${escapeXml(lang)}"><voice name="${escapeXml(voice)}"><prosody rate="${pct}">${escapeXml(text)}</prosody></voice></speak>`;

  const region = regionOf(env);
  const azureRes = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
      'User-Agent': 'ga-speak-ai-proxy'
    },
    body: ssml
  });

  if (!azureRes.ok) {
    const detail = await azureRes.text();
    return json({ error: 'Azure TTS failed', status: azureRes.status, detail: detail.slice(0, 300) }, azureRes.status === 429 ? 429 : 502);
  }
  const audio = await azureRes.arrayBuffer();
  return new Response(audio, {
    status: 200,
    headers: {
      ...CORS,
      'Content-Type': 'audio/mpeg',
      'Cache-Control': 'no-store'
    }
  });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'POST') return json({ error: 'Method not allowed. Use POST /assess or POST /tts' }, 405);

    const key = env && env.AZURE_SPEECH_KEY;
    if (!key) return json({ error: 'AZURE_SPEECH_KEY secret is not configured. Run: wrangler secret put AZURE_SPEECH_KEY' }, 500);

    const url = new URL(request.url);
    try {
      if (url.pathname === '/assess' || url.pathname === '/') return await handleAssess(request, env);
      if (url.pathname === '/tts') return await handleTts(request, env);
      return json({ error: 'Not found. Use POST /assess or POST /tts' }, 404);
    } catch (e) {
      return json({ error: 'proxy error', detail: String((e && e.message) || e) }, 500);
    }
  }
};
