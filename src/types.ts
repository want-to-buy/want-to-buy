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
  authorId?: string | null;
  authorRating?: number;
  authorReviewCount?: number;
  isFulfilled: boolean;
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
  low: 'bg-blue-100 text-blue-900',
  medium: 'bg-yellow-100 text-yellow-900',
  high: 'bg-red-100 text-red-900',
};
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
