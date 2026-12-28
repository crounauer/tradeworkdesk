const GSM_EXTENSION = new Set(["^", "{", "}", "\\", "[", "~", "]", "|", "€"]);

export function isUkMobileNumber(number: string): boolean {
  const normalized = String(number || "").replace(/[\s()-]/g, "");
  return /^07\d{9}$/.test(normalized) || /^\+447\d{9}$/.test(normalized);
}

function isGsmCharacter(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return code === 0x0a || code === 0x0c || code === 0x0d ||
    code >= 0x20 && code <= 0x7e ||
    character === "£" || character === "¥" || character === "è" ||
    character === "é" || character === "ù" || character === "ì" ||
    character === "ò" || character === "Ç" || character === "Ø" ||
    character === "ø" || character === "Å" || character === "å" ||
    character === "Δ" || character === "_" || character === "Φ" ||
    character === "Γ" || character === "Λ" || character === "Ω" ||
    character === "Π" || character === "Ψ" || character === "Σ" ||
    character === "Θ" || character === "Ξ" || character === "É" ||
    character === "æ" || character === "Æ" || character === "ß" ||
    character === "ä" || character === "ö" || character === "ñ" ||
    character === "ü" || character === "§" || character === "¿" ||
    character === "¡" || character === "Ä" || character === "Ö" ||
    character === "Ñ" || character === "Ü" || GSM_EXTENSION.has(character);
}

export function countSmsSegments(content: string): number {
  const text = String(content || "");
  if (!text) return 1;

  const gsm = [...text].every(isGsmCharacter);
  const units = gsm
    ? [...text].reduce((total, character) => total + (GSM_EXTENSION.has(character) ? 2 : 1), 0)
    : [...text].length;

  if (gsm && units <= 160) return 1;
  if (!gsm && units <= 70) return 1;

  const perSegment = gsm ? 153 : 67;
  return Math.ceil(units / perSegment);
}
