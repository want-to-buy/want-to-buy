import { useEffect, useState, useId } from 'react';
import { X, Loader2, Trash2, ShieldAlert } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { getAds, deleteAd } from '../utils/storage';
import { Ad } from '../types';

interface AdminModalProps {
  onClose: () => void;
  onDeleteAd: (id: string) => void;
}

export default function AdminModal({ onClose, onDeleteAd }: AdminModalProps) {
  const dialogRef = useDialogA11y(onClose);
  const titleId = useId();
  const [ads, setAds] = useState<Ad[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    getAds()
      .then((data) => setAds(data))
      .catch((err: Error) => console.error(err))
      .finally(() => setIsLoading(false));
  }, []);

  const handleDelete = async (id: string) => {
    if (!window.confirm('Удалить это объявление навсегда?')) return;
    try {
      await deleteAd(id);
      setAds((prev) => prev.filter((a) => a.id !== id));
      onDeleteAd(id); // Обновляем главный стейт, если эта модалка открыта поверх App
    } catch (err) {
      console.error(err);
      alert('Ошибка при удалении');
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="bg-white rounded-3xl shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 bg-white border-b border-gray-100 px-6 py-4 flex items-center justify-between rounded-t-3xl z-10">
          <h2 id={titleId} className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <ShieldAlert className="w-6 h-6 text-red-600" /> Админ-панель
          </h2>
          <button
            onClick={onClose}
            aria-label="Закрыть"
            className="p-2 rounded-xl hover:bg-gray-100"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        <div className="p-6">
          <p className="text-sm text-gray-500 mb-4">Всего объявлений на сайте: {ads.length}</p>

          {isLoading ? (
            <div className="flex justify-center py-10 text-gray-500">
              <Loader2 className="w-8 h-8 animate-spin" />
            </div>
          ) : (
            <div className="space-y-2">
              {ads.map((ad) => (
                <div
                  key={ad.id}
                  className="flex items-center justify-between p-3 bg-gray-50 rounded-xl border border-gray-100"
                >
                  <div className="flex-1 min-w-0 pr-4">
                    <p className="font-semibold text-gray-800 truncate">{ad.title}</p>
                    <p className="text-xs text-gray-500 truncate">
                      {ad.category} • {ad.location} • Автор ID: {ad.authorId || 'Нет'}
                    </p>
                  </div>
                  <button
                    onClick={() => handleDelete(ad.id)}
                    className="p-2 text-red-500 hover:bg-red-50 rounded-lg transition-colors shrink-0"
                    title="Удалить"
                  >
                    <Trash2 className="w-5 h-5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
