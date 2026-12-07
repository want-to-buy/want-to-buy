import { Package } from 'lucide-react';

export default function EmptyState() {
  return (
    <div role="status" className="flex flex-col items-center justify-center py-16 px-4">
      <div className="bg-gray-100 p-6 rounded-full mb-4">
        <Package className="w-12 h-12 text-gray-400" aria-hidden="true" />
      </div>
      <h3 className="text-xl font-semibold text-gray-700 mb-2">Объявлений не найдено</h3>
      <p className="text-gray-500 text-center max-w-md">
        Попробуйте изменить параметры поиска или категорию. Или станьте первым, кто разместит
        объявление!
      </p>
    </div>
  );
}
