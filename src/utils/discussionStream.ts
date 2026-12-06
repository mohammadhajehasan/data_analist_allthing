/**
 * فتح بث المناقشات (SSE) دون وضع توكن الجلسة في الرابط.
 *
 * EventSource لا يقبل ترويسات، وكان التوكن يُمرَّر كـ`?token=` فيظهر في
 * سجلات الوصول وتاريخ المتصفح وReferer. الحل: تذكرة قصيرة العمر (30 ثانية،
 * استخدام واحد) تُطلب بـPOST مع ترويسة Authorization ثم تُستخدم في الرابط.
 */
import { getStoredToken } from '../features/auth/LoginPage';

export async function openDiscussionStream(): Promise<EventSource | null> {
  const token = getStoredToken();
  if (!token) return null;
  try {
    const res = await fetch('/api/discussions/stream-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as { ticket?: string } | null;
    if (!data?.ticket) return null;
    return new EventSource(`/api/discussions/stream?ticket=${encodeURIComponent(data.ticket)}`);
  } catch {
    return null;
  }
}
