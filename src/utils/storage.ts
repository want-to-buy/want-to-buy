import { Ad } from '../types';

const API_URL = '/api/ads';

export async function getAds(): Promise<Ad[]> {
  const response = await fetch(API_URL);
  if (!response.ok) throw new Error('Failed to fetch ads');
  const data = await response.json();

  return data.map((ad: Ad) => ({
    ...ad,
    createdAt: ad.createdAt,
  })) as Ad[];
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
