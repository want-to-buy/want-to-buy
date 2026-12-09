export interface Ad {
  id: string;
  title: string;
  description: string;
  category: Category;
  budget: string;
  contact: string;
  location: string;
  urgency: Urgency;
  createdAt: string;
  isFulfilled: boolean;
  authorId?: string | null;
  authorRating?: number;
  authorReviewCount?: number;
}

export type Category =
  | 'electronics'
  | 'transport'
  | 'realty'
  | 'clothing'
  | 'books'
  | 'sports'
  | 'pets'
  | 'services'
  | 'other';

export type Urgency = 'low' | 'medium' | 'high';

export interface Review {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  authorId: string;
  targetId: string;
  adId: string | null;
  author?: { id: string; name: string };
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: string;
  createdAt: string;
}

export const CATEGORY_LABELS: Record<Category, string> = {
  electronics: '🔌 Электроника',
  transport: '🚗 Транспорт',
  realty: '🏠 Недвижимость',
  clothing: '👕 Одежда',
  books: '📚 Книги',
  sports: '⚽ Спорт',
  pets: '🐾 Животные',
  services: '🔧 Услуги',
  other: '📦 Другое',
};

export const URGENCY_LABELS: Record<Urgency, string> = {
  low: 'Не срочно',
  medium: 'Средне',
  high: 'Очень нужно!',
};

export const URGENCY_COLORS: Record<Urgency, string> = {
  low: 'bg-blue-100 text-blue-800',
  medium: 'bg-yellow-100 text-yellow-800',
  high: 'bg-red-100 text-red-800',
};
export interface Notification {
  id: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
  userId: string;
}
