import { getStoredToken } from '../auth/LoginPage';

/** اتصال صفحة القرارات: توكن المستخدم + خطأ عربي صريح بدل استجابة صامتة. */
export async function api<T>(
  path: string,
  body?: unknown,
  method: 'GET' | 'POST' | 'DELETE' = body ? 'POST' : 'GET'
): Promise<T> {
  const token = getStoredToken();
  const response = await fetch(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    credentials: 'include',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || `فشل الطلب (${response.status})`);
  return data as T;
}
