import { useState, useMemo, useEffect } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import Header from './components/Header';
import CategoryFilter from './components/CategoryFilter';
import AdCard from './components/AdCard';
import AdForm from './components/AdForm';
import AdModal from './components/AdModal';
import EmptyState from './components/EmptyState';
import PrivacyPolicyModal from './components/PrivacyPolicyModal';
import DisclaimerModal from './components/DisclaimerModal';
import AuthModal from './components/AuthModal';
import ProfileModal from './components/ProfileModal';
import AdminModal from './components/AdminModal';
import NotificationsModal from './components/NotificationsModal';
import { getUserNotifications } from './utils/storage';
import { Ad, Category } from './types';
import { getAds, addAd, toggleFulfilled, deleteAd } from './utils/storage';
import { useAuth } from './context/AuthContext';
import { ArrowUpDown } from 'lucide-react';

type SortOption = 'newest' | 'oldest' | 'urgency';

export default function App() {
  const { user, status } = useAuth();
  if (status === 'loading')
    return (
      <div role="status" className="p-8 text-center">
        Проверяем сессию…
      </div>
    );
  // A different identity must never inherit modals, drafts or notifications.
  return <Board key={JSON.stringify([user?.id, user?.role])} />;
}

function Board() {
  const prefersReducedMotion = useReducedMotion();
  const { user, status, message, refresh } = useAuth();

  const [ads, setAds] = useState<Ad[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<Category | 'all'>('all');
  const [showForm, setShowForm] = useState(false);
  const [selectedAd, setSelectedAd] = useState<Ad | null>(null);
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [showFulfilled, setShowFulfilled] = useState(true);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [showDisclaimer, setShowDisclaimer] = useState(false);
  const [showAuth, setShowAuth] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    getAds()
      .then((data) => {
        setAds(data);
        setLoadError(null);
      })
      .catch((err) => {
        console.error(err);
        setLoadError('Не удалось загрузить объявления. Попробуйте обновить страницу.');
      })
      .finally(() => setIsLoading(false));
  }, []);

  useEffect(() => {
    if (user) {
      getUserNotifications(user.id)
        .then((notifs) => setUnreadCount(notifs.filter((n) => !n.isRead).length))
        .catch((err) => console.error('Не удалось загрузить уведомления:', err));
    }
  }, [user]);

  const filteredAds = useMemo(() => {
    let result = ads;
    if (!showFulfilled) result = result.filter((ad) => !ad.isFulfilled);
    if (selectedCategory !== 'all')
      result = result.filter((ad) => ad.category === selectedCategory);
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      result = result.filter(
        (ad) =>
          ad.title.toLowerCase().includes(query) ||
          ad.description.toLowerCase().includes(query) ||
          ad.location.toLowerCase().includes(query),
      );
    }
    switch (sortBy) {
      case 'newest':
        result = [...result].sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        );
        break;
      case 'oldest':
        result = [...result].sort(
          (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
        );
        break;
      case 'urgency':
        result = [...result].sort((a, b) => {
          const aU = a.urgency === 'high' ? 3 : a.urgency === 'medium' ? 2 : 1;
          const bU = b.urgency === 'high' ? 3 : b.urgency === 'medium' ? 2 : 1;
          return bU - aU;
        });
        break;
    }
    return result;
  }, [ads, searchQuery, selectedCategory, sortBy, showFulfilled]);

  const handleAddAd = async (adData: Omit<Ad, 'id' | 'createdAt' | 'isFulfilled'>) => {
    if (!user) {
      setShowAuth(true);
      return;
    }
    setActionError(null);
    try {
      const newAd = await addAd(adData);
      setAds((prev) => [newAd, ...prev]);
      setShowForm(false);
    } catch (err) {
      console.error(err);
      setActionError(
        err instanceof Error ? err.message : 'Не удалось создать объявление. Попробуйте ещё раз.',
      );
    }
  };

  const handleToggleFulfilled = async (id: string) => {
    if (!user) {
      setShowAuth(true);
      return;
    }
    setActionError(null);
    try {
      await toggleFulfilled(id);
      setAds((prev) =>
        prev.map((ad) => (ad.id === id ? { ...ad, isFulfilled: !ad.isFulfilled } : ad)),
      );
      if (selectedAd?.id === id) {
        setSelectedAd({ ...selectedAd, isFulfilled: !selectedAd.isFulfilled });
      }
    } catch (err) {
      console.error(err);
      setActionError(err instanceof Error ? err.message : 'Не удалось изменить статус объявления.');
    }
  };

  const handleDelete = async (id: string) => {
    if (!user) {
      setShowAuth(true);
      return;
    }
    setActionError(null);
    try {
      await deleteAd(id);
      setAds((prev) => prev.filter((ad) => ad.id !== id));
      if (selectedAd?.id === id) setSelectedAd(null);
    } catch (err) {
      console.error(err);
      setActionError(err instanceof Error ? err.message : 'Не удалось удалить объявление.');
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 via-indigo-50/30 to-purple-50/20">
      <Header
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onNewAd={() => (user ? setShowForm(true) : setShowAuth(true))}
        totalAds={ads.length}
        onAuthClick={() => setShowAuth(true)}
        onProfileClick={() => setShowProfile(true)}
        onAdminClick={() => setShowAdmin(true)}
        onNotificationsClick={() => setShowNotifications(true)}
        unreadCount={unreadCount}
      />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {message && (
          <div role="alert" className="mb-4 rounded-xl bg-amber-50 p-3 text-amber-950">
            {message}
            {status === 'unavailable' && (
              <button className="ml-3 underline" onClick={() => void refresh()}>
                Проверить снова
              </button>
            )}
          </div>
        )}
        {loadError && (
          <div
            role="alert"
            className="mb-4 bg-red-50 text-red-700 text-sm p-3 rounded-xl border border-red-100"
          >
            {loadError}
          </div>
        )}
        {actionError && (
          <div
            role="alert"
            className="mb-4 bg-red-50 text-red-700 text-sm p-3 rounded-xl border border-red-100 flex items-center justify-between gap-3"
          >
            <span>{actionError}</span>
            <button
              onClick={() => setActionError(null)}
              className="text-red-500 hover:text-red-700 font-medium shrink-0"
              aria-label="Скрыть сообщение об ошибке"
            >
              ✕
            </button>
          </div>
        )}
        <div className="mb-6 space-y-4">
          <CategoryFilter selected={selectedCategory} onSelect={setSelectedCategory} ads={ads} />
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <ArrowUpDown className="w-4 h-4 text-gray-400" aria-hidden="true" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                aria-label="Сортировка объявлений"
                className="text-sm bg-white border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:border-indigo-300"
              >
                <option value="newest">Сначала новые</option>
                <option value="oldest">Сначала старые</option>
                <option value="urgency">По срочности</option>
              </select>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showFulfilled}
                onChange={(e) => setShowFulfilled(e.target.checked)}
                className="w-4 h-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span className="text-sm text-gray-600">Показать найденные</span>
            </label>
          </div>
        </div>
        {(searchQuery || selectedCategory !== 'all') && (
          <p className="text-sm text-gray-600 mb-4" aria-live="polite">
            Найдено: {filteredAds.length} из {ads.length} объявлений
          </p>
        )}
        {isLoading ? (
          <div className="text-center py-20 text-gray-500">Загрузка объявлений...</div>
        ) : filteredAds.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            <AnimatePresence mode="popLayout">
              {filteredAds.map((ad) => (
                <motion.div
                  key={ad.id}
                  layout
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReducedMotion ? undefined : { opacity: 0, scale: 0.9 }}
                  transition={{ duration: 0.3 }}
                >
                  <AdCard
                    ad={ad}
                    onView={setSelectedAd}
                    onToggleFulfilled={handleToggleFulfilled}
                    onDelete={handleDelete}
                  />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        ) : (
          <EmptyState />
        )}
      </main>
      <footer className="bg-white border-t border-gray-100 mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="flex flex-col md:flex-row items-center justify-between gap-4">
            <p className="text-gray-500 text-sm">Хочу Купить — доска объявлений покупателей</p>
            <div className="flex items-center gap-4 text-sm text-gray-600">
              <button
                onClick={() => setShowDisclaimer(true)}
                className="hover:text-indigo-600 underline decoration-gray-300"
              >
                Дисклеймер
              </button>
              <button
                onClick={() => setShowPrivacy(true)}
                className="hover:text-indigo-600 underline decoration-gray-300"
              >
                Конфиденциальность
              </button>
            </div>
          </div>
        </div>
      </footer>
      <AnimatePresence>
        {showNotifications && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <NotificationsModal
              onClose={() => setShowNotifications(false)}
              onRead={() => {
                setUnreadCount((prev) => Math.max(0, prev - 1));
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showAdmin && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <AdminModal onClose={() => setShowAdmin(false)} />
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showProfile && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <ProfileModal
              onClose={() => setShowProfile(false)}
              onViewAd={setSelectedAd}
              onToggleFulfilled={handleToggleFulfilled}
              onDelete={handleDelete}
            />
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showAuth && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <AuthModal onClose={() => setShowAuth(false)} />
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showPrivacy && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <PrivacyPolicyModal onClose={() => setShowPrivacy(false)} />
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showDisclaimer && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <DisclaimerModal onClose={() => setShowDisclaimer(false)} />
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showForm && (
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0 }}
          >
            <AdForm onSubmit={handleAddAd} onClose={() => setShowForm(false)} />
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {selectedAd && (
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0 }}
          >
            <AdModal
              onLogin={() => {
                setSelectedAd(null);
                setShowAuth(true);
              }}
              ad={selectedAd}
              onClose={() => setSelectedAd(null)}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
