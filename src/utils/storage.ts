import { Ad } from '../types';

const STORAGE_KEY = 'want-to-buy-ads';

const SAMPLE_ADS: Ad[] = [
  {
    id: 'sample-1',
    title: 'Ищу MacBook Pro M2',
    description:
      'Нужен MacBook Pro на чипе M2 или M3, минимум 16 ГБ RAM. Рассмотрю б/у в хорошем состоянии. Нужен для работы с видеомонтажом и программированием.',
    category: 'electronics',
    budget: '80 000 — 120 000 руб.',
    contact: 'Telegram: @alex_dev',
    location: 'Москва',
    urgency: 'medium',
    createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    isFulfilled: false,
  },
  {
    id: 'sample-2',
    title: 'Велосипед горный',
    description:
      'Ищу горный велосипед с алюминиевой рамой, 27.5 или 29 колёса. Желательно дисковые тормоза. Рост 175-180 см. Можно б/у.',
    category: 'sports',
    budget: '25 000 — 45 000 руб.',
    contact: 'Тел: +7 (999) 123-45-67',
    location: 'Санкт-Петербург',
    urgency: 'low',
    createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    isFulfilled: false,
  },
  {
    id: 'sample-3',
    title: 'Котята шотландской породы',
    description:
      'Мечтаю о шотландском вислоухом котёнке. Окрас не важен, главное здоровый и ласковый. С документами и прививками.',
    category: 'pets',
    budget: '15 000 — 30 000 руб.',
    contact: 'Email: maria.cats@mail.ru',
    location: 'Казань',
    urgency: 'high',
    createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    isFulfilled: false,
  },
  {
    id: 'sample-4',
    title: '1-комнатная квартира в аренду',
    description:
      'Ищу квартиру рядом с метро. Обязательно с ремонтом и мебелью. Бюджет до 40 000 руб/мес. Желательно рядом с парком.',
    category: 'realty',
    budget: 'до 40 000 руб/мес',
    contact: 'WhatsApp: +7 (912) 555-33-22',
    location: 'Екатеринбург',
    urgency: 'high',
    createdAt: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
    isFulfilled: false,
  },
  {
    id: 'sample-5',
    title: 'Репетитор по математике ЕГЭ',
    description:
      'Нужен репетитор для подготовки к ЕГЭ по математике (профиль). Ученик 11 класс. Занятия 2-3 раза в неделю, онлайн или очно.',
    category: 'services',
    budget: '2 000 — 3 500 руб/час',
    contact: 'Telegram: @parent_help',
    location: 'Новосибирск',
    urgency: 'medium',
    createdAt: new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString(),
    isFulfilled: false,
  },
  {
    id: 'sample-6',
    title: 'Коллекция книг Стивена Кинга',
    description:
      'Собираю полную коллекцию книг Стивена Кинга в твёрдом переплёте. Интересуют как новые, так и б/у в хорошем состоянии.',
    category: 'books',
    budget: 'Договорная',
    contact: 'Email: bookcollector@yandex.ru',
    location: 'Нижний Новгород',
    urgency: 'low',
    createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
    isFulfilled: false,
  },
];

function isAd(value: unknown): value is Ad {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.title === 'string' &&
    typeof v.description === 'string' &&
    typeof v.category === 'string' &&
    typeof v.budget === 'string' &&
    typeof v.contact === 'string' &&
    typeof v.location === 'string' &&
    typeof v.urgency === 'string' &&
    typeof v.createdAt === 'string' &&
    typeof v.isFulfilled === 'boolean'
  );
}

export function getAds(): Ad[] {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (!stored) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(SAMPLE_ADS));
    return SAMPLE_ADS;
  }
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return SAMPLE_ADS;
    return parsed.filter(isAd);
  } catch {
    return SAMPLE_ADS;
  }
}

export function saveAds(ads: Ad[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(ads));
}

export function addAd(ad: Omit<Ad, 'id' | 'createdAt' | 'isFulfilled'>): Ad {
  const newAd: Ad = {
    ...ad,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    isFulfilled: false,
  };
  const ads = getAds();
  ads.unshift(newAd);
  saveAds(ads);
  return newAd;
}

export function toggleFulfilled(id: string): void {
  const ads = getAds();
  const ad = ads.find((a) => a.id === id);
  if (ad) {
    ad.isFulfilled = !ad.isFulfilled;
    saveAds(ads);
  }
}

export function deleteAd(id: string): void {
  const ads = getAds().filter((a) => a.id !== id);
  saveAds(ads);
}
