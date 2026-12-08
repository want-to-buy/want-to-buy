import { useEffect, useState, useId } from 'react';
import { X, LogOut, Loader2 } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { useAuth } from '../context/AuthContext';
import { getUserAds } from '../utils/storage';
import { Ad } from '../types';
import AdCard from './AdCard';

interface ProfileModalProps {
  onClose: () => void;
  onViewAd: (ad: Ad) => void;
  onToggleFulfilled: (id: string) => void;
  onDelete: (id: string) => void;
}

export default function ProfileModal({
  onClose,
  onViewAd,
  onToggleFulfilled,
  onDelete,
}: ProfileModalProps) {
  const dialogRef = useDialogA11y(onClose);
  const titleId = useId();
  const { user, logout } = useAuth();

  const [ads, setAds] = useState<Ad[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (user) {
      getUserAds(user.id)
        .then((data: Ad[]) => setAds(data))
        .catch((err: Error) => console.error(err))
        .finally(() => setIsLoading(false));
    }
  }, [user]);

  if (!user) return null;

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
        className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-y-auto focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 bg-white border-b border-gray-100 px-6 py-4 flex items-center justify-between rounded-t-3xl z-10">
          <div>
            <h2 id={titleId} className="text-xl font-bold text-gray-900">
              Личный кабинет
            </h2>
            <p className="text-sm text-gray-500">
              {user.name} ({user.email})
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                logout();
                onClose();
              }}
              className="flex items-center gap-2 text-red-600 hover:bg-red-50 px-3 py-2 rounded-lg transition-colors text-sm font-medium"
            >
              <LogOut className="w-4 h-4" /> Выйти
            </button>
            <button
              onClick={onClose}
              aria-label="Закрыть"
              className="p-2 rounded-xl hover:bg-gray-100"
            >
              <X className="w-5 h-5 text-gray-500" />
            </button>
          </div>
        </div>

        <div className="p-6">
          <h3 className="text-lg font-semibold text-gray-800 mb-4">
            Мои объявления ({ads.length})
          </h3>

          {isLoading ? (
            <div className="flex justify-center py-10 text-gray-500">
              <Loader2 className="w-8 h-8 animate-spin" />
            </div>
          ) : ads.length === 0 ? (
            <div className="text-center py-10 bg-gray-50 rounded-2xl">
              <p className="text-gray-500">У вас пока нет объявлений.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {ads.map((ad) => (
                <AdCard
                  key={ad.id}
                  ad={ad}
                  onView={onViewAd}
                  onToggleFulfilled={onToggleFulfilled}
                  onDelete={(id) => {
                    onDelete(id);
                    setAds((prev) => prev.filter((a) => a.id !== id));
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
