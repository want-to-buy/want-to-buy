import { MapPin, Clock, Wallet, CheckCircle, Trash2, Eye } from 'lucide-react';
import { Ad, CATEGORY_LABELS, URGENCY_LABELS, URGENCY_COLORS } from '../types';
import { formatDistanceToNow } from 'date-fns';
import { ru } from 'date-fns/locale';

interface AdCardProps {
  ad: Ad;
  onView: (ad: Ad) => void;
  onToggleFulfilled: (id: string) => void;
  onDelete: (id: string) => void;
}

export default function AdCard({ ad, onView, onToggleFulfilled, onDelete }: AdCardProps) {
  const timeAgo = formatDistanceToNow(new Date(ad.createdAt), { addSuffix: true, locale: ru });

  return (
    <article
      data-ad-id={ad.id}
      className={`group bg-white rounded-2xl shadow-sm hover:shadow-xl transition-all duration-300 border border-gray-100 hover:border-indigo-200 overflow-hidden ${ad.isFulfilled ? 'opacity-70' : ''}`}
    >
      <div className="p-5">
        <div className="flex items-start justify-between gap-2 mb-3">
          <h3
            className={`text-lg font-bold text-gray-900 line-clamp-2 cursor-pointer hover:text-indigo-600 transition-colors ${ad.isFulfilled ? 'line-through text-gray-400' : ''}`}
            onClick={() => onView(ad)}
          >
            {ad.title}
          </h3>
          {ad.isFulfilled && (
            <span className="flex items-center gap-1 bg-green-100 text-green-700 text-xs font-medium px-2 py-1 rounded-full shrink-0">
              <CheckCircle className="w-3 h-3" /> Найдено
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <span className="bg-gray-100 text-gray-700 text-xs font-medium px-2.5 py-1 rounded-lg">
            {CATEGORY_LABELS[ad.category]}
          </span>
          <span
            className={`text-xs font-medium px-2.5 py-1 rounded-lg ${URGENCY_COLORS[ad.urgency]}`}
          >
            {URGENCY_LABELS[ad.urgency]}
          </span>
        </div>
        <p className="text-gray-600 text-sm line-clamp-3 mb-4 leading-relaxed">{ad.description}</p>
        <div className="flex flex-col gap-2 mb-4">
          <div className="flex items-center gap-2 text-sm text-gray-600">
            <Wallet className="w-4 h-4 text-green-500" aria-hidden="true" />
            <span className="font-medium text-green-800">{ad.budget}</span>
          </div>
          <div className="flex items-center gap-2 text-sm text-gray-600">
            <MapPin className="w-4 h-4 text-indigo-600" aria-hidden="true" />
            <span>{ad.location}</span>
          </div>
          <div className="flex items-center gap-2 text-sm text-gray-600">
            <Clock className="w-4 h-4" aria-hidden="true" />
            <span>{timeAgo}</span>
          </div>
        </div>
        <div className="flex items-center gap-2 pt-3 border-t border-gray-100">
          <button
            onClick={() => onView(ad)}
            className="flex items-center gap-1.5 text-sm text-indigo-700 hover:text-indigo-900 font-medium transition-colors"
          >
            <Eye className="w-4 h-4" aria-hidden="true" /> Подробнее
          </button>
          <div className="flex-1" />
          <button
            onClick={() => onToggleFulfilled(ad.id)}
            aria-label={ad.isFulfilled ? 'Отметить как активное' : 'Отметить как найденное'}
            title={ad.isFulfilled ? 'Отметить как активное' : 'Отметить как найденное'}
            aria-pressed={ad.isFulfilled}
            className={`p-2 rounded-lg transition-colors ${ad.isFulfilled ? 'bg-green-100 text-green-600 hover:bg-green-200' : 'bg-gray-100 text-gray-400 hover:bg-green-100 hover:text-green-600'}`}
          >
            <CheckCircle className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            onClick={() => onDelete(ad.id)}
            aria-label="Удалить объявление"
            title="Удалить"
            className="p-2 rounded-lg bg-gray-100 text-gray-400 hover:bg-red-100 hover:text-red-600 transition-colors"
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </article>
  );
}
