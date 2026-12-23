import { useState, useEffect, useId } from 'react';
import { X, Bell, CheckCircle2 } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { useAuth } from '../context/AuthContext';
import { getUserNotifications, markNotificationRead } from '../utils/storage';
import { Notification } from '../types';
import { formatDistanceToNow } from 'date-fns';
import { ru } from 'date-fns/locale';

interface NotificationsModalProps {
  onClose: () => void;
  onRead: () => void;
}

export default function NotificationsModal({ onClose, onRead }: NotificationsModalProps) {
  const dialogRef = useDialogA11y(onClose);
  const titleId = useId();
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (user) {
      getUserNotifications(user.id)
        .then((data) => {
          setNotifications(data);
          setLoadError(null);
        })
        .catch((err) => {
          console.error(err);
          setLoadError('Не удалось загрузить уведомления.');
        })
        .finally(() => setIsLoading(false));
    } else {
      setIsLoading(false);
    }
  }, [user]);

  const handleRead = async (id: string) => {
    const notif = notifications.find((n) => n.id === id);
    if (notif && !notif.isRead) {
      try {
        await markNotificationRead(id);
        setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
        onRead();
      } catch (err) {
        console.error('Не удалось отметить уведомление как прочитанное:', err);
      }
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
        className="bg-white rounded-3xl shadow-2xl w-full max-w-md max-h-[80vh] flex flex-col focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50 rounded-t-3xl">
          <h2 id={titleId} className="text-lg font-bold text-gray-900 flex items-center gap-2">
            <Bell className="w-5 h-5 text-indigo-600" /> Уведомления
          </h2>
          <button
            onClick={onClose}
            aria-label="Закрыть"
            className="p-2 rounded-xl hover:bg-gray-200"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto space-y-2 flex-1">
          {loadError ? (
            <p className="text-center text-red-600 py-10" role="alert">
              {loadError}
            </p>
          ) : isLoading ? (
            <p className="text-center text-gray-500 py-10">Загрузка...</p>
          ) : notifications.length === 0 ? (
            <p className="text-center text-gray-500 py-10">Нет новых уведомлений</p>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                onClick={() => handleRead(n.id)}
                className={`p-3 rounded-xl border transition-colors cursor-pointer ${
                  n.isRead
                    ? 'bg-white border-gray-100 opacity-60'
                    : 'bg-indigo-50 border-indigo-100'
                }`}
              >
                <div className="flex justify-between items-start mb-1">
                  <h4
                    className={`text-sm font-semibold ${n.isRead ? 'text-gray-700' : 'text-indigo-900'}`}
                  >
                    {n.title}
                  </h4>
                  {!n.isRead && <span className="w-2 h-2 rounded-full bg-red-500 mt-1 shrink-0" />}
                </div>
                <p className="text-sm text-gray-600">{n.message}</p>
                <div className="mt-2 flex items-center justify-between text-xs text-gray-400">
                  <span>
                    {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true, locale: ru })}
                  </span>
                  {n.isRead && <CheckCircle2 className="w-3 h-3 text-green-500" />}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
