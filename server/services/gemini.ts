import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export function createGeminiClient(apiKeyOverride?: string): GoogleGenAI {
  const apiKey = apiKeyOverride || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Configure it in Settings > Secrets or AI Providers.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface GeminiTextOptions {
  model: string;
  systemInstruction?: string;
  useHighThinking?: boolean;
  useLowThinking?: boolean;
  useGoogleSearch?: boolean;
  useUrlContext?: boolean;
  responseSchema?: Record<string, unknown>;
  parts?: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
  apiKeyOverride?: string;
}

export interface GeminiResult {
  text: string;
  groundingChunks: Array<{ title: string; uri: string }>;
}

export async function generateWithGemini(prompt: string, options: GeminiTextOptions): Promise<GeminiResult> {
  const ai = createGeminiClient(options.apiKeyOverride);

  const config: Record<string, unknown> = {};
  if (options.systemInstruction) {
    config.systemInstruction = options.systemInstruction;
  }

  if (options.model === 'gemini-4-carbon' || options.useHighThinking) {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.HIGH };
  } else if (options.useLowThinking && options.model !== 'gemini-3.1-flash-lite') {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
  }

  const tools: Array<Record<string, unknown>> = [];
  if (options.useGoogleSearch) tools.push({ googleSearch: {} });
  if (options.useUrlContext) tools.push({ urlContext: {} });
  if (tools.length > 0) config.tools = tools;

  if (options.responseSchema && !options.useGoogleSearch && !options.useUrlContext) {
    config.responseMimeType = 'application/json';
    config.responseSchema = options.responseSchema;
  }

  const contents = options.parts && options.parts.length > 0
    ? { parts: [...options.parts, { text: prompt }] }
    : prompt;

  const response = await ai.models.generateContent({
    model: options.model,
    contents,
    config,
  });

  const chunksRaw = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const groundingChunks: Array<{ title: string; uri: string }> = [];
  for (const ch of chunksRaw) {
    if (ch.web?.uri) {
      groundingChunks.push({
        title: ch.web.title || ch.web.uri,
        uri: ch.web.uri,
      });
    }
  }

  return {
    text: (response.text ?? '').trim(),
    groundingChunks,
  };
}

export async function transcribeAudioWithGemini(
  audioBase64: string,
  mimeType: string,
  apiKeyOverride?: string
): Promise<string> {
  const ai = createGeminiClient(apiKeyOverride);
  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: audioBase64,
          },
        },
        {
          text: 'Transcribe the spoken audio accurately in its original language (English, Hindi, or Hinglish). Include speaker cues if noticeable, without inventing words.',
        },
      ],
    },
  });
  return (response.text ?? '').trim();
}

export async function embedContentWithGemini(
  items: Array<string | { inlineData: { data: string; mimeType: string } }>,
  apiKeyOverride?: string
): Promise<number[][]> {
  const ai = createGeminiClient(apiKeyOverride);
  const result = await ai.models.embedContent({
    model: 'gemini-embedding-2',
    contents: items,
  });
  return (result.embeddings ?? []).map((e) => e.values ?? []);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export async function generateThumbnailImageWithGemini(
  prompt: string,
  aspectRatio: '16:9' | '9:16' | '1:1' | '4:3' = '16:9',
  apiKeyOverride?: string
): Promise<{ base64: string; mimeType: string; notes: string }> {
  const ai = createGeminiClient(apiKeyOverride);
  const response = await ai.models.generateContent({
    model: 'gemini-3.1-flash-lite-image',
    contents: {
      parts: [{ text: prompt }],
    },
    config: {
      imageConfig: {
        aspectRatio,
      },
    },
  });

  let base64 = '';
  let mimeType = 'image/png';
  let notes = '';

  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    if (part.inlineData?.data) {
      base64 = part.inlineData.data;
      mimeType = part.inlineData.mimeType ?? 'image/png';
    } else if (part.text) {
      notes += part.text;
    }
  }

  if (!base64) {
    throw new Error('Image model returned no image bytes.');
  }

  return { base64, mimeType, notes };
}

export interface DeepResearchSnapshot {
  interactionId: string;
  status: string;
  steps: Array<{ type: string; summary?: string; text?: string }>;
  fullOutput: string;
  error?: string;
}

function extractInteractionFullText(interaction: any): string {
  let text = '';
  for (const step of interaction?.steps ?? []) {
    if (step.type === 'model_output') {
      for (const contentItem of step.content ?? []) {
        if (contentItem.type === 'text' && contentItem.text) {
          text += contentItem.text;
        }
      }
    }
  }
  return text || interaction?.output_text || '';
}

function summarizeSteps(interaction: any): Array<{ type: string; summary?: string; text?: string }> {
  const out: Array<{ type: string; summary?: string; text?: string }> = [];
  for (const step of interaction?.steps ?? []) {
    if (step.type === 'thought') {
      const sumText = Array.isArray(step.summary)
        ? step.summary.map((s: any) => s.text || '').join(' ')
        : typeof step.summary === 'string'
        ? step.summary
        : '';
      out.push({ type: 'thought', summary: sumText });
    } else if (step.type === 'google_search_call' || step.type === 'url_context_call') {
      out.push({ type: step.type, summary: JSON.stringify(step.arguments || step.query || '') });
    } else if (step.type === 'model_output') {
      const t = step.content?.find((c: any) => c.type === 'text')?.text || '';
      out.push({ type: 'model_output', text: t.slice(0, 300) });
    }
  }
  return out;
}

export async function startDeepResearchInteraction(
  query: string,
  apiKeyOverride?: string
): Promise<DeepResearchSnapshot> {
  const ai = createGeminiClient(apiKeyOverride);
  const interaction = await ai.interactions.create({
    agent: 'deep-research-preview-04-2026',
    input: query,
    agent_config: {
      type: 'deep-research',
      thinking_summaries: 'auto',
    },
    background: true,
  });

  return {
    interactionId: interaction.id,
    status: interaction.status || 'in_progress',
    steps: summarizeSteps(interaction),
    fullOutput: extractInteractionFullText(interaction),
  };
}

export async function pollDeepResearchInteraction(
  interactionId: string,
  apiKeyOverride?: string
): Promise<DeepResearchSnapshot> {
  const ai = createGeminiClient(apiKeyOverride);
  const result = await ai.interactions.get(interactionId);
  return {
    interactionId: result.id,
    status: result.status || 'in_progress',
    steps: summarizeSteps(result),
    fullOutput: extractInteractionFullText(result),
    error: (result as any).error ? String((result as any).error) : undefined,
  };
}

export { Type, ThinkingLevel };
