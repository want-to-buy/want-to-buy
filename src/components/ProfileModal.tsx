import { useEffect, useState, useId } from 'react';
import { X, LogOut, Loader2, Star, ShoppingBag, Package } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { useAuth } from '../context/AuthContext';
import { getUserAds, getUserReviews } from '../utils/storage';
import { Ad, Review } from '../types';
import AdCard from './AdCard';
import { StarRating } from './StarRating';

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
  const { user, logout, logoutAll } = useAuth();
  const [leaving, setLeaving] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  async function leave(all: boolean) {
    if (leaving || (all && !window.confirm('Выйти из аккаунта на всех устройствах, включая это?')))
      return;
    setLeaving(true);
    setLogoutError('');
    try {
      await (all ? logoutAll() : logout());
      onClose();
    } catch (error) {
      setLogoutError(
        'Выход не подтверждён. ' + (error instanceof Error ? error.message : 'Попробуйте ещё раз.'),
      );
    } finally {
      setLeaving(false);
    }
  }

  const [ads, setAds] = useState<Ad[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      Promise.all([getUserAds(user.id), getUserReviews(user.id)])
        .then(([adsData, reviewsData]) => {
          setAds(adsData);
          setReviews(reviewsData);
          setLoadError(null);
        })
        .catch((err: Error) => {
          console.error(err);
          setLoadError('Не удалось загрузить данные профиля. Попробуйте переоткрыть окно.');
        })
        .finally(() => setIsLoading(false));
    }
  }, [user]);

  if (!user) return null;

  const isSupplier = user.role === 'SUPPLIER';
  const avgRating =
    reviews.length > 0 ? reviews.reduce((acc, r) => acc + r.rating, 0) / reviews.length : 0;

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
            <h2 id={titleId} className="text-xl font-bold text-gray-900 flex items-center gap-2">
              {isSupplier ? (
                <>
                  <Package className="w-5 h-5 text-blue-600" /> Мои товары и услуги
                </>
              ) : (
                <>
                  <ShoppingBag className="w-5 h-5 text-green-600" /> Мои заказы
                </>
              )}
            </h2>
            <div className="flex items-center gap-2 mt-1">
              <p className="text-sm text-gray-500">
                {user.name} ({user.email})
              </p>
              <span
                className={`text-xs font-medium px-2 py-0.5 rounded-md ${
                  isSupplier ? 'bg-blue-100 text-blue-700' : 'bg-green-100 text-green-700'
                }`}
              >
                {isSupplier ? 'Поставщик' : 'Заказчик'}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              disabled={leaving}
              onClick={() => void leave(false)}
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

        <div className="p-6 space-y-8">
          <button
            disabled={leaving}
            onClick={() => void leave(true)}
            className="text-sm text-red-700 underline"
          >
            Выйти на всех устройствах
          </button>
          {logoutError && (
            <p role="alert" className="text-red-700">
              {logoutError}
            </p>
          )}
          {loadError && (
            <div
              role="alert"
              className="bg-red-50 text-red-700 text-sm p-3 rounded-xl border border-red-100"
            >
              {loadError}
            </div>
          )}
          {/* Блок репутации */}
          <div className="bg-gradient-to-r from-yellow-50 to-orange-50 border border-yellow-100 rounded-2xl p-5 flex items-center justify-between">
            <div>
              <h3 className="text-lg font-semibold text-gray-800 flex items-center gap-2">
                <Star className="w-5 h-5 text-yellow-500 fill-yellow-500" />
                Ваша репутация
              </h3>
              <p className="text-sm text-gray-600 mt-1">Всего получено отзывов: {reviews.length}</p>
            </div>
            <div className="text-right">
              <p className="text-3xl font-bold text-yellow-600">{avgRating.toFixed(1)}</p>
              <StarRating rating={avgRating} size="md" />
            </div>
          </div>

          {/* Список отзывов */}
          {reviews.length > 0 && (
            <div>
              <h3 className="text-lg font-semibold text-gray-800 mb-3">Последние отзывы</h3>
              <div className="space-y-3 max-h-60 overflow-y-auto pr-2">
                {reviews.map((review) => (
                  <div key={review.id} className="bg-gray-50 rounded-xl p-3">
                    <div className="flex items-center gap-2 mb-1">
                      <StarRating rating={review.rating} size="sm" />
                      <span className="text-sm font-semibold text-gray-800">
                        {review.author?.name || 'Пользователь'}
                      </span>
                    </div>
                    {review.comment && <p className="text-sm text-gray-700">{review.comment}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Мои объявления */}
          <div>
            <h3 className="text-lg font-semibold text-gray-800 mb-4">
              {isSupplier ? 'Мои активные предложения' : 'Мои активные заказы'} ({ads.length})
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
    </div>
  );
}
