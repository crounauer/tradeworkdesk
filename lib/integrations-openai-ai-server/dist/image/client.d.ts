import OpenAI from "openai";
import { Buffer } from "node:buffer";
export declare const openai: OpenAI;
export declare const IMAGE_MODEL = "gpt-image-2";
export declare function generateImageBuffer(prompt: string, size?: "1024x1024" | "512x512" | "256x256"): Promise<Buffer>;
export declare function editImages(imageFiles: string[], prompt: string, outputPath?: string): Promise<Buffer>;
//# sourceMappingURL=client.d.ts.map