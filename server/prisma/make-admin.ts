import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const user = await prisma.user.findFirst();
  if (!user) {
    console.log('❌ Пользователей нет. Сначала зарегистрируйтесь на сайте.');
    return;
  }

  const updatedUser = await prisma.user.update({
    where: { id: user.id },
    data: { role: 'ADMIN' },
  });

  console.log(`✅ Пользователь ${updatedUser.email} теперь АДМИН!`);
}

main()
  .catch((e) => console.error(e))
  .finally(() => prisma.$disconnect());
