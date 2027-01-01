import { useEffect, useState, useId } from 'react';
import {
  X,
  Loader2,
  ShieldAlert,
  Users,
  FileText,
  CheckCircle2,
  XCircle,
  Send,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { getAds, getAllUsers, updateUserRole, sendBroadcast } from '../utils/storage';
import { Ad, User } from '../types';

interface AdminModalProps {
  onClose: () => void;
}

export default function AdminModal({ onClose }: AdminModalProps) {
  const { user: current, refresh } = useAuth();
  const dialogRef = useDialogA11y(onClose);
  const titleId = useId();

  const [activeTab, setActiveTab] = useState<'stats' | 'users' | 'broadcast'>('stats');
  const [ads, setAds] = useState<Ad[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);

  // Стейты для рассылки
  const [bcTitle, setBcTitle] = useState('');
  const [bcMessage, setBcMessage] = useState('');
  const [bcStatus, setBcStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [bcError, setBcError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([getAds(), getAllUsers()])
      .then(([adsData, usersData]) => {
        setAds(adsData);
        setUsers(usersData);
        setLoadError(null);
      })
      .catch((err: Error) => {
        console.error(err);
        setLoadError('Не удалось загрузить данные админ-панели. Попробуйте переоткрыть окно.');
      })
      .finally(() => setIsLoading(false));
  }, []);

  const handleToggleRole = async (user: User) => {
    const newRole = user.role === 'ADMIN' ? 'USER' : 'ADMIN';
    if (
      !window.confirm(`Вы уверены, что хотите назначить пользователю ${user.name} роль ${newRole}?`)
    )
      return;

    setRoleError(null);
    try {
      const updated = await updateUserRole(user.id, newRole);
      if (user.id === current?.id) {
        await refresh();
        return;
      }
      setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, role: updated.role } : u)));
    } catch (err) {
      console.error(err);
      setRoleError(err instanceof Error ? err.message : 'Ошибка при изменении роли');
    }
  };

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bcTitle.trim() || !bcMessage.trim()) return;
    setBcStatus('loading');
    setBcError(null);
    try {
      await sendBroadcast(bcTitle, bcMessage);
      setBcStatus('success');
      setBcTitle('');
      setBcMessage('');
      setTimeout(() => setBcStatus('idle'), 3000);
    } catch (err) {
      console.error(err);
      setBcError(err instanceof Error ? err.message : 'Не удалось отправить рассылку');
      setBcStatus('error');
    }
  };

  const totalUsers = users.length;
  const totalAds = ads.length;
  const activeAds = ads.filter((a) => !a.isFulfilled).length;
  const closedAds = ads.filter((a) => a.isFulfilled).length;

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
        className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-white border-b border-gray-100 px-6 py-4 flex items-center justify-between rounded-t-3xl shrink-0">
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

        <div className="flex border-b border-gray-100 px-6 shrink-0 bg-gray-50 overflow-x-auto">
          <button
            onClick={() => setActiveTab('stats')}
            className={`flex items-center gap-2 py-3 px-4 font-medium text-sm border-b-2 whitespace-nowrap transition-colors ${activeTab === 'stats' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
          >
            <FileText className="w-4 h-4" /> Статистика
          </button>
          <button
            onClick={() => setActiveTab('users')}
            className={`flex items-center gap-2 py-3 px-4 font-medium text-sm border-b-2 whitespace-nowrap transition-colors ${activeTab === 'users' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
          >
            <Users className="w-4 h-4" /> Пользователи ({totalUsers})
          </button>
          <button
            onClick={() => setActiveTab('broadcast')}
            className={`flex items-center gap-2 py-3 px-4 font-medium text-sm border-b-2 whitespace-nowrap transition-colors ${activeTab === 'broadcast' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
          >
            <Send className="w-4 h-4" /> Рассылка
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1">
          {loadError && (
            <div
              role="alert"
              className="mb-4 bg-red-50 text-red-700 text-sm p-3 rounded-xl border border-red-100"
            >
              {loadError}
            </div>
          )}
          {isLoading ? (
            <div className="flex justify-center py-10 text-gray-500">
              <Loader2 className="w-8 h-8 animate-spin" />
            </div>
          ) : activeTab === 'stats' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-blue-50 border border-blue-100 rounded-2xl p-6 flex items-center gap-4">
                <div className="bg-blue-100 p-3 rounded-xl text-blue-600">
                  <Users className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-sm text-blue-600 font-medium">Зарегистрировано</p>
                  <p className="text-3xl font-bold text-blue-900">{totalUsers}</p>
                </div>
              </div>
              <div className="bg-indigo-50 border border-indigo-100 rounded-2xl p-6 flex items-center gap-4">
                <div className="bg-indigo-100 p-3 rounded-xl text-indigo-600">
                  <FileText className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-sm text-indigo-600 font-medium">Всего объявлений</p>
                  <p className="text-3xl font-bold text-indigo-900">{totalAds}</p>
                </div>
              </div>
              <div className="bg-green-50 border border-green-100 rounded-2xl p-6 flex items-center gap-4">
                <div className="bg-green-100 p-3 rounded-xl text-green-600">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-sm text-green-600 font-medium">Активные</p>
                  <p className="text-3xl font-bold text-green-900">{activeAds}</p>
                </div>
              </div>
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-6 flex items-center gap-4">
                <div className="bg-gray-200 p-3 rounded-xl text-gray-600">
                  <XCircle className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-sm text-gray-600 font-medium">Закрытые (найдено)</p>
                  <p className="text-3xl font-bold text-gray-900">{closedAds}</p>
                </div>
              </div>
            </div>
          ) : activeTab === 'users' ? (
            <div className="space-y-2">
              {roleError && (
                <div
                  role="alert"
                  className="mb-2 bg-red-50 text-red-700 text-sm p-3 rounded-xl border border-red-100"
                >
                  {roleError}
                </div>
              )}
              {users.map((user) => (
                <div
                  key={user.id}
                  className="flex items-center justify-between p-3 bg-gray-50 rounded-xl border border-gray-100"
                >
                  <div className="flex-1 min-w-0 pr-4">
                    <p className="font-semibold text-gray-800 truncate">{user.name}</p>
                    <p className="text-xs text-gray-500 truncate">{user.email}</p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`text-xs font-medium px-2 py-1 rounded-lg ${user.role === 'ADMIN' ? 'bg-red-100 text-red-800' : user.role === 'SUPPLIER' ? 'bg-blue-100 text-blue-800' : 'bg-green-100 text-green-800'}`}
                    >
                      {user.role}
                    </span>
                    <button
                      onClick={() => handleToggleRole(user)}
                      className="p-2 text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
                      title={user.role === 'ADMIN' ? 'Разжаловать' : 'Сделать админом'}
                    >
                      <ShieldAlert className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <form onSubmit={handleBroadcast} className="max-w-lg mx-auto space-y-4">
              <div className="bg-blue-50 text-blue-800 text-sm p-4 rounded-xl border border-blue-100">
                Сообщение будет отправлено всем {totalUsers} зарегистрированным пользователям.
              </div>
              {bcError && (
                <div
                  role="alert"
                  className="bg-red-50 text-red-700 text-sm p-3 rounded-xl border border-red-100"
                >
                  {bcError}
                </div>
              )}
              <div>
                <label
                  htmlFor="bc-title"
                  className="block text-sm font-semibold text-gray-700 mb-1.5"
                >
                  Заголовок
                </label>
                <input
                  id="bc-title"
                  type="text"
                  value={bcTitle}
                  onChange={(e) => setBcTitle(e.target.value)}
                  required
                  placeholder="Например: Обновление сервиса"
                  className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="bc-msg"
                  className="block text-sm font-semibold text-gray-700 mb-1.5"
                >
                  Текст сообщения
                </label>
                <textarea
                  id="bc-msg"
                  value={bcMessage}
                  onChange={(e) => setBcMessage(e.target.value)}
                  required
                  rows={4}
                  placeholder="Что вы хотите сообщить?"
                  className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 outline-none resize-none"
                />
              </div>
              <button
                type="submit"
                disabled={bcStatus === 'loading'}
                className="w-full flex items-center justify-center gap-2 bg-indigo-600 text-white py-3 rounded-xl font-semibold hover:bg-indigo-700 transition-all disabled:opacity-50"
              >
                {bcStatus === 'loading' ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" /> Отправка...
                  </>
                ) : bcStatus === 'success' ? (
                  <>
                    <CheckCircle2 className="w-5 h-5" /> Отправлено!
                  </>
                ) : (
                  <>
                    <Send className="w-5 h-5" /> Отправить всем
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
