// Server-proxied Google Gemini Vision integration for receipt & payment analysis
// Calls /api/scan-receipt with the signed-in user's Firebase ID token so the Gemini API key stays strictly server-side.

import { auth, isFirebaseConfigured } from './firebase';
import { isNativeAndroid, LIVE_API_ORIGIN } from './nativeBridge';

const MAX_UPLOAD_BYTES = 1.5 * 1024 * 1024;
const MAX_IMAGE_DIM = 1600;

/**
 * Downscale large phone photos on canvas so base64 payloads stay safely under Vercel's 4.5 MB limit.
 */
async function prepareImagePayload(file) {
  if (
    typeof document !== 'undefined' &&
    typeof createImageBitmap === 'function' &&
    file?.size > MAX_UPLOAD_BYTES
  ) {
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0, width, height);
      bitmap.close?.();
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      const base64Data = dataUrl.split(',')[1] || '';
      if (base64Data) {
        return { base64Data, mimeType: 'image/jpeg' };
      }
    } catch {
      // Fall through to direct FileReader
    }
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64Data = result.split(',')[1] || '';
      resolve({ base64Data, mimeType: file.type || 'image/jpeg' });
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/**
 * Scan receipt using server-side Gemini Vision proxy.
 * Returns null if unauthenticated, unconfigured, or on error, allowing fallback to local OCR.
 */
export async function scanReceiptWithGemini(file) {
  if (!isFirebaseConfigured || !auth?.currentUser) {
    return null; // Fallback to local OCR engine in demo / offline mode
  }

  try {
    const idToken = await auth.currentUser.getIdToken();
    if (!idToken) return null;

    const { base64Data, mimeType } = await prepareImagePayload(file);
    if (!base64Data) return null;

    const endpoint = isNativeAndroid()
      ? `${LIVE_API_ORIGIN}/api/scan-receipt`
      : '/api/scan-receipt';

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ base64Data, mimeType }),
    });

    if (!response.ok) {
      return null;
    }

    const parsed = await response.json();
    if (!parsed?.success) return null;

    return {
      success: true,
      isReceipt: Boolean(parsed.isReceipt),
      amount: parsed.amount != null ? Number(parsed.amount) : '',
      title: parsed.title || 'Payment',
      category: parsed.category || 'other',
      paymentMethod: parsed.paymentMethod || 'upi',
      reference: parsed.reference || '',
      rawText: parsed.rawText || '',
      isAiVision: true,
    };
  } catch (err) {
    console.warn('[MoneyMap Gemini Vision] Falling back to local OCR:', err);
    return null;
  }
}
