import { Search, Plus, ShoppingBag, User, ShieldAlert, Bell } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface HeaderProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onNewAd: () => void;
  totalAds: number;
  onAuthClick: () => void;
  onProfileClick: () => void;
  onAdminClick: () => void;
  onNotificationsClick: () => void;
  unreadCount: number;
}

export default function Header({
  searchQuery,
  onSearchChange,
  onNewAd,
  totalAds,
  onAuthClick,
  onProfileClick,
  onAdminClick,
  onNotificationsClick,
  unreadCount,
}: HeaderProps) {
  const { user } = useAuth();

  return (
    <header className="bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-500 text-white shadow-xl">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="bg-white/20 backdrop-blur-sm p-3 rounded-xl">
              <ShoppingBag className="w-8 h-8" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-2xl md:text-3xl font-bold tracking-tight">Хочу Купить!</h1>
              <p className="text-white/95 text-sm">Доска объявлений покупателей</p>
            </div>
          </div>
          <div className="flex items-center gap-3 w-full md:w-auto">
            <div className="relative flex-1 md:w-72">
              <Search
                className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                placeholder="Что ищете?"
                aria-label="Поиск по объявлениям"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white/95 text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-white/50 shadow-inner"
              />
            </div>
            <button
              onClick={onNewAd}
              aria-label="Разместить новое объявление"
              className="flex items-center gap-2 bg-white text-indigo-600 px-4 py-2.5 rounded-xl font-semibold hover:bg-indigo-50 transition-all shadow-lg hover:shadow-xl hover:scale-105 active:scale-95 shrink-0"
            >
              <Plus className="w-5 h-5" aria-hidden="true" />
              <span className="hidden sm:inline">Разместить</span>
            </button>

            {user?.role === 'ADMIN' && (
              <button
                onClick={onAdminClick}
                className="flex items-center gap-2 bg-red-600 text-white px-4 py-2.5 rounded-xl font-semibold hover:bg-red-700 transition-all shadow-lg shrink-0"
                title="Админ-панель"
              >
                <ShieldAlert className="w-5 h-5" />
                <span className="hidden sm:inline">Админка</span>
              </button>
            )}

            {user && (
              <button
                onClick={onNotificationsClick}
                className="relative p-2.5 bg-indigo-500 text-white rounded-xl hover:bg-indigo-400 transition-all shrink-0"
                aria-label="Уведомления"
              >
                <Bell className="w-5 h-5" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-5 h-5 bg-red-500 text-white text-xs font-bold rounded-full flex items-center justify-center border-2 border-indigo-600">
                    {unreadCount}
                  </span>
                )}
              </button>
            )}

            {user ? (
              <button
                onClick={onProfileClick}
                className="flex items-center gap-2 bg-indigo-500 text-white px-4 py-2.5 rounded-xl font-semibold hover:bg-indigo-400 transition-all shrink-0"
              >
                <User className="w-5 h-5" />
                <span className="hidden sm:inline">{user.name}</span>
              </button>
            ) : (
              <button
                onClick={onAuthClick}
                className="flex items-center gap-2 bg-indigo-500 text-white px-4 py-2.5 rounded-xl font-semibold hover:bg-indigo-400 transition-all shrink-0"
              >
                Войти
              </button>
            )}
          </div>
        </div>
        <div className="mt-4 flex items-center gap-2 text-white/90 text-sm">
          <span className="bg-white/20 px-3 py-1 rounded-full">{totalAds} объявлений</span>
        </div>
      </div>
    </header>
  );
}
