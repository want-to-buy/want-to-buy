import { useId, useState } from 'react';
import { X, Send } from 'lucide-react';
import { Ad, Category, Urgency, CATEGORY_LABELS, URGENCY_LABELS } from '../types';
import { useDialogA11y } from '../hooks/useDialogA11y';

interface AdFormProps {
  onSubmit: (ad: Omit<Ad, 'id' | 'createdAt' | 'isFulfilled'>) => void;
  onClose: () => void;
}

export default function AdForm({ onSubmit, onClose }: AdFormProps) {
  const dialogRef = useDialogA11y(onClose);
  const titleId = useId();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<Category>('other');
  const [budget, setBudget] = useState('');
  const [contact, setContact] = useState('');
  const [location, setLocation] = useState('');
  const [urgency, setUrgency] = useState<Urgency>('medium');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !description.trim()) return;
    onSubmit({
      title: title.trim(),
      description: description.trim(),
      category,
      budget: budget.trim() || 'Не указан',
      contact: contact.trim() || 'Не указан',
      location: location.trim() || 'Не указан',
      urgency,
    });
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
        <div className="sticky top-0 bg-white border-b border-gray-100 px-6 py-4 flex items-center justify-between rounded-t-3xl">
          <h2 id={titleId} className="text-xl font-bold text-gray-900">
            Что вы ищете?
          </h2>
          <button
            onClick={onClose}
            aria-label="Закрыть форму"
            className="p-2 rounded-xl hover:bg-gray-100 transition-colors"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <div>
            <label htmlFor="ad-title" className="block text-sm font-semibold text-gray-700 mb-1.5">
              Что хотите купить? *
            </label>
            <input
              id="ad-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Например: iPhone 15 Pro"
              className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 outline-none transition-all"
              required
            />
          </div>
          <div>
            <label
              htmlFor="ad-description"
              className="block text-sm font-semibold text-gray-700 mb-1.5"
            >
              Опишите подробнее *
            </label>
            <textarea
              id="ad-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Расскажите, что именно вы ищете..."
              rows={4}
              className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 outline-none transition-all resize-none"
              required
            />
          </div>
          <div>
            <label
              htmlFor="ad-category"
              className="block text-sm font-semibold text-gray-700 mb-1.5"
            >
              Категория
            </label>
            <select
              id="ad-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as Category)}
              className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 outline-none transition-all bg-white"
            >
              {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className="block text-sm font-semibold text-gray-700 mb-1.5">
              Насколько срочно?
            </span>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="Срочность">
              {(Object.entries(URGENCY_LABELS) as [Urgency, string][]).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setUrgency(key)}
                  aria-pressed={urgency === key}
                  className={`py-2.5 px-3 rounded-xl text-sm font-medium transition-all ${urgency === key ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-200' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="ad-budget" className="block text-sm font-semibold text-gray-700 mb-1.5">
              Бюджет
            </label>
            <input
              id="ad-budget"
              type="text"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              placeholder="Например: 50 000 — 80 000 руб."
              className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 outline-none transition-all"
            />
          </div>
          <div>
            <label
              htmlFor="ad-location"
              className="block text-sm font-semibold text-gray-700 mb-1.5"
            >
              Город
            </label>
            <input
              id="ad-location"
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Например: Москва"
              className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 outline-none transition-all"
            />
          </div>
          <div>
            <label
              htmlFor="ad-contact"
              className="block text-sm font-semibold text-gray-700 mb-1.5"
            >
              Как с вами связаться?
            </label>
            <input
              id="ad-contact"
              type="text"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              placeholder="Telegram, телефон, email..."
              className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 outline-none transition-all"
            />
          </div>
          <button
            type="submit"
            className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-indigo-600 to-purple-600 text-white py-3.5 rounded-xl font-semibold hover:from-indigo-700 hover:to-purple-700 transition-all shadow-lg hover:shadow-xl hover:scale-[1.02] active:scale-[0.98]"
          >
            <Send className="w-5 h-5" /> Опубликовать объявление
          </button>
        </form>
      </div>
    </div>
  );
}
