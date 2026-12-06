// Server-proxied Google Gemini Vision integration for receipt & payment analysis
// Calls /api/scan-receipt with the signed-in user's Firebase ID token so the Gemini API key stays strictly server-side.

import { auth, isFirebaseConfigured } from './firebase';
import { isNativeAndroid, LIVE_API_ORIGIN } from './nativeBridge';

/**
 * Convert a File or Blob into base64 string
 */
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.split(',')[1] || '';
      resolve(base64);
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

    const base64Data = await fileToBase64(file);
    if (!base64Data) return null;

    const mimeType = file.type || 'image/jpeg';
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
