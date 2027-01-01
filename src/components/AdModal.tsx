import { useId, useState } from 'react';
import { X, MapPin, Clock, Wallet, Phone, CheckCircle, AlertTriangle, Send } from 'lucide-react';
import { Ad, CATEGORY_LABELS, URGENCY_LABELS, URGENCY_COLORS } from '../types';
import { formatDistanceToNow, format } from 'date-fns';
import { ru } from 'date-fns/locale';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { useAuth } from '../context/AuthContext';
import { createReview } from '../utils/storage';
import { StarRatingInput } from './StarRating';

interface AdModalProps {
  onLogin?: () => void;
  ad: Ad;
  onClose: () => void;
}

export default function AdModal({ ad, onClose, onLogin }: AdModalProps) {
  const dialogRef = useDialogA11y(onClose);
  const titleId = useId();
  const { user } = useAuth();

  const [reviewRating, setReviewRating] = useState(0);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewStatus, setReviewStatus] = useState<'idle' | 'loading' | 'success' | 'error'>(
    'idle',
  );
  const [reviewError, setReviewError] = useState<string | null>(null);

  const timeAgo = formatDistanceToNow(new Date(ad.createdAt), { addSuffix: true, locale: ru });
  const fullDate = format(new Date(ad.createdAt), 'd MMMM yyyy, HH:mm', { locale: ru });

  const canReview =
    !!user && !!ad.authorId && ad.authorId !== user.id && reviewStatus !== 'success';

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ad.authorId || reviewRating < 1) return;
    setReviewStatus('loading');
    setReviewError(null);
    try {
      await createReview({
        rating: reviewRating,
        comment: reviewComment,
        targetId: ad.authorId,
        adId: ad.id,
      });
      setReviewStatus('success');
    } catch (err) {
      console.error(err);
      setReviewError(err instanceof Error ? err.message : 'Не удалось отправить отзыв');
      setReviewStatus('error');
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
        className="bg-white rounded-3xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 bg-white border-b border-gray-100 px-6 py-4 flex items-center justify-between rounded-t-3xl z-10">
          <div className="flex items-center gap-2">
            {ad.isFulfilled && (
              <span className="flex items-center gap-1 bg-green-100 text-green-700 text-xs font-medium px-2.5 py-1 rounded-full">
                <CheckCircle className="w-3 h-3" /> Успешно найдено!
              </span>
            )}
          </div>
          <button
            onClick={onClose}
            aria-label="Закрыть окно"
            className="p-2 rounded-xl hover:bg-gray-100 transition-colors"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>
        <div className="p-6 space-y-5">
          <h2
            id={titleId}
            className={`text-2xl font-bold text-gray-900 ${ad.isFulfilled ? 'line-through text-gray-400' : ''}`}
          >
            {ad.title}
          </h2>
          <div className="flex flex-wrap gap-2">
            <span className="bg-gray-100 text-gray-700 text-sm font-medium px-3 py-1.5 rounded-lg">
              {CATEGORY_LABELS[ad.category]}
            </span>
            <span
              className={`text-sm font-medium px-3 py-1.5 rounded-lg ${URGENCY_COLORS[ad.urgency]}`}
            >
              <AlertTriangle className="w-3.5 h-3.5 inline mr-1" />
              {URGENCY_LABELS[ad.urgency]}
            </span>
          </div>
          <div className="bg-gray-50 rounded-2xl p-4">
            <p className="text-gray-700 leading-relaxed whitespace-pre-wrap">{ad.description}</p>
          </div>
          <div className="space-y-3">
            <div className="flex items-center gap-3 p-3 bg-green-50 rounded-xl">
              <Wallet className="w-5 h-5 text-green-600" />
              <div>
                <p className="text-xs text-green-600 font-medium">Бюджет</p>
                <p className="text-green-800 font-semibold">{ad.budget}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 p-3 bg-blue-50 rounded-xl">
              <MapPin className="w-5 h-5 text-blue-600" />
              <div>
                <p className="text-xs text-blue-600 font-medium">Местоположение</p>
                <p className="text-blue-800 font-semibold">{ad.location}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 p-3 bg-purple-50 rounded-xl">
              <Phone className="w-5 h-5 text-purple-600" />
              <div>
                <p className="text-xs text-purple-600 font-medium">Контакт</p>
                <p className="text-purple-800 font-semibold">{ad.contact}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
              <Clock className="w-5 h-5 text-gray-500" />
              <div>
                <p className="text-xs text-gray-500 font-medium">Опубликовано</p>
                <p className="text-gray-700 font-semibold">{fullDate}</p>
                <p className="text-gray-600 text-sm">({timeAgo})</p>
              </div>
            </div>
          </div>
          {!ad.isFulfilled && (
            <div className="bg-gradient-to-r from-indigo-50 to-purple-50 rounded-2xl p-4 text-center border border-indigo-100">
              <p className="text-gray-600 text-sm mb-2">Знаете, где это можно найти?</p>
              <p className="text-indigo-800 font-semibold">Свяжитесь с автором объявления!</p>
              <p className="text-indigo-700 text-sm mt-1 mb-3">{ad.contact}</p>
              <div className="bg-red-50 text-red-800 text-xs p-3 rounded-lg flex items-start gap-2 text-left mx-auto max-w-sm">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <p>
                  Сервис не несёт ответственности за сделки. Проверяйте товар и контрагента перед
                  оплатой.
                </p>
              </div>
            </div>
          )}

          {!user && ad.authorId && onLogin && (
            <button className="font-medium text-indigo-700" onClick={onLogin}>
              Войти, чтобы оставить отзыв
            </button>
          )}
          {canReview && (
            <form
              onSubmit={handleSubmitReview}
              className="bg-yellow-50 border border-yellow-100 rounded-2xl p-4 space-y-3"
            >
              <p className="text-sm font-semibold text-gray-800">Оставить отзыв об авторе</p>
              <StarRatingInput value={reviewRating} onChange={setReviewRating} />
              <textarea
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                rows={3}
                placeholder="Комментарий (необязательно)"
                className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 outline-none resize-none"
              />
              {reviewError && (
                <p className="text-sm text-red-600" role="alert">
                  {reviewError}
                </p>
              )}
              <button
                type="submit"
                disabled={reviewRating < 1 || reviewStatus === 'loading'}
                className="flex items-center gap-2 bg-indigo-600 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-indigo-700 transition-all disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                {reviewStatus === 'loading' ? 'Отправка...' : 'Отправить отзыв'}
              </button>
            </form>
          )}
          {reviewStatus === 'success' && (
            <p className="text-sm text-green-700 bg-green-50 border border-green-100 rounded-xl p-3">
              Спасибо! Ваш отзыв отправлен.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
