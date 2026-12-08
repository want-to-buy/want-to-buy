import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const SAMPLE_ADS = [
  {
    title: 'Ищу MacBook Pro M2',
    description: 'Нужен MacBook Pro на чипе M2 или M3, минимум 16 ГБ RAM.',
    category: 'electronics',
    budget: '80 000 — 120 000 руб.',
    contact: 'Telegram: @alex_dev',
    location: 'Москва',
    urgency: 'medium',
  },
  {
    title: 'Велосипед горный',
    description: 'Ищу горный велосипед с алюминиевой рамой, 27.5 или 29 колёса.',
    category: 'sports',
    budget: '25 000 — 45 000 руб.',
    contact: 'Тел: +7 (999) 123-45-67',
    location: 'Санкт-Петербург',
    urgency: 'low',
  },
  {
    title: 'Котята шотландской породы',
    description: 'Мечтаю о шотландском вислоухом котёнке.',
    category: 'pets',
    budget: '15 000 — 30 000 руб.',
    contact: 'Email: maria.cats@mail.ru',
    location: 'Казань',
    urgency: 'high',
  },
  {
    title: '1-комнатная квартира в аренду',
    description: 'Ищу квартиру рядом с метро.',
    category: 'realty',
    budget: 'до 40 000 руб/мес',
    contact: 'WhatsApp: +7 (912) 555-33-22',
    location: 'Екатеринбург',
    urgency: 'high',
  },
  {
    title: 'Репетитор по математике ЕГЭ',
    description: 'Нужен репетитор для подготовки к ЕГЭ.',
    category: 'services',
    budget: '2 000 — 3 500 руб/час',
    contact: 'Telegram: @parent_help',
    location: 'Новосибирск',
    urgency: 'medium',
  },
  {
    title: 'Коллекция книг Стивена Кинга',
    description: 'Собираю полную коллекцию книг Стивена Кинга.',
    category: 'books',
    budget: 'Договорная',
    contact: 'Email: bookcollector@yandex.ru',
    location: 'Нижний Новгород',
    urgency: 'low',
  },
];

async function main() {
  console.log('Заполняем базу данных...');
  await prisma.review.deleteMany({});
  await prisma.ad.deleteMany({});
  await prisma.user.deleteMany({});

  for (const ad of SAMPLE_ADS) {
    await prisma.ad.create({ data: ad });
  }

  console.log('✅ База данных успешно заполнена!');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
