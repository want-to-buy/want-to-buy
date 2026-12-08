import { useId } from 'react';
import { X, AlertTriangle } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';

interface DisclaimerModalProps {
  onClose: () => void;
}

export default function DisclaimerModal({ onClose }: DisclaimerModalProps) {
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
          <h2 id={titleId} className="text-xl font-bold text-red-600 flex items-center gap-2">
            <AlertTriangle className="w-5 h-5" /> Отказ от ответственности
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
          <p className="font-semibold text-red-700">
            Пожалуйста, ознакомьтесь перед использованием сервиса!
          </p>
          <p>
            <strong>1.</strong> Платформа «Хочу Купить» является исключительно{' '}
            <strong>информационной доской</strong> для размещения объявлений.
          </p>
          <p>
            <strong>2.</strong> Администрация сервиса <strong>не участвует</strong> в сделках между
            поставщиками и заказчиками, не выступает гарантом, не принимает оплату и не несет
            ответственности за качество товаров или услуг.
          </p>
          <p>
            <strong>3.</strong> Все переговоры, финансовые операции и передача товаров происходят
            напрямую между пользователями на их собственный страх и риск.
          </p>
          <p>
            <strong>4.</strong> Администрация не несет ответственности за любые убытки, возникшие в
            результате мошенничества или недобросовестного поведения третьих лиц.
          </p>
          <p className="font-medium text-gray-900">
            Будьте бдительны, проверяйте контрагентов и используйте безопасные способы оплаты!
          </p>
        </div>
      </div>
    </div>
  );
}
