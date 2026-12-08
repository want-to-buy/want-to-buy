import { useId } from 'react';
import { X, ShieldCheck } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';

interface PrivacyPolicyModalProps {
  onClose: () => void;
}

export default function PrivacyPolicyModal({ onClose }: PrivacyPolicyModalProps) {
  const dialogRef = useDialogA11y(onClose);
  const titleId = useId();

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
          <h2 id={titleId} className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-indigo-600" /> Политика конфиденциальности
          </h2>
          <button
            onClick={onClose}
            aria-label="Закрыть окно"
            className="p-2 rounded-xl hover:bg-gray-100 transition-colors"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>
        <div className="p-6 space-y-4 text-gray-700 text-sm leading-relaxed">
          <p>
            <strong>1. Сбор данных.</strong> Мы собираем только те данные, которые вы добровольно
            предоставляете при регистрации (имя, email) и при публикации объявлений (контактные
            данные, текст объявления).
          </p>
          <p>
            <strong>2. Использование данных.</strong> Ваши данные используются исключительно для
            обеспечения работы сервиса (связь между покупателем и продавцом, отображение
            объявлений).
          </p>
          <p>
            <strong>3. Передача третьим лицам.</strong> Мы не продаем и не передаем ваши
            персональные данные третьим лицам без вашего согласия, за исключением случаев,
            предусмотренных законодательством.
          </p>
          <p>
            <strong>4. Хранение данных.</strong> Данные хранятся на защищенных серверах. Пароли
            хешируются и не хранятся в открытом виде.
          </p>
          <p>
            <strong>5. Ваши права.</strong> Вы можете в любой момент удалить свои объявления или
            запросить удаление аккаунта, отправив запрос администратору.
          </p>
        </div>
      </div>
    </div>
  );
}
