// Small shared helpers.

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// UTF-8 safe base64 (btoa only accepts binary strings).
export function base64Utf8(text) {
  const bytes = new TextEncoder().encode(String(text));
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
