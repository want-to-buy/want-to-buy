import { Ad, Review, User, Notification } from '../types';

const API_URL = '/api/ads';

function getAuthHeaders(): HeadersInit {
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function parseErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const data = await response.json();
    if (data && typeof data.error === 'string') return data.error;
  } catch {
    // тело ответа не JSON или пустое — используем сообщение по умолчанию
  }
  return fallback;
}

export async function getAds(): Promise<Ad[]> {
  const response = await fetch(API_URL);
  if (!response.ok) throw new Error(await parseErrorMessage(response, 'Failed to fetch ads'));
  const data = await response.json();
  return data as Ad[];
}

export async function addAd(ad: Omit<Ad, 'id' | 'createdAt' | 'isFulfilled'>): Promise<Ad> {
  const response = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: JSON.stringify(ad),
  });
  if (!response.ok) throw new Error(await parseErrorMessage(response, 'Failed to create ad'));
  return response.json();
}

export async function toggleFulfilled(id: string): Promise<void> {
  const response = await fetch(`${API_URL}/${id}/toggle`, {
    method: 'PATCH',
    headers: { ...getAuthHeaders() },
  });
  if (!response.ok) throw new Error(await parseErrorMessage(response, 'Failed to toggle ad'));
}

export async function deleteAd(id: string): Promise<void> {
  const response = await fetch(`${API_URL}/${id}`, {
    method: 'DELETE',
    headers: { ...getAuthHeaders() },
  });
  if (!response.ok) throw new Error(await parseErrorMessage(response, 'Failed to delete ad'));
}

export async function getUserAds(userId: string): Promise<Ad[]> {
  const response = await fetch(`/api/users/${userId}/ads`);
  if (!response.ok) throw new Error(await parseErrorMessage(response, 'Failed to fetch user ads'));
  return response.json();
}

export async function createReview(data: {
  rating: number;
  comment: string;
  targetId: string;
  adId: string | null;
}): Promise<Review> {
  const response = await fetch('/api/reviews', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response, 'Failed to create review'));
  }
  return response.json();
}

export async function getUserReviews(userId: string): Promise<Review[]> {
  const response = await fetch(`/api/users/${userId}/reviews`);
  if (!response.ok) throw new Error(await parseErrorMessage(response, 'Failed to fetch reviews'));
  return response.json();
}

export async function getAllUsers(): Promise<User[]> {
  const response = await fetch('/api/users', { headers: { ...getAuthHeaders() } });
  if (!response.ok) throw new Error(await parseErrorMessage(response, 'Failed to fetch users'));
  return response.json();
}

export async function updateUserRole(
  id: string,
  role: 'USER' | 'ADMIN' | 'CUSTOMER' | 'SUPPLIER',
): Promise<User> {
  const response = await fetch(`/api/users/${id}/role`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: JSON.stringify({ role }),
  });
  if (!response.ok)
    throw new Error(await parseErrorMessage(response, 'Failed to update user role'));
  return response.json();
}
// === Уведомления ===
export async function sendBroadcast(title: string, message: string): Promise<void> {
  const response = await fetch('/api/notifications/broadcast', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: JSON.stringify({ title, message }),
  });
  if (!response.ok) throw new Error(await parseErrorMessage(response, 'Failed to broadcast'));
}

export async function getUserNotifications(userId: string): Promise<Notification[]> {
  const response = await fetch(`/api/notifications/${userId}`, {
    headers: { ...getAuthHeaders() },
  });
  if (!response.ok)
    throw new Error(await parseErrorMessage(response, 'Failed to fetch notifications'));
  return response.json();
}

export async function markNotificationRead(id: string): Promise<void> {
  const response = await fetch(`/api/notifications/${id}/read`, {
    method: 'PATCH',
    headers: { ...getAuthHeaders() },
  });
  if (!response.ok)
    throw new Error(await parseErrorMessage(response, 'Failed to mark notification as read'));
}
