import fs from "node:fs";
import OpenAI, { toFile } from "openai";
import { Buffer } from "node:buffer";

const MISSING_OPENAI_INTEGRATION_ENV =
  "AI integration credentials are missing. Set AI_INTEGRATIONS_OPENAI_BASE_URL and AI_INTEGRATIONS_OPENAI_API_KEY.";

let openaiClient: OpenAI | null = null;

function getOpenAIClient(): OpenAI {
  const baseURL = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  const apiKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;

  if (!baseURL || !apiKey) {
    throw new Error(MISSING_OPENAI_INTEGRATION_ENV);
  }

  if (!openaiClient) {
    openaiClient = new OpenAI({ apiKey, baseURL });
  }

  return openaiClient;
}

export const openai = new Proxy({} as OpenAI, {
  get(_target, prop, receiver) {
    const client = getOpenAIClient() as any;
    const value = Reflect.get(client, prop, receiver);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

const PRIMARY_IMAGE_MODEL = "gpt-image-1";
const FALLBACK_IMAGE_MODEL = "dall-e-3";

// OpenAI rejects gpt-image-1 for unverified organisations with
// "The model 'gpt-image-1' does not exist" (code model_not_found).
function isModelUnavailableError(error: unknown): boolean {
  const err = error as { code?: string; message?: string; error?: { code?: string } } | null;
  const code = err?.code ?? err?.error?.code;
  if (code === "model_not_found") return true;
  return typeof err?.message === "string" && err.message.includes("does not exist");
}

export async function generateImageBuffer(
  prompt: string,
  size: "1024x1024" | "512x512" | "256x256" = "1024x1024"
): Promise<Buffer> {
  let response;
  try {
    response = await openai.images.generate({
      model: PRIMARY_IMAGE_MODEL,
      prompt,
      size,
    });
  } catch (error) {
    if (!isModelUnavailableError(error)) throw error;
    console.warn(
      `[openai-image] ${PRIMARY_IMAGE_MODEL} unavailable for this API key, falling back to ${FALLBACK_IMAGE_MODEL}`
    );
    // dall-e-3 only supports 1024x1024 and larger, and returns URLs unless b64_json is requested.
    response = await openai.images.generate({
      model: FALLBACK_IMAGE_MODEL,
      prompt,
      size: "1024x1024",
    });
  }

  const image = response.data?.[0];
  const base64 = image?.b64_json;
  if (base64) return Buffer.from(base64, "base64");

  if (image?.url) {
    const imageResponse = await fetch(image.url);
    if (!imageResponse.ok) {
      throw new Error(`Failed to download generated image: HTTP ${imageResponse.status}`);
    }
    return Buffer.from(await imageResponse.arrayBuffer());
  }

  throw new Error("Image generation returned no image data");
}

export async function editImages(
  imageFiles: string[],
  prompt: string,
  outputPath?: string
): Promise<Buffer> {
  const images = await Promise.all(
    imageFiles.map((file) =>
      toFile(fs.createReadStream(file), file, {
        type: "image/png",
      })
    )
  );

  const response = await openai.images.edit({
    model: "gpt-image-1",
    image: images,
    prompt,
  });

  const imageBase64 = response.data?.[0]?.b64_json ?? "";
  const imageBytes = Buffer.from(imageBase64, "base64");

  if (outputPath) {
    fs.writeFileSync(outputPath, imageBytes);
  }

  return imageBytes;
}
