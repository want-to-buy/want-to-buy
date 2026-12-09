import { Ad, Review, User, Notification } from '../types';

const API_URL = '/api/ads';

export async function getAds(): Promise<Ad[]> {
  const response = await fetch(API_URL);
  if (!response.ok) throw new Error('Failed to fetch ads');
  const data = await response.json();
  return data as Ad[];
}

export async function addAd(
  ad: Omit<Ad, 'id' | 'createdAt' | 'isFulfilled'>,
  authorId?: string,
): Promise<Ad> {
  const response = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...ad, authorId }),
  });
  if (!response.ok) throw new Error('Failed to create ad');
  return response.json();
}

export async function toggleFulfilled(id: string): Promise<void> {
  await fetch(`${API_URL}/${id}/toggle`, { method: 'PATCH' });
}

export async function deleteAd(id: string): Promise<void> {
  await fetch(`${API_URL}/${id}`, { method: 'DELETE' });
}

export async function getUserAds(userId: string): Promise<Ad[]> {
  const response = await fetch(`/api/users/${userId}/ads`);
  if (!response.ok) throw new Error('Failed to fetch user ads');
  return response.json();
}

export async function createReview(data: {
  rating: number;
  comment: string;
  targetId: string;
  adId: string;
  authorId: string;
}): Promise<Review> {
  const response = await fetch('/api/reviews', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.error || 'Failed to create review');
  }
  return response.json();
}

export async function getUserReviews(userId: string): Promise<Review[]> {
  const response = await fetch(`/api/users/${userId}/reviews`);
  if (!response.ok) throw new Error('Failed to fetch reviews');
  return response.json();
}

export async function getAllUsers(): Promise<User[]> {
  const response = await fetch('/api/users');
  if (!response.ok) throw new Error('Failed to fetch users');
  return response.json();
}

export async function updateUserRole(
  id: string,
  role: 'USER' | 'ADMIN' | 'CUSTOMER' | 'SUPPLIER',
): Promise<User> {
  const response = await fetch(`/api/users/${id}/role`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  });
  if (!response.ok) throw new Error('Failed to update user role');
  return response.json();
}
// === Уведомления ===
export async function sendBroadcast(title: string, message: string): Promise<void> {
  const response = await fetch('/api/notifications/broadcast', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, message }),
  });
  if (!response.ok) throw new Error('Failed to broadcast');
}

export async function getUserNotifications(userId: string): Promise<Notification[]> {
  const response = await fetch(`/api/notifications/${userId}`);
  if (!response.ok) throw new Error('Failed to fetch notifications');
  return response.json();
}

export async function markNotificationRead(id: string): Promise<void> {
  await fetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
}
