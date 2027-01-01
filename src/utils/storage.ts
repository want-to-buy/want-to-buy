import type { Ad, Review, User, Notification } from '../types';
import { api } from './http';

export const getAds = () => api<Ad[]>('/api/ads');
export const addAd = (ad: Omit<Ad, 'id' | 'createdAt' | 'isFulfilled'>) =>
  api<Ad>('/api/ads', 'POST', ad);
export const toggleFulfilled = async (id: string) => {
  await api('/api/ads/' + id + '/toggle', 'PATCH');
};
export const deleteAd = (id: string) => api<void>('/api/ads/' + id, 'DELETE');
export const getUserAds = (userId: string) => api<Ad[]>('/api/users/' + userId + '/ads');
export const createReview = (data: {
  rating: number;
  comment: string;
  targetId: string;
  adId: string | null;
}) => api<Review>('/api/reviews', 'POST', data);
export const getUserReviews = (userId: string) =>
  api<Review[]>('/api/users/' + userId + '/reviews');
export const getAllUsers = () => api<User[]>('/api/users');
export const updateUserRole = (id: string, role: 'USER' | 'ADMIN' | 'CUSTOMER' | 'SUPPLIER') =>
  api<User>('/api/users/' + id + '/role', 'PATCH', { role });
export const sendBroadcast = async (title: string, message: string) => {
  await api('/api/notifications/broadcast', 'POST', { title, message });
};
export const getUserNotifications = (userId: string) =>
  api<Notification[]>('/api/notifications/' + userId);
export const markNotificationRead = async (id: string) => {
  await api('/api/notifications/' + id + '/read', 'PATCH');
};
